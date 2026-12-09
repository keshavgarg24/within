package api

import (
	"net/http"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

type petCareDTO struct {
	ID        int64     `json:"id"`
	UserID    uuid.UUID `json:"user_id"`
	Kind      string    `json:"kind"`
	Note      string    `json:"note"`
	CreatedAt time.Time `json:"created_at"`
}

type petDTO struct {
	ID       uuid.UUID    `json:"id"`
	CircleID uuid.UUID    `json:"circle_id"`
	Name     string       `json:"name"`
	Species  string       `json:"species"`
	Care     []petCareDTO `json:"care"`
}

// circleFromPath checks the caller belongs to the circle in {id}.
func (s *Server) circleFromPath(r *http.Request) (uuid.UUID, error) {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return cid, err
	}
	_, err = s.memberRole(r.Context(), cid, userID(r))
	return cid, err
}

// ownedRow resolves the circle of a row addressed directly and hides it from non-members.
func (s *Server) ownedRow(r *http.Request, param, query string) (id, cid uuid.UUID, err error) {
	if id, err = pathUUID(r, param); err != nil {
		return
	}
	if err = s.DB.QueryRow(r.Context(), query, id).Scan(&cid); err != nil {
		return id, cid, notFound()
	}
	if _, err = s.memberRole(r.Context(), cid, userID(r)); err != nil {
		err = notFound()
	}
	return
}

func (s *Server) listPets(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,circle_id,name,species FROM pets WHERE circle_id=$1 ORDER BY created_at`, cid)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []petDTO{}
	for rows.Next() {
		p := petDTO{Care: []petCareDTO{}}
		if err := rows.Scan(&p.ID, &p.CircleID, &p.Name, &p.Species); err != nil {
			return err
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range out {
		cr, err := s.DB.Query(r.Context(), `SELECT id,user_id,kind,note,created_at FROM pet_care WHERE pet_id=$1 ORDER BY id DESC LIMIT 10`, out[i].ID)
		if err != nil {
			return err
		}
		for cr.Next() {
			var c petCareDTO
			if err := cr.Scan(&c.ID, &c.UserID, &c.Kind, &c.Note, &c.CreatedAt); err != nil {
				cr.Close()
				return err
			}
			out[i].Care = append(out[i].Care, c)
		}
		cr.Close()
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) createPet(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	var in petDTO
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Name, in.Species = clip(in.Name, 40), clip(in.Species, 20)
	if in.Name == "" {
		return bad("name is required")
	}
	var n int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM pets WHERE circle_id=$1`, cid).Scan(&n)
	owner, _ := s.circleOwner(r, cid)
	if lim := s.limitFor(r.Context(), owner, "pets"); n >= lim {
		return limitError("pets", lim)
	}
	in.ID, in.CircleID, in.Care = uuid.New(), cid, []petCareDTO{}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO pets(id,circle_id,name,species,created_by) VALUES($1,$2,$3,$4,$5)`, in.ID, cid, in.Name, in.Species, userID(r)); err != nil {
		return err
	}
	writeJSON(w, 201, in)
	return nil
}

// mayRemove allows the creator of a row, or an admin of its circle (rows without a creator: admins only).
func (s *Server) mayRemove(r *http.Request, cid uuid.UUID, creator *uuid.UUID) error {
	role, err := s.memberRole(r.Context(), cid, userID(r))
	if err != nil {
		return notFound()
	}
	if role != "admin" && (creator == nil || *creator != userID(r)) {
		return forbidden()
	}
	return nil
}

func (s *Server) deletePet(w http.ResponseWriter, r *http.Request) error {
	id, cid, err := s.ownedRow(r, "petid", `SELECT circle_id FROM pets WHERE id=$1`)
	if err != nil {
		return err
	}
	var by *uuid.UUID
	s.DB.QueryRow(r.Context(), `SELECT created_by FROM pets WHERE id=$1`, id).Scan(&by)
	if err := s.mayRemove(r, cid, by); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM pets WHERE id=$1`, id); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

