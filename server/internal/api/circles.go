package api

import (
	"context"
	"crypto/rand"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"within/server/internal/push"
)

const inviteAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O/1/I

func newInviteCode() string {
	b := make([]byte, 8)
	rand.Read(b)
	for i := range b {
		b[i] = inviteAlphabet[int(b[i])%len(inviteAlphabet)]
	}
	return string(b)
}

// memberRole returns the caller's role in the circle, or forbidden if not a member.
func (s *Server) memberRole(ctx context.Context, circle, user uuid.UUID) (string, error) {
	var role string
	err := s.DB.QueryRow(ctx, `SELECT role FROM circle_members WHERE circle_id=$1 AND user_id=$2`, circle, user).Scan(&role)
	if err == pgx.ErrNoRows {
		return "", forbidden()
	}
	return role, err
}

func pathUUID(r *http.Request, name string) (uuid.UUID, error) {
	id, err := uuid.Parse(r.PathValue(name))
	if err != nil {
		return uuid.Nil, bad("bad " + name)
	}
	return id, nil
}

type circleSettings struct {
	JoinApproval     bool       `json:"join_approval"`
	MembersAddPlaces bool       `json:"members_add_places"`
	ReportsVisibleTo string     `json:"reports_visible_to"`
	SpeedAlertKmh    *int       `json:"speed_alert_kmh"`
	InviteExpiresAt  *time.Time `json:"invite_expires_at,omitempty"`
}

type circleDTO struct {
	ID          uuid.UUID      `json:"id"`
	Name        string         `json:"name"`
	Kind        string         `json:"kind"`
	InviteCode  *string        `json:"invite_code,omitempty"` // admins only
	Role        string         `json:"role"`
	Sharing     bool           `json:"sharing"`
	Members     int            `json:"members"`
	RoomID      uuid.UUID      `json:"room_id"`
	Description string         `json:"description"`
	Emoji       string         `json:"emoji"`
	OwnerID     uuid.UUID      `json:"owner_id"`
	Settings    circleSettings `json:"settings"`
	Pending     int            `json:"pending_requests,omitempty"` // admins: people waiting for approval
}

