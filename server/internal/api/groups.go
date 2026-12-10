package api

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/push"
)

var hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// system records something that happened in a group ("Asha added Ravi") as a quiet message in the chat.
func (s *Server) system(ctx context.Context, room, actor uuid.UUID, event, value string, targets ...uuid.UUID) {
	names := make([]string, 0, len(targets))
	for _, t := range targets {
		names = append(names, s.displayName(ctx, t))
	}
	meta, err := json.Marshal(map[string]any{"system": map[string]any{"event": event, "value": value, "targets": targets, "names": names,
		"actor_name": s.displayName(ctx, actor)}})
	if err != nil {
		return
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)
	rev, err := bump(ctx, tx, room)
	if err != nil {
		return
	}
	var id int64
	if tx.QueryRow(ctx, `INSERT INTO messages(room_id,sender_id,kind,meta,rev) VALUES($1,$2,'system',$3,$4) RETURNING id`, room, actor, string(meta), rev).Scan(&id) != nil {
		return
	}
	if tx.Commit(ctx) != nil {
		return
	}
	members, err := s.roomMembers(ctx, room)
	if err != nil {
		return
	}
	m, err := s.loadMessage(ctx, uuid.Nil, id)
	if err == nil {
		s.deliver(members, &frame{T: "msg", U: &actor, D: m}, nil, false)
	}
}

func (s *Server) tellRoom(ctx context.Context, room, actor uuid.UUID, extra ...uuid.UUID) {
	members, _ := s.roomMembers(ctx, room)
	s.deliver(append(members, extra...), &frame{T: "room", U: &actor, D: map[string]any{"room_id": room}}, nil, false)
}