var careVerbs = map[string]string{"walk": "walked", "feed": "fed", "meds": "gave medicine to", "groom": "groomed", "vet": "took to the vet:", "other": "looked after"}

func (s *Server) addPetCare(w http.ResponseWriter, r *http.Request) error {
	id, cid, err := s.ownedRow(r, "petid", `SELECT circle_id FROM pets WHERE id=$1`)
	if err != nil {
		return err
	}
	var in struct {
		Kind string `json:"kind"`
		Note string `json:"note"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	verb, ok := careVerbs[in.Kind]
	if !ok {
		return bad("unknown care kind")
	}
	me := userID(r)
	if !s.allow("care:"+me.String(), 60, time.Hour) {
		return tooMany()
	}
	var pet string
	if err := s.DB.QueryRow(r.Context(), `SELECT name FROM pets WHERE id=$1`, id).Scan(&pet); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO pet_care(pet_id,user_id,kind,note) VALUES($1,$2,$3,$4)`, id, me, in.Kind, clip(in.Note, 200)); err != nil {
		return err
	}
	who := s.displayName(r.Context(), me)
	if err := s.announce(r.Context(), cid, me, "pet_care", map[string]any{"pet": pet, "care": in.Kind},
		&push.Notification{Title: pet, Body: who + " " + verb + " " + pet, Thread: "pet:" + id.String(),
			Data: map[string]string{"type": "pet_care", "circle_id": cid.String()}}, false); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

type gatheringDTO struct {
	ID        uuid.UUID `json:"id"`
	CircleID  uuid.UUID `json:"circle_id"`
	Title     string    `json:"title"`
	Place     string    `json:"place"`
	StartsAt  time.Time `json:"starts_at"`
	CreatedBy uuid.UUID `json:"created_by"`
}

func (s *Server) listGatherings(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,circle_id,title,place,starts_at,created_by FROM gatherings
		WHERE circle_id=$1 AND starts_at > now() - interval '12 hours' ORDER BY starts_at LIMIT 100`, cid)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []gatheringDTO{}
	for rows.Next() {
		var g gatheringDTO
		if err := rows.Scan(&g.ID, &g.CircleID, &g.Title, &g.Place, &g.StartsAt, &g.CreatedBy); err != nil {
			return err
		}
		out = append(out, g)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) createGathering(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	var in gatheringDTO
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Title, in.Place = clip(in.Title, 80), clip(in.Place, 120)
	if in.Title == "" || in.StartsAt.IsZero() {
		return bad("title and starts_at are required")
	}
	me := userID(r)
	if !s.allow("gather:"+me.String(), 30, time.Hour) {
		return tooMany()
	}
	in.ID, in.CircleID, in.CreatedBy = uuid.New(), cid, me
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO gatherings(id,circle_id,title,place,starts_at,created_by) VALUES($1,$2,$3,$4,$5,$6)`,
		in.ID, cid, in.Title, in.Place, in.StartsAt, me); err != nil {
		return err
	}
	who := s.displayName(r.Context(), me)
	if err := s.announce(r.Context(), cid, me, "gathering", map[string]any{"title": in.Title, "starts_at": in.StartsAt},
		&push.Notification{Title: who, Body: "added an event: " + in.Title, Thread: "circle:" + cid.String(),
			Data: map[string]string{"type": "gathering", "circle_id": cid.String()}}, false); err != nil {
		return err
	}
	writeJSON(w, 201, in)
	return nil
}

func (s *Server) deleteGathering(w http.ResponseWriter, r *http.Request) error {
	id, cid, err := s.ownedRow(r, "gid", `SELECT circle_id FROM gatherings WHERE id=$1`)
	if err != nil {
		return err
	}
	var by *uuid.UUID
	s.DB.QueryRow(r.Context(), `SELECT created_by FROM gatherings WHERE id=$1`, id).Scan(&by)
	if err := s.mayRemove(r, cid, by); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM gatherings WHERE id=$1`, id); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}
