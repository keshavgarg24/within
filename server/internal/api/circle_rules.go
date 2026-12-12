package api

import (
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

// circleOwner returns the owner of a circle.
func (s *Server) circleOwner(r *http.Request, cid uuid.UUID) (uuid.UUID, error) {
	var o uuid.UUID
	err := s.DB.QueryRow(r.Context(), `SELECT owner_id FROM circles WHERE id=$1`, cid).Scan(&o)
	return o, err
}

// adminOf checks the caller administers the circle and returns the owner's id.
func (s *Server) adminOf(r *http.Request) (cid, owner uuid.UUID, err error) {
	if cid, err = pathUUID(r, "id"); err != nil {
		return
	}
	role, err := s.memberRole(r.Context(), cid, userID(r))
	if err != nil {
		return
	}
	if role != "admin" {
		return cid, owner, forbidden()
	}
	owner, err = s.circleOwner(r, cid)
	return
}

func (s *Server) patchCircle(w http.ResponseWriter, r *http.Request) error {
	cid, _, err := s.adminOf(r)
	if err != nil {
		return err
	}
	var in struct {
		Name             *string `json:"name"`
		Kind             *string `json:"kind"`
		Description      *string `json:"description"`
		Emoji            *string `json:"emoji"`
		JoinApproval     *bool   `json:"join_approval"`
		MembersAddPlaces *bool   `json:"members_add_places"`
		ReportsVisibleTo *string `json:"reports_visible_to"`
		SpeedAlertKmh    *int    `json:"speed_alert_kmh"`
		ClearSpeedAlert  bool    `json:"clear_speed_alert"`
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
	if in.Description != nil {
		d := clip(*in.Description, 200)
		in.Description = &d
	}
	if in.Emoji != nil {
		e := clip(*in.Emoji, 8)
		in.Emoji = &e
	}
	if in.ReportsVisibleTo != nil && *in.ReportsVisibleTo != "members" && *in.ReportsVisibleTo != "admins" {
		return bad("reports_visible_to must be members or admins")
	}
	if in.SpeedAlertKmh != nil && (*in.SpeedAlertKmh < 30 || *in.SpeedAlertKmh > 250) {
		return bad("speed_alert_kmh must be 30-250")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE circles SET name=COALESCE($2,name), kind=COALESCE($3,kind), description=COALESCE($4,description),
		emoji=COALESCE($5,emoji), join_approval=COALESCE($6,join_approval), members_add_places=COALESCE($7,members_add_places),
		reports_visible_to=COALESCE($8,reports_visible_to),
		speed_alert_kmh=CASE WHEN $10 THEN NULL ELSE COALESCE($9,speed_alert_kmh) END WHERE id=$1`,
		cid, in.Name, in.Kind, in.Description, in.Emoji, in.JoinApproval, in.MembersAddPlaces, in.ReportsVisibleTo, in.SpeedAlertKmh, in.ClearSpeedAlert); err != nil {
		return err
	}
	if in.Name != nil {
		s.DB.Exec(r.Context(), `UPDATE rooms SET name=$2 WHERE circle_id=$1 AND kind='circle'`, cid, *in.Name)
		me := userID(r)
		who := s.displayName(r.Context(), me)
		s.announce(r.Context(), cid, me, "circle_update", map[string]any{"name": who, "circle_name": *in.Name},
			pushNote(*in.Name, who+" renamed the space", "circle:"+cid.String(), map[string]string{"type": "circle_update", "circle_id": cid.String()}), false)
	}
	w.WriteHeader(204)
	return nil
}

// removeMember lets anyone leave, and lets an admin remove a member. Only the owner can remove another admin.
func (s *Server) removeMember(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	me := userID(r)
	role, err := s.memberRole(r.Context(), cid, me)
	if err != nil {
		return err
	}
	if target != me {
		if role != "admin" {
			return forbidden()
		}
		owner, err := s.circleOwner(r, cid)
		if err != nil {
			return err
		}
		if target == owner {
			return forbidden()
		}
		tr, err := s.memberRole(r.Context(), cid, target)
		if err != nil {
			return notFound()
		}
		if tr == "admin" && me != owner {
			return forbidden()
		}
		if r.URL.Query().Get("ban") == "1" {
			s.DB.Exec(r.Context(), `INSERT INTO circle_bans(circle_id,user_id,banned_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, cid, target, me)
		}
	}
	var name string
	s.DB.QueryRow(r.Context(), `SELECT name FROM circles WHERE id=$1`, cid).Scan(&name)
	if err := s.leaveCircle(r.Context(), cid, target); err != nil {
		return err
	}
	if target != me {
		s.notifyUser(r.Context(), target, "removed", map[string]any{"circle": name, "circle_id": cid},
			pushNote(name, "You were removed from this space", "removed:"+cid.String(), map[string]string{"type": "removed", "circle_id": cid.String()}))
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) transferOwnership(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		UserID uuid.UUID `json:"user_id"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	owner, err := s.circleOwner(r, cid)
	if err != nil {
		return notFound()
	}
	if owner != me {
		return forbidden()
	}
	if _, err := s.memberRole(r.Context(), cid, in.UserID); err != nil || in.UserID == me {
		return bad("choose another member of this space")
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	if _, err := tx.Exec(r.Context(), `UPDATE circles SET owner_id=$2 WHERE id=$1`, cid, in.UserID); err != nil {
		return err
	}
	if _, err := tx.Exec(r.Context(), `UPDATE circle_members SET role='admin' WHERE circle_id=$1 AND user_id=$2`, cid, in.UserID); err != nil {
		return err
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	var name string
	s.DB.QueryRow(r.Context(), `SELECT name FROM circles WHERE id=$1`, cid).Scan(&name)
	s.notifyUser(r.Context(), in.UserID, "role", map[string]any{"circle": name, "circle_id": cid, "role": "owner"},
		pushNote(name, s.displayName(r.Context(), me)+" made you the owner of this space", "role:"+cid.String(), map[string]string{"type": "role", "circle_id": cid.String()}))
	s.audit(r, &me, "circle_transferred", map[string]any{"circle": cid, "to": in.UserID})
	w.WriteHeader(204)
	return nil
}

func (s *Server) setMemberRole(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	var in struct {
		Role string `json:"role"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Role != "admin" && in.Role != "member" {
		return bad("role must be admin or member")
	}
	owner, err := s.circleOwner(r, cid)
	if err != nil {
		return notFound()
	}
	if owner != userID(r) {
		return forbidden()
	}
	if target == owner {
		return bad("the owner is always an admin")
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE circle_members SET role=$3 WHERE circle_id=$1 AND user_id=$2`, cid, target, in.Role)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	var name string
	s.DB.QueryRow(r.Context(), `SELECT name FROM circles WHERE id=$1`, cid).Scan(&name)
	body := "You are now an admin of this space"
	if in.Role == "member" {
		body = "You are no longer an admin of this space"
	}
	s.notifyUser(r.Context(), target, "role", map[string]any{"circle": name, "circle_id": cid, "role": in.Role},
		pushNote(name, body, "role:"+cid.String(), map[string]string{"type": "role", "circle_id": cid.String()}))
	w.WriteHeader(204)
	return nil
}

func (s *Server) rotateInvite(w http.ResponseWriter, r *http.Request) error {
	cid, _, err := s.adminOf(r)
	if err != nil {
		return err
	}
	var in struct {
		TTLHours int `json:"ttl_hours"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<10)
	_ = decodeOptional(r, &in)
	if in.TTLHours < 0 || in.TTLHours > 24*30 {
		return bad("ttl_hours must be 0-720")
	}
	var expires *time.Time
	if in.TTLHours > 0 {
		t := time.Now().Add(time.Duration(in.TTLHours) * time.Hour)
		expires = &t
	}
	code := newInviteCode()
	if _, err := s.DB.Exec(r.Context(), `UPDATE circles SET invite_code=$2, invite_expires_at=$3 WHERE id=$1`, cid, code, expires); err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"invite_code": code, "invite_expires_at": expires})
	return nil
}

