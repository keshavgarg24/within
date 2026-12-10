package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

func (s *Server) blockedBetween(ctx context.Context, a, b uuid.UUID) (bool, error) {
	var ok bool
	err := s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1))`, a, b).Scan(&ok)
	return ok, err
}

// unmuted removes the people who muted a chat from a push audience.
func (s *Server) unmuted(ctx context.Context, room uuid.UUID, users []uuid.UUID) []uuid.UUID {
	rows, err := s.DB.Query(ctx, `SELECT user_id FROM room_members WHERE room_id=$1 AND muted_until > now()`, room)
	if err != nil {
		return users
	}
	defer rows.Close()
	muted := map[uuid.UUID]bool{}
	for rows.Next() {
		var u uuid.UUID
		if rows.Scan(&u) == nil {
			muted[u] = true
		}
	}
	return s.alerting(users, muted)
}

// ---- blocking and reporting ----

func (s *Server) listBlocks(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=$1 ORDER BY b.created_at DESC`, userID(r))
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

func (s *Server) blockUser(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		UserID uuid.UUID `json:"user_id"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if in.UserID == me {
		return bad("you cannot block yourself")
	}
	if !s.allow("block:"+me.String(), 60, time.Hour) {
		return tooMany()
	}
	var exists bool
	s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1)`, in.UserID).Scan(&exists)
	if !exists {
		return notFound()
	}
	a, b := orderPair(me, in.UserID)
	s.DB.Exec(r.Context(), `DELETE FROM friendships WHERE user_a=$1 AND user_b=$2`, a, b)
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, me, in.UserID); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) unblockUser(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM blocks WHERE blocker_id=$1 AND blocked_id=$2`, userID(r), id); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) createReport(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Kind       string     `json:"kind"`
		TargetUser *uuid.UUID `json:"target_user"`
		TargetRef  string     `json:"target_ref"`
		Reason     string     `json:"reason"`
		Details    string     `json:"details"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	switch in.Kind {
	case "user", "post", "message", "story", "other":
	default:
		return bad("unknown report kind")
	}
	in.Reason, in.Details = clip(in.Reason, 80), clip(in.Details, 1000)
	if in.Reason == "" {
		return bad("choose a reason")
	}
	if !s.allow("report:"+me.String(), 20, 24*time.Hour) {
		return tooMany()
	}
	id := uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO reports(id,reporter_id,target_user,kind,target_ref,reason,details) VALUES($1,$2,$3,$4,$5,$6,$7)`,
		id, me, in.TargetUser, in.Kind, clip(in.TargetRef, 80), in.Reason, in.Details); err != nil {
		return err
	}
	s.notifyAdmins(r.Context(), "New report", in.Kind+": "+in.Reason, map[string]string{"type": "limit", "report_id": id.String()}, "", nil)
	writeJSON(w, 201, map[string]any{"id": id})
	return nil
}

// ---- profiles ----

func (s *Server) profile(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	ctx := r.Context()
	var u struct {
		personDTO
		Bio, Status, StatusEmoji string
		Discoverable             bool
	}
	if err := s.DB.QueryRow(ctx, `SELECT id,username,display_name,avatar_key,bio,status,status_emoji,discoverable FROM users
		WHERE id=$1 AND deletion_due_at IS NULL AND suspended_at IS NULL`, id).
		Scan(&u.ID, &u.Username, &u.DisplayName, &u.AvatarKey, &u.Bio, &u.Status, &u.StatusEmoji, &u.Discoverable); err != nil {
		return notFound()
	}
	blocked, _ := s.blockedBetween(ctx, me, id)
	shared, _ := s.sharesCircle(ctx, me, id)
	var friend string
	a, b := orderPair(me, id)
	var status string
	var by uuid.UUID
	if s.DB.QueryRow(ctx, `SELECT status,requested_by FROM friendships WHERE user_a=$1 AND user_b=$2`, a, b).Scan(&status, &by) == nil {
		switch {
		case status == "accepted":
			friend = "friends"
		case by == me:
			friend = "pending_out"
		default:
			friend = "pending_in"
		}
	}
	if id != me && (blocked || (!u.Discoverable && !shared && friend == "")) {
		return notFound()
	}
	connected := id == me || shared || friend == "friends"
	out := map[string]any{
		"user":         map[string]any{"id": u.ID, "username": u.Username, "display_name": u.DisplayName, "avatar_key": u.AvatarKey},
		"friend_state": friend, "shared_circle": shared, "me": id == me,
	}
	if !s.allows(ctx, id, me, "profile_photo") {
		out["user"].(map[string]any)["avatar_key"] = nil
	}
	if connected {
		if s.allows(ctx, id, me, "about") {
			out["user"].(map[string]any)["bio"] = u.Bio
			out["user"].(map[string]any)["status"] = u.Status
			out["user"].(map[string]any)["status_emoji"] = u.StatusEmoji
		}
		var friends, posts int
		s.DB.QueryRow(ctx, `SELECT count(*) FROM friendships WHERE (user_a=$1 OR user_b=$1) AND status='accepted'`, id).Scan(&friends)
		s.DB.QueryRow(ctx, `SELECT count(*) FROM posts WHERE author_id=$1 AND visibility <> 'private'`, id).Scan(&posts)
		out["friends_count"], out["posts_count"] = friends, posts
		rows, err := s.DB.Query(ctx, `SELECT c.id,c.name,c.emoji FROM circle_members x JOIN circle_members y ON x.circle_id=y.circle_id JOIN circles c ON c.id=x.circle_id
			WHERE x.user_id=$1 AND y.user_id=$2`, me, id)
		if err == nil {
			type sc struct {
				ID    uuid.UUID `json:"id"`
				Name  string    `json:"name"`
				Emoji string    `json:"emoji"`
			}
			circles := []sc{}
			for rows.Next() {
				var c sc
				if rows.Scan(&c.ID, &c.Name, &c.Emoji) == nil {
					circles = append(circles, c)
				}
			}
			rows.Close()
			out["shared_circles"] = circles
		}
	}
	var byMe bool
	s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM blocks WHERE blocker_id=$1 AND blocked_id=$2)`, me, id).Scan(&byMe)
	out["blocked_by_me"] = byMe
	writeJSON(w, 200, out)
	return nil
}