// ensureDM returns the direct chat between two people, creating it if needed.
func (s *Server) ensureDM(ctx context.Context, a, b uuid.UUID) (uuid.UUID, error) {
	var id uuid.UUID
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return id, err
	}
	defer tx.Rollback(ctx)
	// one creator at a time per pair, so two quick taps cannot make two chats
	x, y := orderPair(a, b)
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, "dm:"+x.String()+y.String()); err != nil {
		return id, err
	}
	err = tx.QueryRow(ctx, `SELECT r.id FROM rooms r JOIN room_members a ON a.room_id=r.id AND a.user_id=$1
		JOIN room_members b ON b.room_id=r.id AND b.user_id=$2 WHERE r.kind='dm'`, a, b).Scan(&id)
	if err == nil {
		return id, nil
	}
	if err != pgx.ErrNoRows {
		return id, err
	}
	id = uuid.New()
	if _, err := tx.Exec(ctx, `INSERT INTO rooms(id,kind,name,created_by) VALUES($1,'dm','',$2)`, id, a); err != nil {
		return id, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO room_members(room_id,user_id,role) VALUES($1,$2,'member'),($1,$3,'member')`, id, a, b); err != nil {
		return id, err
	}
	return id, tx.Commit(ctx)
}

// createRoom makes a 1:1 DM (reused if it exists) or a group. Everyone must share a space or a friendship with the
// creator; people who do not allow being added to groups are left out and reported back.
func (s *Server) createRoom(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Kind    string      `json:"kind"`
		Name    string      `json:"name"`
		UserIDs []uuid.UUID `json:"user_ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	var others []uuid.UUID
	for _, u := range in.UserIDs {
		if u != me && !slices.Contains(others, u) {
			others = append(others, u)
		}
	}
	switch in.Kind {
	case "dm":
		if len(others) != 1 {
			return bad("a DM needs exactly one other user")
		}
	case "group":
		if len(others) < 1 || len(others) > maxGroupSize-1 {
			return bad("a group needs 1-255 other users")
		}
		if in.Name = clip(in.Name, 60); in.Name == "" {
			return bad("group name is required")
		}
	default:
		return bad("kind must be dm or group")
	}
	for _, u := range others {
		ok, err := s.connected(r.Context(), me, u)
		if err != nil {
			return err
		}
		if !ok {
			return forbidden()
		}
	}
	if in.Kind == "dm" {
		if !s.allows(r.Context(), others[0], me, "message_me") {
			return &httpErr{403, "this person is not accepting messages from you"}
		}
		id, err := s.ensureDM(r.Context(), me, others[0])
		if err != nil {
			return err
		}
		s.deliver(others, &frame{T: "room", U: &me, D: map[string]any{"room_id": id}}, nil, false)
		writeJSON(w, 201, map[string]any{"id": id})
		return nil
	}
	added := []uuid.UUID{}
	refused := []uuid.UUID{}
	for _, u := range others {
		if s.allows(r.Context(), u, me, "add_to_groups") {
			added = append(added, u)
		} else {
			refused = append(refused, u)
		}
	}
	room := uuid.New()
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	if _, err := tx.Exec(r.Context(), `INSERT INTO rooms(id,kind,name,created_by) VALUES($1,'group',$2,$3)`, room, in.Name, me); err != nil {
		return err
	}
	if _, err := tx.Exec(r.Context(), `INSERT INTO room_members(room_id,user_id,role) VALUES($1,$2,'admin')`, room, me); err != nil {
		return err
	}
	for _, u := range added {
		if _, err := tx.Exec(r.Context(), `INSERT INTO room_members(room_id,user_id) VALUES($1,$2)`, room, u); err != nil {
			return err
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	s.system(r.Context(), room, me, "created", in.Name)
	s.tellRoom(r.Context(), room, me)
	writeJSON(w, 201, map[string]any{"id": room, "needs_invite": refused})
	return nil
}

func (s *Server) getRoom(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	_, role, err := s.roomRole(r, id)
	if err != nil {
		return err
	}
	var d struct {
		ID          uuid.UUID  `json:"id"`
		Kind        string     `json:"kind"`
		Name        string     `json:"name"`
		Description string     `json:"description"`
		AvatarKey   *string    `json:"avatar_key"`
		CreatedBy   *uuid.UUID `json:"created_by"`
		CircleID    *uuid.UUID `json:"circle_id"`
		InviteCode  *string    `json:"invite_code"`
	}
	if err := s.DB.QueryRow(r.Context(), `SELECT id,kind,name,description,avatar_key,created_by,circle_id,invite_code FROM rooms WHERE id=$1`, id).
		Scan(&d.ID, &d.Kind, &d.Name, &d.Description, &d.AvatarKey, &d.CreatedBy, &d.CircleID, &d.InviteCode); err != nil {
		return notFound()
	}
	if role != "admin" {
		d.InviteCode = nil
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key,rm.role FROM room_members rm JOIN users u ON u.id=rm.user_id
		WHERE rm.room_id=$1 ORDER BY u.display_name`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	type mem struct {
		personDTO
		Role string `json:"role"`
	}
	members := []mem{}
	for rows.Next() {
		var m mem
		if err := rows.Scan(&m.ID, &m.Username, &m.DisplayName, &m.AvatarKey, &m.Role); err != nil {
			return err
		}
		members = append(members, m)
	}
	writeJSON(w, 200, map[string]any{"room": d, "members": members})
	return rows.Err()
}

// patchRoom edits a group's details and rules. In a direct chat either person may set the disappearing timer.
func (s *Server) patchRoom(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	kind, role, err := s.roomRole(r, id)
	if err != nil {
		return err
	}
	var in struct {
		Name             *string `json:"name"`
		AvatarKey        *string `json:"avatar_key"`
		Description      *string `json:"description"`
		SendPolicy       *string `json:"send_policy"`
		EditPolicy       *string `json:"edit_policy"`
		AddPolicy        *string `json:"add_policy"`
		MentionAll       *string `json:"mention_all"`
		SlowSeconds      *int    `json:"slow_seconds"`
		DisappearSeconds *int    `json:"disappear_seconds"`
		InviteApproval   *bool   `json:"invite_approval"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	rules := in.SendPolicy != nil || in.EditPolicy != nil || in.AddPolicy != nil || in.MentionAll != nil || in.SlowSeconds != nil || in.InviteApproval != nil
	info := in.Name != nil || in.AvatarKey != nil || in.Description != nil || in.DisappearSeconds != nil
	if kind != "group" {
		if rules || in.Name != nil || in.AvatarKey != nil || in.Description != nil {
			return forbidden()
		}
	} else if role != "admin" {
		var edit string
		if err := s.DB.QueryRow(r.Context(), `SELECT edit_policy FROM rooms WHERE id=$1`, id).Scan(&edit); err != nil {
			return err
		}
		if rules || (info && edit != "all") {
			return forbidden()
		}
	}
	for _, p := range []*string{in.SendPolicy, in.EditPolicy, in.AddPolicy, in.MentionAll} {
		if p != nil && *p != "all" && *p != "admins" {
			return bad("policies are all or admins")
		}
	}
	if in.SlowSeconds != nil && (*in.SlowSeconds < 0 || *in.SlowSeconds > 3600) {
		return bad("slow mode is 0-3600 seconds")
	}
	if in.DisappearSeconds != nil && (*in.DisappearSeconds < 0 || *in.DisappearSeconds > maxExpirySeconds) {
		return bad("disappearing messages can be set up to 90 days")
	}
	if in.Name != nil {
		n := clip(*in.Name, 60)
		if n == "" {
			return bad("group name is required")
		}
		in.Name = &n
	}
	if in.Description != nil {
		d := clip(*in.Description, 500)
		in.Description = &d
	}
	if in.AvatarKey != nil && *in.AvatarKey != "" && !ownsKey(me, *in.AvatarKey) {
		return bad("avatar_key must be one of your uploads")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE rooms SET name=COALESCE($2,name),
		avatar_key=CASE WHEN $3::text IS NULL THEN avatar_key WHEN $3='' THEN NULL ELSE $3 END,
		description=COALESCE($4,description), send_policy=COALESCE($5,send_policy), edit_policy=COALESCE($6,edit_policy),
		add_policy=COALESCE($7,add_policy), mention_all=COALESCE($8,mention_all), slow_seconds=COALESCE($9,slow_seconds),
		disappear_seconds=COALESCE($10,disappear_seconds), invite_approval=COALESCE($11,invite_approval) WHERE id=$1`,
		id, in.Name, in.AvatarKey, in.Description, in.SendPolicy, in.EditPolicy, in.AddPolicy, in.MentionAll, in.SlowSeconds, in.DisappearSeconds, in.InviteApproval); err != nil {
		return err
	}
	if in.Name != nil {
		s.system(r.Context(), id, me, "renamed", *in.Name)
	}
	if in.DisappearSeconds != nil {
		s.system(r.Context(), id, me, "disappear", (time.Duration(*in.DisappearSeconds) * time.Second).String())
	}
	s.tellRoom(r.Context(), id, me)
	w.WriteHeader(204)
	return nil
}

func (s *Server) addRoomMembers(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	kind, role, err := s.roomRole(r, id)
	if err != nil {
		return err
	}
	var name, policy string
	if err := s.DB.QueryRow(r.Context(), `SELECT name, add_policy FROM rooms WHERE id=$1`, id).Scan(&name, &policy); err != nil {
		return err
	}
	if kind != "group" || (role != "admin" && policy != "all") {
		return forbidden()
	}
	var in struct {
		UserIDs []uuid.UUID `json:"user_ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	var n int
	if err := s.DB.QueryRow(r.Context(), `SELECT count(*) FROM room_members WHERE room_id=$1`, id).Scan(&n); err != nil {
		return err
	}
	if len(in.UserIDs) == 0 || n+len(in.UserIDs) > maxGroupSize {
		return bad("a group holds up to 256 people")
	}
	for _, u := range in.UserIDs {
		if ok, _ := s.connected(r.Context(), me, u); !ok {
			return forbidden()
		}
	}
	added, refused := []uuid.UUID{}, []uuid.UUID{}
	for _, u := range in.UserIDs {
		if !s.allows(r.Context(), u, me, "add_to_groups") {
			refused = append(refused, u)
			continue
		}
		tag, err := s.DB.Exec(r.Context(), `INSERT INTO room_members(room_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, id, u)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 1 {
			added = append(added, u)
		}
	}
	if len(added) > 0 {
		s.system(r.Context(), id, me, "added", "", added...)
		s.deliver(added, &frame{T: "room", U: &me, D: map[string]any{"room_id": id}},
			&push.Notification{Title: name, Body: s.displayName(r.Context(), me) + " added you to the group", Thread: "room:" + id.String(),
				Data: map[string]string{"type": "room_added", "room_id": id.String()}}, false)
		s.tellRoom(r.Context(), id, me)
	}
	writeJSON(w, 200, map[string]any{"added": added, "needs_invite": refused})
	return nil
}

func (s *Server) removeRoomMember(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	kind, role, err := s.roomRole(r, id)
	if err != nil {
		return err
	}
	me := userID(r)
	if kind != "group" || (target != me && role != "admin") {
		return forbidden()
	}
	if ok, err := s.isRoomMember(r.Context(), id, target); err != nil {
		return err
	} else if !ok {
		return notFound()
	}
	event := "removed"
	if target == me {
		event = "left"
	}
	s.system(r.Context(), id, me, event, "", target)
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM room_members WHERE room_id=$1 AND user_id=$2`, id, target); err != nil {
		return err
	}
	// a group that loses its last admin hands the role to the longest-standing member
	if _, err := s.DB.Exec(r.Context(), `UPDATE room_members SET role='admin' WHERE room_id=$1 AND user_id=(SELECT user_id FROM room_members WHERE room_id=$1 ORDER BY joined_at, user_id LIMIT 1)
		AND NOT EXISTS(SELECT 1 FROM room_members WHERE room_id=$1 AND role='admin')`, id); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM rooms WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM room_members WHERE room_id=$1)`, id); err != nil {
		return err
	}
	s.leaveRoomCall(r.Context(), id, target)
	s.tellRoom(r.Context(), id, me, target)
	w.WriteHeader(204)
	return nil
}

// groupAdmin parses the room id and requires the caller to be an admin of that group.
func (s *Server) groupAdmin(r *http.Request) (uuid.UUID, error) {
	id, err := pathUUID(r, "id")
	if err != nil {
		return id, err
	}
	kind, role, err := s.roomRole(r, id)
	if err != nil {
		return id, err
	}
	if kind != "group" || role != "admin" {
		return id, forbidden()
	}
	return id, nil
}

// patchRoomMember promotes or demotes a member, or changes their named roles.
func (s *Server) patchRoomMember(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	var in struct {
		Role    *string      `json:"role"`
		RoleIDs *[]uuid.UUID `json:"role_ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Role != nil && *in.Role != "admin" && *in.Role != "member" {
		return bad("role is admin or member")
	}
	var roleIDs []string
	if in.RoleIDs != nil {
		var n int
		if err := s.DB.QueryRow(r.Context(), `SELECT count(*) FROM room_roles WHERE room_id=$1 AND id = ANY($2::uuid[])`, id, ids(*in.RoleIDs)).Scan(&n); err != nil {
			return err
		}
		if n != len(*in.RoleIDs) {
			return bad("unknown role")
		}
		roleIDs = ids(*in.RoleIDs)
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	tag, err := tx.Exec(r.Context(), `UPDATE room_members SET role=COALESCE($3,role), role_ids=CASE WHEN $4 THEN $5::uuid[] ELSE role_ids END
		WHERE room_id=$1 AND user_id=$2`, id, target, in.Role, in.RoleIDs != nil, roleIDs)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	var admins int
	if err := tx.QueryRow(r.Context(), `SELECT count(*) FROM room_members WHERE room_id=$1 AND role='admin'`, id).Scan(&admins); err != nil {
		return err
	}
	if admins == 0 {
		return bad("a group needs at least one admin")
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	if in.Role != nil && *in.Role == "member" {
		s.revokeFloor(r.Context(), id, target)
	}
	if in.Role != nil {
		s.system(r.Context(), id, userID(r), "role", *in.Role, target)
	}
	s.tellRoom(r.Context(), id, userID(r))
	w.WriteHeader(204)
	return nil
}

// ---- topics and named roles ----

func (s *Server) saveTopic(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	var in struct {
		Name      string `json:"name"`
		Emoji     string `json:"emoji"`
		AdminOnly bool   `json:"admin_only"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Name = clip(in.Name, 40); in.Name == "" {
		return bad("give the topic a name")
	}
	var n int
	if err := s.DB.QueryRow(r.Context(), `SELECT count(*) FROM room_topics WHERE room_id=$1`, id).Scan(&n); err != nil {
		return err
	}
	if n >= 30 {
		return bad("a group can have 30 topics")
	}
	topic := uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO room_topics(id,room_id,name,emoji,admin_only) VALUES($1,$2,$3,$4,$5)`, topic, id, in.Name, clip(in.Emoji, 8), in.AdminOnly); err != nil {
		return err
	}
	s.tellRoom(r.Context(), id, userID(r))
	writeJSON(w, 201, map[string]any{"id": topic})
	return nil
}

func (s *Server) deleteTopic(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	topic, err := pathUUID(r, "tid")
	if err != nil {
		return err
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	tag, err := tx.Exec(r.Context(), `DELETE FROM room_topics WHERE id=$1 AND room_id=$2`, topic, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	rev, err := bump(r.Context(), tx, id)
	if err != nil {
		return err
	}
	// its messages move back to the main chat
	if _, err := tx.Exec(r.Context(), `UPDATE messages SET topic_id=NULL, rev=$3 WHERE room_id=$1 AND topic_id=$2`, id, topic, rev); err != nil {
		return err
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	s.tellRoom(r.Context(), id, userID(r))
	w.WriteHeader(204)
	return nil
}

func (s *Server) saveRole(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	var in struct {
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Name = clip(in.Name, 30); in.Name == "" || !hexColor.MatchString(in.Color) {
		return bad("a role needs a name and a colour like #a63d60")
	}
	var n int
	if err := s.DB.QueryRow(r.Context(), `SELECT count(*) FROM room_roles WHERE room_id=$1`, id).Scan(&n); err != nil {
		return err
	}
	if n >= 20 {
		return bad("a group can have 20 roles")
	}
	role := uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO room_roles(id,room_id,name,color) VALUES($1,$2,$3,$4)`, role, id, in.Name, in.Color); err != nil {
		return err
	}
	s.tellRoom(r.Context(), id, userID(r))
	writeJSON(w, 201, map[string]any{"id": role})
	return nil
}

func (s *Server) deleteRole(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	role, err := pathUUID(r, "rid")
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM room_roles WHERE id=$1 AND room_id=$2`, role, id); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE room_members SET role_ids=array_remove(role_ids,$2) WHERE room_id=$1`, id, role); err != nil {
		return err
	}
	s.tellRoom(r.Context(), id, userID(r))
	w.WriteHeader(204)
	return nil
}

// ---- invite links ----

func (s *Server) groupInvite(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	var code *string
	if r.Method == http.MethodPost {
		b := make([]byte, 12)
		if _, err := rand.Read(b); err != nil {
			return err
		}
		c := base64.RawURLEncoding.EncodeToString(b)
		code = &c
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE rooms SET invite_code=$2 WHERE id=$1`, id, code); err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"code": code})
	return nil
}

type invitedRoom struct {
	ID          uuid.UUID `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Members     int       `json:"members"`
	Approval    bool      `json:"approval"`
	Joined      bool      `json:"joined"`
}

func (s *Server) invitedRoom(ctx context.Context, code string, me uuid.UUID) (invitedRoom, error) {
	var d invitedRoom
	if len(code) < 8 || len(code) > 40 {
		return d, notFound()
	}
	err := s.DB.QueryRow(ctx, `SELECT r.id,r.name,r.description,r.invite_approval,
		(SELECT count(*) FROM room_members WHERE room_id=r.id),
		EXISTS(SELECT 1 FROM room_members WHERE room_id=r.id AND user_id=$2)
		FROM rooms r WHERE r.invite_code=$1 AND r.kind='group'`, code, me).Scan(&d.ID, &d.Name, &d.Description, &d.Approval, &d.Members, &d.Joined)
	if err == pgx.ErrNoRows {
		return d, notFound()
	}
	return d, err
}

func (s *Server) previewInvite(w http.ResponseWriter, r *http.Request) error {
	if !s.allow("invite:"+userID(r).String(), 30, time.Minute) {
		return tooMany()
	}
	d, err := s.invitedRoom(r.Context(), r.PathValue("code"), userID(r))
	if err != nil {
		return err
	}
	writeJSON(w, 200, d)
	return nil
}

func (s *Server) joinByInvite(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	if !s.allow("invite:"+me.String(), 30, time.Minute) {
		return tooMany()
	}
	d, err := s.invitedRoom(r.Context(), r.PathValue("code"), me)
	if err != nil {
		return err
	}
	if d.Joined {
		writeJSON(w, 200, map[string]any{"id": d.ID, "joined": true})
		return nil
	}
	if d.Members >= maxGroupSize {
		return bad("this group is full")
	}
	if d.Approval {
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO room_join_requests(room_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, d.ID, me); err != nil {
			return err
		}
		writeJSON(w, 202, map[string]any{"id": d.ID, "joined": false})
		return nil
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO room_members(room_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, d.ID, me); err != nil {
		return err
	}
	s.system(r.Context(), d.ID, me, "joined", "")
	s.tellRoom(r.Context(), d.ID, me)
	writeJSON(w, 200, map[string]any{"id": d.ID, "joined": true})
	return nil
}

func (s *Server) listRoomRequests(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key FROM room_join_requests j JOIN users u ON u.id=j.user_id
		WHERE j.room_id=$1 ORDER BY j.created_at`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []personDTO{}
	for rows.Next() {
		var p personDTO
		if err := rows.Scan(&p.ID, &p.Username, &p.DisplayName, &p.AvatarKey); err != nil {
			return err
		}
		out = append(out, p)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// decideRoomRequest approves (POST) or refuses (DELETE) a request to join through the invite link.
func (s *Server) decideRoomRequest(w http.ResponseWriter, r *http.Request) error {
	id, err := s.groupAdmin(r)
	if err != nil {
		return err
	}
	who, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `DELETE FROM room_join_requests WHERE room_id=$1 AND user_id=$2`, id, who)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	if r.Method == http.MethodPost {
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO room_members(room_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, id, who); err != nil {
			return err
		}
		s.system(r.Context(), id, userID(r), "added", "", who)
		s.tellRoom(r.Context(), id, userID(r))
	}
	w.WriteHeader(204)
	return nil
}

// ---- how one person sees one chat ----

func (s *Server) roomPrefs(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		MuteMinutes  *int            `json:"mute_minutes"` // 0 unmutes, -1 mutes until switched off
		Pinned       *bool           `json:"pinned"`
		Archived     *bool           `json:"archived"`
		Locked       *bool           `json:"locked"`
		Hidden       *bool           `json:"hidden"`
		Preview      *string         `json:"preview"`
		MarkedUnread *bool           `json:"marked_unread"`
		MentionsOnly *bool           `json:"mentions_only"`
		Look         json.RawMessage `json:"look"`
		Clear        bool            `json:"clear"` // empty this chat for me
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Preview != nil && *in.Preview != "full" && *in.Preview != "name" && *in.Preview != "none" {
		return bad("preview is full, name or none")
	}
	var look *string
	if len(in.Look) > 0 {
		var m map[string]any
		if len(in.Look) > 2048 || json.Unmarshal(in.Look, &m) != nil {
			return bad("look must be a small object")
		}
		v := string(in.Look)
		look = &v
	}
	var until *time.Time
	setMute := in.MuteMinutes != nil
	if setMute && *in.MuteMinutes != 0 {
		d := time.Now().Add(100 * 365 * 24 * time.Hour)
		if *in.MuteMinutes > 0 {
			d = time.Now().Add(time.Duration(*in.MuteMinutes) * time.Minute)
		}
		until = &d
	}
	me := userID(r)
	tag, err := s.DB.Exec(r.Context(), `UPDATE room_members SET muted_until=CASE WHEN $3 THEN $4 ELSE muted_until END, pinned=COALESCE($5,pinned),
		archived=COALESCE($6,archived), locked=COALESCE($7,locked), hidden=COALESCE($8,hidden), preview=COALESCE($9,preview),
		marked_unread=COALESCE($10,marked_unread), mentions_only=COALESCE($11,mentions_only), look=COALESCE($12::jsonb,look),
		cleared_id=CASE WHEN $13 THEN COALESCE((SELECT max(id) FROM messages WHERE room_id=$1),0) ELSE cleared_id END
		WHERE room_id=$1 AND user_id=$2`,
		id, me, setMute, until, in.Pinned, in.Archived, in.Locked, in.Hidden, in.Preview, in.MarkedUnread, in.MentionsOnly, look, in.Clear)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	s.deliver([]uuid.UUID{me}, &frame{T: "room", U: &me, D: map[string]any{"room_id": id}}, nil, false)
	w.WriteHeader(204)
	return nil
}