func (s *Server) listJoinRequests(w http.ResponseWriter, r *http.Request) error {
	cid, _, err := s.adminOf(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key,jr.created_at FROM circle_join_requests jr
		JOIN users u ON u.id=jr.user_id WHERE jr.circle_id=$1 ORDER BY jr.created_at`, cid)
	if err != nil {
		return err
	}
	defer rows.Close()
	type req struct {
		User      userDTO   `json:"user"`
		CreatedAt time.Time `json:"created_at"`
	}
	out := []req{}
	for rows.Next() {
		var x req
		if err := rows.Scan(&x.User.ID, &x.User.Username, &x.User.DisplayName, &x.User.AvatarKey, &x.CreatedAt); err != nil {
			return err
		}
		out = append(out, x)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) decideJoinRequest(w http.ResponseWriter, r *http.Request) error {
	cid, _, err := s.adminOf(r)
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	var in struct {
		Approve bool `json:"approve"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	var name string
	var room, owner uuid.UUID
	if err := s.DB.QueryRow(r.Context(), `SELECT c.name, rm.id, c.owner_id FROM circles c JOIN rooms rm ON rm.circle_id=c.id AND rm.kind='circle' WHERE c.id=$1`, cid).
		Scan(&name, &room, &owner); err != nil {
		return notFound()
	}
	tag, err := s.DB.Exec(r.Context(), `DELETE FROM circle_join_requests WHERE circle_id=$1 AND user_id=$2`, cid, target)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	if in.Approve {
		var n int
		s.DB.QueryRow(r.Context(), `SELECT count(*) FROM circle_members WHERE circle_id=$1`, cid).Scan(&n)
		if n >= s.limitFor(r.Context(), owner, "members") {
			s.DB.Exec(r.Context(), `INSERT INTO circle_join_requests(circle_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, cid, target)
			return limitError("members", n)
		}
		if err := s.addMember(r.Context(), cid, room, target, name); err != nil {
			return err
		}
	}
	body := "Your request to join was declined"
	kind := "join_approved"
	if in.Approve {
		body = "You were let in. Welcome!"
	}
	s.notifyUser(r.Context(), target, kind, map[string]any{"circle": name, "circle_id": cid, "approved": in.Approve},
		pushNote(name, body, "joinreq:"+cid.String(), map[string]string{"type": kind, "circle_id": cid.String()}))
	w.WriteHeader(204)
	return nil
}

// inviteByEmail mails the invite code. Only admins with a verified email can send, a few times a day.
func (s *Server) inviteByEmail(w http.ResponseWriter, r *http.Request) error {
	cid, _, err := s.adminOf(r)
	if err != nil {
		return err
	}
	var in struct {
		Email string `json:"email"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	to, ok := normEmail(in.Email)
	if !ok {
		return bad("invalid email")
	}
	me := userID(r)
	var verified bool
	var name string
	s.DB.QueryRow(r.Context(), `SELECT email_verified, display_name FROM users WHERE id=$1`, me).Scan(&verified, &name)
	if !verified {
		return &httpErr{403, "verify your email address before inviting people by email"}
	}
	if !s.allow("invmail:"+me.String(), 10, 24*time.Hour) || !s.allow("invmailto:"+to, 3, 24*time.Hour) {
		return tooMany()
	}
	var circle, code string
	var expires *time.Time
	if err := s.DB.QueryRow(r.Context(), `SELECT name, invite_code, invite_expires_at FROM circles WHERE id=$1`, cid).Scan(&circle, &code, &expires); err != nil {
		return err
	}
	if expires != nil && expires.Before(time.Now()) {
		return bad("the invite code has expired: create a new one first")
	}
	s.sendMail(r.Context(), nil, to, "circle_invite", mailAccount, map[string]any{"From": name, "Circle": circle, "Code": code}, 0)
	s.audit(r, &me, "circle_invite_email", map[string]any{"circle": cid})
	w.WriteHeader(204)
	return nil
}

// inviteApp emails someone an invitation to install Within, from a person whose own address is confirmed.
func (s *Server) inviteApp(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email string `json:"email"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	to, ok := normEmail(in.Email)
	if !ok {
		return bad("invalid email")
	}
	me := userID(r)
	var verified bool
	var name string
	s.DB.QueryRow(r.Context(), `SELECT email_verified, display_name FROM users WHERE id=$1`, me).Scan(&verified, &name)
	if !verified {
		return &httpErr{403, "verify your email address before inviting people by email"}
	}
	if !s.allow("invapp:"+me.String(), 10, 24*time.Hour) || !s.allow("invappto:"+to, 2, 24*time.Hour) {
		return tooMany()
	}
	s.sendMail(r.Context(), nil, to, "app_invite", mailAccount, map[string]any{"From": name}, 0)
	s.audit(r, &me, "app_invite_email", nil)
	w.WriteHeader(204)
	return nil
}

// ---- checks other handlers use ----

// mayEditPlaces reports whether the caller may add or change places in a circle under its rules.
func (s *Server) mayEditPlaces(r *http.Request, cid uuid.UUID, role string) bool {
	if role == "admin" {
		return true
	}
	var ok bool
	s.DB.QueryRow(r.Context(), `SELECT members_add_places FROM circles WHERE id=$1`, cid).Scan(&ok)
	return ok
}

func normName(s string) string { return strings.TrimSpace(s) }

var _ = push.LevelActive