// ---- group chats ----

func (s *Server) roomRole(r *http.Request, room uuid.UUID) (kind, role string, err error) {
	err = s.DB.QueryRow(r.Context(), `SELECT r.kind, rm.role FROM rooms r JOIN room_members rm ON rm.room_id=r.id AND rm.user_id=$2 WHERE r.id=$1`, room, userID(r)).Scan(&kind, &role)
	if err != nil {
		err = notFound()
	}
	return
}

func (s *Server) searchMessages(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, _, err := s.roomRole(r, id); err != nil {
		return err
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if len([]rune(q)) < 2 || len(q) > 60 {
		return bad("q must be 2-60 characters")
	}
	if !s.allow("msgsearch:"+userID(r).String(), 60, time.Minute) {
		return tooMany()
	}
	q = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q)
	rows, err := s.DB.Query(r.Context(), `SELECT id,sender_id,body,created_at FROM messages WHERE room_id=$1 AND kind='text' AND body ILIKE '%' || $2 || '%'
		AND (expires_at IS NULL OR expires_at>now()) ORDER BY id DESC LIMIT 50`, id, q)
	if err != nil {
		return err
	}
	defer rows.Close()
	type hit struct {
		ID        int64     `json:"id"`
		SenderID  uuid.UUID `json:"sender_id"`
		Body      string    `json:"body"`
		CreatedAt time.Time `json:"created_at"`
	}
	out := []hit{}
	for rows.Next() {
		var h hit
		if err := rows.Scan(&h.ID, &h.SenderID, &h.Body, &h.CreatedAt); err != nil {
			return err
		}
		out = append(out, h)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// reactStory tells a story's author about an emoji reaction.
func (s *Server) reactStory(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.storyAccess(r)
	if err != nil {
		return err
	}
	var in struct {
		Emoji string `json:"emoji"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	e := clip(in.Emoji, 8)
	if e == "" || author == me {
		return bad("nothing to react with")
	}
	if !s.allow("storyreact:"+me.String(), 120, time.Hour) {
		return tooMany()
	}
	who := s.displayName(r.Context(), me)
	s.notifyUser(r.Context(), author, "story_react", map[string]any{"story_id": id, "user_id": me, "name": who, "emoji": e},
		pushNote(who, "reacted "+e+" to your story", "story:"+itoa(id), map[string]string{"type": "story_react", "user_id": me.String()}))
	w.WriteHeader(204)
	return nil
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
