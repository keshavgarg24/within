package api

import (
	"net/http"
	"regexp"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// ---- circle settings ----

func (s *Server) patchCircle(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	role, err := s.memberRole(r.Context(), cid, userID(r))
	if err != nil {
		return err
	}
	if role != "admin" {
		return forbidden()
	}
	var in struct {
		Name *string `json:"name"`
		Kind *string `json:"kind"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Name != nil {
		n := clip(*in.Name, 60)
		if n == "" {
			return bad("name cannot be empty")
		}
		in.Name = &n
	}
	if in.Kind != nil && *in.Kind != "family" && *in.Kind != "friends" && *in.Kind != "other" {
		return bad("kind must be family, friends or other")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE circles SET name=COALESCE($2,name), kind=COALESCE($3,kind) WHERE id=$1`, cid, in.Name, in.Kind); err != nil {
		return err
	}
	if in.Name != nil {
		s.DB.Exec(r.Context(), `UPDATE rooms SET name=$2 WHERE circle_id=$1 AND kind='circle'`, cid, *in.Name)
	}
	w.WriteHeader(204)
	return nil
}

// setLabel sets a member's role label in the circle ("Mom", "Dad", "Kid"): the member themself or an admin.
func (s *Server) setLabel(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	role, err := s.memberRole(r.Context(), cid, userID(r))
	if err != nil {
		return err
	}
	if target != userID(r) && role != "admin" {
		return forbidden()
	}
	var in struct {
		Label string `json:"label"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE circle_members SET label=$3 WHERE circle_id=$1 AND user_id=$2`, cid, target, clip(in.Label, 24))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

// ---- shared family lists (to-do, shopping, chores) ----

type itemDTO struct {
	ID         int64      `json:"id"`
	Text       string     `json:"text"`
	Done       bool       `json:"done"`
	AssignedTo *uuid.UUID `json:"assigned_to"`
	DoneBy     *uuid.UUID `json:"done_by"`
	CreatedBy  uuid.UUID  `json:"created_by"`
}

type listDTO struct {
	ID        uuid.UUID `json:"id"`
	CircleID  uuid.UUID `json:"circle_id"`
	Title     string    `json:"title"`
	Kind      string    `json:"kind"`
	CreatedBy uuid.UUID `json:"created_by"`
	Items     []itemDTO `json:"items"`
}

func (s *Server) listsChanged(r *http.Request, cid, lid uuid.UUID) {
	me := userID(r)
	mates, _ := s.circleMates(r.Context(), cid, me)
	s.deliver(mates, &frame{T: "list", U: &me, D: map[string]any{"circle_id": cid, "list_id": lid, "at": time.Now().UTC()}}, nil, false)
}

func (s *Server) createList(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, err := s.memberRole(r.Context(), cid, userID(r)); err != nil {
		return err
	}
	var in struct {
		Title string `json:"title"`
		Kind  string `json:"kind"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Title = clip(in.Title, 80)
	if in.Kind == "" {
		in.Kind = "todo"
	}
	if in.Title == "" || (in.Kind != "todo" && in.Kind != "shopping" && in.Kind != "chores") {
		return bad("title is required; kind must be todo, shopping or chores")
	}
	var n int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM lists WHERE circle_id=$1`, cid).Scan(&n)
	if n >= 30 {
		return bad("list limit reached")
	}
	l := listDTO{ID: uuid.New(), CircleID: cid, Title: in.Title, Kind: in.Kind, CreatedBy: userID(r), Items: []itemDTO{}}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO lists(id,circle_id,title,kind,created_by) VALUES($1,$2,$3,$4,$5)`, l.ID, cid, l.Title, l.Kind, l.CreatedBy); err != nil {
		return err
	}
	s.listsChanged(r, cid, l.ID)
	writeJSON(w, 201, l)
	return nil
}

func (s *Server) getLists(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, err := s.memberRole(r.Context(), cid, userID(r)); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,title,kind,created_by FROM lists WHERE circle_id=$1 ORDER BY created_at`, cid)
	if err != nil {
		return err
	}
	lists := []*listDTO{}
	byID := map[uuid.UUID]*listDTO{}
	for rows.Next() {
		l := &listDTO{CircleID: cid, Items: []itemDTO{}}
		if err := rows.Scan(&l.ID, &l.Title, &l.Kind, &l.CreatedBy); err != nil {
			rows.Close()
			return err
		}
		lists = append(lists, l)
		byID[l.ID] = l
	}
	rows.Close()
	irows, err := s.DB.Query(r.Context(), `SELECT i.list_id,i.id,i.text,i.done,i.assigned_to,i.done_by,i.created_by FROM list_items i
		JOIN lists l ON l.id=i.list_id WHERE l.circle_id=$1 ORDER BY i.id`, cid)
	if err != nil {
		return err
	}
	defer irows.Close()
	for irows.Next() {
		var lid uuid.UUID
		var it itemDTO
		if err := irows.Scan(&lid, &it.ID, &it.Text, &it.Done, &it.AssignedTo, &it.DoneBy, &it.CreatedBy); err != nil {
			return err
		}
		if l := byID[lid]; l != nil {
			l.Items = append(l.Items, it)
		}
	}
	writeJSON(w, 200, lists)
	return irows.Err()
}

// listAccess loads a list and requires circle membership; returns the circle id and the caller's role.
func (s *Server) listAccess(r *http.Request) (lid, cid uuid.UUID, createdBy uuid.UUID, role string, err error) {
	lid, err = pathUUID(r, "lid")
	if err != nil {
		return
	}
	if err = s.DB.QueryRow(r.Context(), `SELECT circle_id,created_by FROM lists WHERE id=$1`, lid).Scan(&cid, &createdBy); err != nil {
		err = notFound()
		return
	}
	if role, err = s.memberRole(r.Context(), cid, userID(r)); err != nil {
		err = notFound()
	}
	return
}

func (s *Server) deleteList(w http.ResponseWriter, r *http.Request) error {
	lid, cid, creator, role, err := s.listAccess(r)
	if err != nil {
		return err
	}
	if role != "admin" && creator != userID(r) {
		return forbidden()
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM lists WHERE id=$1`, lid); err != nil {
		return err
	}
	s.listsChanged(r, cid, lid)
	w.WriteHeader(204)
	return nil
}

func (s *Server) addItem(w http.ResponseWriter, r *http.Request) error {
	lid, cid, _, _, err := s.listAccess(r)
	if err != nil {
		return err
	}
	var in struct {
		Text       string     `json:"text"`
		AssignedTo *uuid.UUID `json:"assigned_to"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Text = clip(in.Text, 200)
	if in.Text == "" {
		return bad("text is required")
	}
	if in.AssignedTo != nil {
		if _, err := s.memberRole(r.Context(), cid, *in.AssignedTo); err != nil {
			return bad("assignee must be a circle member")
		}
	}
	var n int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM list_items WHERE list_id=$1`, lid).Scan(&n)
	if n >= 500 {
		return bad("list is full")
	}
	it := itemDTO{Text: in.Text, AssignedTo: in.AssignedTo, CreatedBy: userID(r)}
	if err := s.DB.QueryRow(r.Context(), `INSERT INTO list_items(list_id,text,assigned_to,created_by) VALUES($1,$2,$3,$4) RETURNING id`,
		lid, it.Text, it.AssignedTo, it.CreatedBy).Scan(&it.ID); err != nil {
		return err
	}
	s.listsChanged(r, cid, lid)
	writeJSON(w, 201, it)
	return nil
}

func (s *Server) patchItem(w http.ResponseWriter, r *http.Request) error {
	iid, perr := strconv.ParseInt(r.PathValue("iid"), 10, 64)
	if perr != nil {
		return bad("bad item id")
	}
	var lid, cid uuid.UUID
	if err := s.DB.QueryRow(r.Context(), `SELECT l.id,l.circle_id FROM list_items i JOIN lists l ON l.id=i.list_id WHERE i.id=$1`, iid).Scan(&lid, &cid); err != nil {
		return notFound()
	}
	if _, err := s.memberRole(r.Context(), cid, userID(r)); err != nil {
		return notFound()
	}
	var in struct {
		Text       *string `json:"text"`
		Done       *bool   `json:"done"`
		AssignedTo *string `json:"assigned_to"` // "" clears
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	var assignSet bool
	var assign *uuid.UUID
	if in.AssignedTo != nil {
		assignSet = true
		if *in.AssignedTo != "" {
			a, err := uuid.Parse(*in.AssignedTo)
			if err != nil {
				return bad("bad assigned_to")
			}
			if _, err := s.memberRole(r.Context(), cid, a); err != nil {
				return bad("assignee must be a circle member")
			}
			assign = &a
		}
	}
	if in.Text != nil {
		t := clip(*in.Text, 200)
		if t == "" {
			return bad("text cannot be empty")
		}
		in.Text = &t
	}
	me := userID(r)
	if _, err := s.DB.Exec(r.Context(), `UPDATE list_items SET text=COALESCE($2,text),
		done=COALESCE($3,done),
		done_by=CASE WHEN $3::boolean IS NULL THEN done_by WHEN $3 THEN $4::uuid ELSE NULL END,
		assigned_to=CASE WHEN $5 THEN $6::uuid ELSE assigned_to END WHERE id=$1`,
		iid, in.Text, in.Done, me, assignSet, assign); err != nil {
		return err
	}
	s.listsChanged(r, cid, lid)
	w.WriteHeader(204)
	return nil
}

func (s *Server) deleteItem(w http.ResponseWriter, r *http.Request) error {
	iid, perr := strconv.ParseInt(r.PathValue("iid"), 10, 64)
	if perr != nil {
		return bad("bad item id")
	}
	var lid, cid uuid.UUID
	if err := s.DB.QueryRow(r.Context(), `SELECT l.id,l.circle_id FROM list_items i JOIN lists l ON l.id=i.list_id WHERE i.id=$1`, iid).Scan(&lid, &cid); err != nil {
		return notFound()
	}
	if _, err := s.memberRole(r.Context(), cid, userID(r)); err != nil {
		return notFound()
	}
	s.DB.Exec(r.Context(), `DELETE FROM list_items WHERE id=$1`, iid)
	s.listsChanged(r, cid, lid)
	w.WriteHeader(204)
	return nil
}

// ---- emergency contacts (private to the user; the app uses them to call/SMS during SOS) ----

var phoneRe = regexp.MustCompile(`^\+?[0-9 ()\-]{5,20}$`)

type contactDTO struct {
	ID    uuid.UUID `json:"id"`
	Name  string    `json:"name"`
	Phone string    `json:"phone"`
}

func (s *Server) addContact(w http.ResponseWriter, r *http.Request) error {
	var in contactDTO
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Name = clip(in.Name, 60)
	if in.Name == "" || !phoneRe.MatchString(in.Phone) {
		return bad("name and a valid phone number are required")
	}
	var n int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM emergency_contacts WHERE user_id=$1`, userID(r)).Scan(&n)
	if n >= 10 {
		return bad("at most 10 emergency contacts")
	}
	in.ID = uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO emergency_contacts(id,user_id,name,phone) VALUES($1,$2,$3,$4)`, in.ID, userID(r), in.Name, in.Phone); err != nil {
		return err
	}
	writeJSON(w, 201, in)
	return nil
}

func (s *Server) listContacts(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id,name,phone FROM emergency_contacts WHERE user_id=$1 ORDER BY created_at`, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []contactDTO{}
	for rows.Next() {
		var c contactDTO
		if err := rows.Scan(&c.ID, &c.Name, &c.Phone); err != nil {
			return err
		}
		out = append(out, c)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) deleteContact(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	s.DB.Exec(r.Context(), `DELETE FROM emergency_contacts WHERE id=$1 AND user_id=$2`, id, userID(r))
	w.WriteHeader(204)
	return nil
}

// ---- message editing (sender only, text only, within 15 minutes) ----

func (s *Server) editMessage(w http.ResponseWriter, r *http.Request) error {
	id, room, sender, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if sender != me {
		return forbidden()
	}
	var in struct {
		Body string `json:"body"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if len([]rune(in.Body)) == 0 || len([]rune(in.Body)) > 4000 || clip(in.Body, 4000) == "" {
		return bad("body must be 1-4000 characters")
	}
	var at time.Time
	err = s.DB.QueryRow(r.Context(), `UPDATE messages SET body=$2, edited_at=now() WHERE id=$1 AND kind='text' AND created_at > now() - interval '15 minutes'
		RETURNING edited_at`, id, in.Body).Scan(&at)
	if err == pgx.ErrNoRows {
		return bad("only text messages can be edited, within 15 minutes of sending")
	}
	if err != nil {
		return err
	}
	members, _ := s.roomMembers(r.Context(), room)
	s.deliver(members, &frame{T: "msg_edited", U: &me, D: map[string]any{"room_id": room, "message_id": id, "body": in.Body, "edited_at": at}}, nil, false)
	w.WriteHeader(204)
	return nil
}