func (s *Server) createCircle(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Name string `json:"name"`
		Kind string `json:"kind"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Kind == "" {
		in.Kind = "family"
	}
	if in.Kind != "family" && in.Kind != "friends" && in.Kind != "other" {
		return bad("kind must be family, friends or other")
	}
	name := clip(in.Name, 60)
	if name == "" {
		return bad("name is required")
	}
	me := userID(r)
	if lim := s.limitFor(r.Context(), me, "circles"); s.limitUsage(r.Context(), me, "circles") >= lim {
		return limitError("circles", lim)
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	c := circleDTO{ID: uuid.New(), Name: name, Kind: in.Kind, Role: "admin", Sharing: true, Members: 1, RoomID: uuid.New(), OwnerID: me,
		Settings: circleSettings{MembersAddPlaces: true, ReportsVisibleTo: "members"}}
	var code string
	for attempt := 0; ; attempt++ {
		code = newInviteCode()
		_, err = tx.Exec(r.Context(), `INSERT INTO circles(id,name,invite_code,owner_id,kind) VALUES($1,$2,$3,$4,$5)`, c.ID, name, code, me, in.Kind)
		if err == nil {
			break
		}
		if pe, ok := err.(*pgconn.PgError); ok && pe.Code == "23505" && attempt < 5 {
			// A failed statement aborts the tx; restart it.
			tx.Rollback(r.Context())
			if tx, err = s.DB.Begin(r.Context()); err != nil {
				return err
			}
			continue
		}
		return err
	}
	c.InviteCode = &code
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO circle_members(circle_id,user_id,role) VALUES($1,$2,'admin')`, []any{c.ID, me}},
		{`INSERT INTO rooms(id,kind,name,circle_id) VALUES($1,'circle',$2,$3)`, []any{c.RoomID, name, c.ID}},
		{`INSERT INTO room_members(room_id,user_id) VALUES($1,$2)`, []any{c.RoomID, me}},
	} {
		if _, err := tx.Exec(r.Context(), q.sql, q.args...); err != nil {
			return err
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	writeJSON(w, 201, c)
	return nil
}

func (s *Server) joinCircle(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Code string `json:"code"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("join:"+me.String(), 10, time.Hour) {
		return tooMany()
	}
	var c circleDTO
	var expires *time.Time
	err := s.DB.QueryRow(r.Context(), `SELECT c.id, c.name, c.kind, rm.id, c.owner_id, c.join_approval, c.invite_expires_at, c.description, c.emoji
		FROM circles c JOIN rooms rm ON rm.circle_id=c.id AND rm.kind='circle' WHERE c.invite_code=$1`, strings.ToUpper(strings.TrimSpace(in.Code))).
		Scan(&c.ID, &c.Name, &c.Kind, &c.RoomID, &c.OwnerID, &c.Settings.JoinApproval, &expires, &c.Description, &c.Emoji)
	if err != nil || (expires != nil && expires.Before(time.Now())) {
		return &httpErr{404, "invalid invite code"}
	}
	var banned, member bool
	s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM circle_bans WHERE circle_id=$1 AND user_id=$2),
		EXISTS(SELECT 1 FROM circle_members WHERE circle_id=$1 AND user_id=$2)`, c.ID, me).Scan(&banned, &member)
	if banned {
		return &httpErr{403, "you cannot join this space"}
	}
	var n int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM circle_members WHERE circle_id=$1`, c.ID).Scan(&n)
	c.Members, c.Role, c.Sharing = n, "member", true
	if member {
		writeJSON(w, 200, c)
		return nil
	}
	if lim := s.limitFor(r.Context(), c.OwnerID, "members"); n >= lim {
		s.notifyUser(r.Context(), c.OwnerID, "limit", map[string]any{"circle": c.Name, "circle_id": c.ID},
			pushNote(c.Name, "Someone tried to join but the space is full. You can ask for a higher limit in Settings.", "full:"+c.ID.String(),
				map[string]string{"type": "limit", "circle_id": c.ID.String()}))
		return bad("this space is full: ask the person who created it to raise the member limit")
	}
	who := s.displayName(r.Context(), me)
	if c.Settings.JoinApproval {
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO circle_join_requests(circle_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, c.ID, me); err != nil {
			return err
		}
		admins, _ := s.circleAdmins(r.Context(), c.ID)
		for _, a := range admins {
			s.notifyUser(r.Context(), a, "join_request", map[string]any{"circle_id": c.ID, "user_id": me, "name": who},
				pushNote(c.Name, who+" asked to join", "joinreq:"+c.ID.String(), map[string]string{"type": "join_request", "circle_id": c.ID.String(), "user_id": me.String()}))
		}
		writeJSON(w, 202, map[string]any{"status": "pending", "circle_name": c.Name})
		return nil
	}
	if err := s.addMember(r.Context(), c.ID, c.RoomID, me, c.Name); err != nil {
		return err
	}
	c.Members = n + 1
	writeJSON(w, 200, c)
	return nil
}

// addMember puts a person in a circle and its chat, then announces it.
func (s *Server) addMember(ctx context.Context, cid, room, uid uuid.UUID, name string) error {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `INSERT INTO circle_members(circle_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, cid, uid)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO room_members(room_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, room, uid); err != nil {
		return err
	}
	tx.Exec(ctx, `DELETE FROM circle_join_requests WHERE circle_id=$1 AND user_id=$2`, cid, uid)
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	s.invalidateCircle(ctx, cid, uid)
	if tag.RowsAffected() == 1 {
		who := s.displayName(ctx, uid)
		s.announce(ctx, cid, uid, "join", map[string]any{"name": who},
			&push.Notification{Title: name, Body: who + " joined the space", Thread: "circle:" + cid.String(),
				Data: map[string]string{"type": "join", "circle_id": cid.String(), "user_id": uid.String()}}, false)
	}
	return nil
}

func (s *Server) circleAdmins(ctx context.Context, cid uuid.UUID) ([]uuid.UUID, error) {
	rows, err := s.DB.Query(ctx, `SELECT user_id FROM circle_members WHERE circle_id=$1 AND role='admin'`, cid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []uuid.UUID
	for rows.Next() {
		var u uuid.UUID
		if rows.Scan(&u) == nil {
			out = append(out, u)
		}
	}
	return out, rows.Err()
}

func (s *Server) listCircles(w http.ResponseWriter, r *http.Request) error {
	out, err := s.circlesFor(r.Context(), userID(r))
	if err != nil {
		return err
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) circlesFor(ctx context.Context, uid uuid.UUID) ([]circleDTO, error) {
	rows, err := s.DB.Query(ctx, `SELECT c.id, c.name, c.kind, cm.role, cm.sharing, rm.id,
		(SELECT count(*) FROM circle_members x WHERE x.circle_id=c.id), CASE WHEN cm.role='admin' THEN c.invite_code END,
		c.description, c.emoji, c.owner_id, c.join_approval, c.members_add_places, c.reports_visible_to, c.speed_alert_kmh,
		CASE WHEN cm.role='admin' THEN c.invite_expires_at END,
		CASE WHEN cm.role='admin' THEN (SELECT count(*) FROM circle_join_requests jr WHERE jr.circle_id=c.id) ELSE 0 END
		FROM circle_members cm JOIN circles c ON c.id=cm.circle_id JOIN rooms rm ON rm.circle_id=c.id AND rm.kind='circle'
		WHERE cm.user_id=$1 ORDER BY c.created_at`, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []circleDTO{}
	for rows.Next() {
		var c circleDTO
		if err := rows.Scan(&c.ID, &c.Name, &c.Kind, &c.Role, &c.Sharing, &c.RoomID, &c.Members, &c.InviteCode, &c.Description, &c.Emoji, &c.OwnerID,
			&c.Settings.JoinApproval, &c.Settings.MembersAddPlaces, &c.Settings.ReportsVisibleTo, &c.Settings.SpeedAlertKmh, &c.Settings.InviteExpiresAt, &c.Pending); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

type pointDTO struct {
	TS       time.Time `json:"ts"`
	Lat      float64   `json:"lat"`
	Lng      float64   `json:"lng"`
	Accuracy float32   `json:"accuracy"`
	Speed    float32   `json:"speed"`
	Heading  float32   `json:"heading"`
	Battery  int16     `json:"battery"`
	Charging bool      `json:"charging"`
	Activity string    `json:"activity"`
	PhoneUse bool      `json:"phone_use,omitempty"`
}

type memberDTO struct {
	User     userDTO   `json:"user"`
	Role     string    `json:"role"`
	Label    string    `json:"label"`
	Sharing  bool      `json:"sharing"`
	Online   bool      `json:"online"`
	Location *pointDTO `json:"location"` // null when the member has paused sharing or has no fix yet
	// Since is when the member arrived where they are now; Place is the saved place they are in.
	Since       *time.Time `json:"since"`
	Place       *placeRef  `json:"place"`
	PlaceAlerts bool       `json:"place_alerts"`
	Bubble      *bubbleDTO `json:"bubble"`
}

type bubbleDTO struct {
	Until  time.Time `json:"until"`
	Radius float32   `json:"radius"`
}

func (s *Server) listMembers(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, err := s.memberRole(r.Context(), cid, userID(r)); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.bio,u.status,u.avatar_key, cm.role, cm.label, cm.sharing,
		l.ts,l.lat,l.lng,l.accuracy,l.speed,l.heading,l.battery,l.charging,l.activity,
		CASE WHEN l.stay_since IS NOT NULL THEN
		  CASE WHEN u.id=$2 THEN l.stay_since ELSE GREATEST(l.stay_since, cm.joined_at, v.joined_at) END END,
		NOT EXISTS(SELECT 1 FROM alert_mutes am WHERE am.viewer_id=$2 AND am.target_id=u.id),
		CASE WHEN cm.bubble_until > now() THEN cm.bubble_until END, cm.bubble_lat, cm.bubble_lng, cm.bubble_radius, u.phone
		FROM circle_members cm JOIN users u ON u.id=cm.user_id LEFT JOIN last_location l ON l.user_id=u.id
		JOIN circle_members v ON v.circle_id=cm.circle_id AND v.user_id=$2
		WHERE cm.circle_id=$1 ORDER BY cm.joined_at`, cid, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []memberDTO{}
	for rows.Next() {
		var m memberDTO
		var ts *time.Time
		var p pointDTO
		var lat, lng *float64
		var acc, sp, hd *float32
		var bat *int16
		var chg *bool
		var act *string
		var since, bUntil *time.Time
		var bLat, bLng *float64
		var bRad *float32
		if err := rows.Scan(&m.User.ID, &m.User.Username, &m.User.DisplayName, &m.User.Bio, &m.User.Status, &m.User.AvatarKey,
			&m.Role, &m.Label, &m.Sharing, &ts, &lat, &lng, &acc, &sp, &hd, &bat, &chg, &act,
			&since, &m.PlaceAlerts, &bUntil, &bLat, &bLng, &bRad, &m.User.Phone); err != nil {
			return err
		}
		if m.Sharing && ts != nil {
			p = pointDTO{TS: *ts, Lat: *lat, Lng: *lng, Accuracy: *acc, Speed: *sp, Heading: *hd, Battery: *bat, Charging: *chg, Activity: *act}
			m.Location = &p
			m.Since = since
		}
		if bUntil != nil {
			m.Bubble = &bubbleDTO{Until: *bUntil, Radius: *bRad}
			// Others see only the bubble: its centre and size, never the live fix.
			if m.Location != nil && m.User.ID != userID(r) {
				m.Location = &pointDTO{TS: p.TS, Lat: *bLat, Lng: *bLng, Accuracy: *bRad, Battery: p.Battery, Charging: p.Charging}
				m.Since = nil
			}
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	uids := make([]uuid.UUID, len(out))
	for i := range out {
		uids[i] = out[i].User.ID
	}
	online := s.onlineMap(uids)
	places, err := s.visiblePlaces(r.Context(), userID(r), userID(r))
	if err != nil {
		return err
	}
	for i := range out {
		// each person's privacy choices decide whether the viewer learns they are online, and their status
		id := out[i].User.ID
		out[i].Online = online[id] && s.allows(r.Context(), id, userID(r), "online")
		if !s.allows(r.Context(), id, userID(r), "about") {
			out[i].User.Bio, out[i].User.Status = "", ""
		}
		if l := out[i].Location; l != nil && (out[i].Bubble == nil || out[i].User.ID == userID(r)) {
			out[i].Place = placeAt(places, l.Lat, l.Lng)
		}
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) setSharing(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Sharing bool `json:"sharing"`
		Minutes int  `json:"minutes"` // with sharing=false: pause for this long, then resume automatically
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Minutes < 0 || in.Minutes > 7*24*60 {
		return bad("minutes must be 0-10080")
	}
	var resume *time.Time
	if !in.Sharing && in.Minutes > 0 {
		t := time.Now().Add(time.Duration(in.Minutes) * time.Minute)
		resume = &t
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE circle_members SET sharing=$3, sharing_resume_at=$4 WHERE circle_id=$1 AND user_id=$2`, cid, userID(r), in.Sharing, resume)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return forbidden()
	}
	me := userID(r)
	if !in.Sharing {
		s.DB.Exec(r.Context(), `UPDATE journeys SET ended_at=now() WHERE circle_id=$1 AND user_id=$2 AND ended_at IS NULL`, cid, me)
	}
	s.invalidateCircle(r.Context(), cid, me)
	mates, _ := s.circleMates(r.Context(), cid, me)
	s.deliver(mates, &frame{T: "sharing", U: &me, D: map[string]any{"circle_id": cid, "sharing": in.Sharing}}, nil, false)
	s.afterSharingChange(r.Context(), cid, me, in.Sharing, in.Minutes)
	w.WriteHeader(204)
	return nil
}

// leaveCircle removes user; if they were the last admin, promotes the longest-standing member; deletes an empty circle.
func (s *Server) leaveCircle(ctx context.Context, cid, user uuid.UUID) error {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `DELETE FROM circle_members WHERE circle_id=$1 AND user_id=$2`, cid, user); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM room_members WHERE user_id=$2 AND room_id IN (SELECT id FROM rooms WHERE circle_id=$1)`, cid, user); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE journeys SET ended_at=now() WHERE circle_id=$1 AND user_id=$2 AND ended_at IS NULL`, cid, user); err != nil {
		return err
	}
	var left, admins int
	tx.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE role='admin') FROM circle_members WHERE circle_id=$1`, cid).Scan(&left, &admins)
	switch {
	case left == 0:
		if _, err := tx.Exec(ctx, `DELETE FROM circles WHERE id=$1`, cid); err != nil {
			return err
		}
	case admins == 0:
		if _, err := tx.Exec(ctx, `UPDATE circle_members SET role='admin' WHERE circle_id=$1 AND user_id=
			(SELECT user_id FROM circle_members WHERE circle_id=$1 ORDER BY joined_at LIMIT 1)`, cid); err != nil {
			return err
		}
		tx.Exec(ctx, `UPDATE circles SET owner_id=(SELECT user_id FROM circle_members WHERE circle_id=$1 AND role='admin' ORDER BY joined_at LIMIT 1) WHERE id=$1 AND owner_id=$2`, cid, user)
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	s.invalidateCircle(ctx, cid, user)
	if left > 0 {
		mates, _ := s.circleMates(ctx, cid, user)
		s.deliver(mates, &frame{T: "member_left", U: &user, D: map[string]any{"circle_id": cid}}, nil, false)
	}
	return nil
}

func (s *Server) listEvents(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, err := s.memberRole(r.Context(), cid, userID(r)); err != nil {
		return err
	}
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	if before <= 0 {
		before = 1 << 62
	}
	// Members only see activity from after they joined (plus their own earlier events): arrivals, departures and
	// alerts reveal where people were, so they must not be readable retroactively by a new member.
	rows, err := s.DB.Query(r.Context(), `SELECT e.id,e.user_id,e.kind,e.data,e.created_at FROM events e
		JOIN circle_members v ON v.circle_id=e.circle_id AND v.user_id=$3
		WHERE e.circle_id=$1 AND e.id<$2 AND (e.user_id=$3 OR e.created_at >= v.joined_at)
		ORDER BY e.id DESC LIMIT 50`, cid, before, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	type ev struct {
		ID        int64          `json:"id"`
		UserID    uuid.UUID      `json:"user_id"`
		Kind      string         `json:"kind"`
		Data      map[string]any `json:"data"`
		CreatedAt time.Time      `json:"created_at"`
	}
	out := []ev{}
	for rows.Next() {
		var e ev
		if err := rows.Scan(&e.ID, &e.UserID, &e.Kind, &e.Data, &e.CreatedAt); err != nil {
			return err
		}
		out = append(out, e)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) roomMembersOfCircle(ctx context.Context, cid uuid.UUID) ([]uuid.UUID, error) {
	return s.circleMates(ctx, cid, uuid.Nil)
}

// previewCircle says what an invite code leads to, so the person can decide before anything is shared.
func (s *Server) previewCircle(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	if !s.allow("join:"+me.String(), 30, time.Hour) {
		return tooMany()
	}
	var out struct {
		Name     string `json:"name"`
		Emoji    string `json:"emoji"`
		Members  int    `json:"members"`
		Owner    string `json:"owner"`
		Approval bool   `json:"approval"`
		Joined   bool   `json:"joined"`
	}
	var expires *time.Time
	err := s.DB.QueryRow(r.Context(), `SELECT c.name, c.emoji, c.join_approval, c.invite_expires_at, u.display_name,
		(SELECT count(*) FROM circle_members WHERE circle_id=c.id), EXISTS(SELECT 1 FROM circle_members WHERE circle_id=c.id AND user_id=$2)
		FROM circles c JOIN users u ON u.id=c.owner_id WHERE c.invite_code=$1`, strings.ToUpper(strings.TrimSpace(r.PathValue("code"))), me).
		Scan(&out.Name, &out.Emoji, &out.Approval, &expires, &out.Owner, &out.Members, &out.Joined)
	if err != nil || (expires != nil && expires.Before(time.Now())) {
		return &httpErr{404, "invalid invite code"}
	}
	writeJSON(w, 200, out)
	return nil
}
