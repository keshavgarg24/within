package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/push"
)

// connectedSQL is true when two users share a circle or are accepted friends. Arguments are SQL expressions.
func connectedSQL(me, other string) string {
	return fmt.Sprintf(`((EXISTS(SELECT 1 FROM circle_members ca JOIN circle_members cb ON ca.circle_id=cb.circle_id
		WHERE ca.user_id=%[1]s AND cb.user_id=%[2]s)
		OR EXISTS(SELECT 1 FROM friendships f WHERE f.user_a=LEAST(%[1]s,%[2]s) AND f.user_b=GREATEST(%[1]s,%[2]s) AND f.status='accepted'))
		AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=%[1]s AND b.blocked_id=%[2]s) OR (b.blocker_id=%[2]s AND b.blocked_id=%[1]s)))`, me, other)
}

func (s *Server) connected(ctx context.Context, a, b uuid.UUID) (bool, error) {
	var ok bool
	err := s.DB.QueryRow(ctx, `SELECT `+connectedSQL("$1::uuid", "$2::uuid"), a, b).Scan(&ok)
	return ok, err
}

func orderPair(a, b uuid.UUID) (uuid.UUID, uuid.UUID) {
	if a.String() < b.String() {
		return a, b
	}
	return b, a
}

type personDTO struct {
	ID          uuid.UUID `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	AvatarKey   *string   `json:"avatar_key"`
}

// ---- notifications (in-app inbox + live frame + push when the app is not open) ----

func (s *Server) notifyUser(ctx context.Context, uid uuid.UUID, kind string, data map[string]any, n *push.Notification) {
	b, _ := json.Marshal(data)
	var id int64
	var at time.Time
	if err := s.DB.QueryRow(ctx, `INSERT INTO notifications(user_id,kind,data,category) VALUES($1,$2,$3,$4) RETURNING id,created_at`, uid, kind, b, typeCategory[kind]).Scan(&id, &at); err != nil {
		return
	}
	s.deliver([]uuid.UUID{uid}, &frame{T: "notif", D: map[string]any{"id": id, "kind": kind, "data": data, "created_at": at}}, n, false)
}

func (s *Server) listNotifications(w http.ResponseWriter, r *http.Request) error {
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	if before <= 0 {
		before = 1 << 62
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,kind,data,read,created_at FROM notifications WHERE user_id=$1 AND id<$2 ORDER BY id DESC LIMIT 50`, userID(r), before)
	if err != nil {
		return err
	}
	defer rows.Close()
	type item struct {
		ID        int64          `json:"id"`
		Kind      string         `json:"kind"`
		Data      map[string]any `json:"data"`
		Read      bool           `json:"read"`
		CreatedAt time.Time      `json:"created_at"`
	}
	items := []item{}
	for rows.Next() {
		var i item
		if err := rows.Scan(&i.ID, &i.Kind, &i.Data, &i.Read, &i.CreatedAt); err != nil {
			return err
		}
		items = append(items, i)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	var unread int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM notifications WHERE user_id=$1 AND NOT read`, userID(r)).Scan(&unread)
	writeJSON(w, 200, map[string]any{"items": items, "unread": unread})
	return nil
}

func (s *Server) readNotifications(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		UpTo int64 `json:"up_to"` // 0 = everything
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.UpTo <= 0 {
		in.UpTo = 1 << 62
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE notifications SET read=true WHERE user_id=$1 AND id<=$2 AND NOT read`, userID(r), in.UpTo); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// ---- people search and friends ----

func (s *Server) searchUsers(w http.ResponseWriter, r *http.Request) error {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	if len(q) < 2 || len(q) > 24 {
		return bad("q must be 2-24 characters")
	}
	if !s.allow("search:"+userID(r).String(), 60, time.Minute) {
		return tooMany()
	}
	q = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q)
	rows, err := s.DB.Query(r.Context(), `SELECT id,username,display_name,avatar_key FROM users
		WHERE discoverable AND id<>$1 AND (username LIKE $2 || '%' OR lower(display_name) LIKE $2 || '%')
		  AND deletion_due_at IS NULL AND suspended_at IS NULL
		  AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=users.id) OR (b.blocker_id=users.id AND b.blocked_id=$1))
		  AND COALESCE((SELECT friend_requests FROM user_settings us WHERE us.user_id=users.id),'everyone') <> 'nobody'
		ORDER BY username LIMIT 20`, userID(r), q)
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

func (s *Server) requestFriend(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		UserID   *uuid.UUID `json:"user_id"`
		Username string     `json:"username"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("freq:"+me.String(), 30, time.Hour) {
		return tooMany()
	}
	var target uuid.UUID
	var discoverable bool
	var err error
	if in.UserID != nil {
		err = s.DB.QueryRow(r.Context(), `SELECT id,discoverable FROM users WHERE id=$1`, *in.UserID).Scan(&target, &discoverable)
	} else {
		err = s.DB.QueryRow(r.Context(), `SELECT id,discoverable FROM users WHERE username=$1`, strings.ToLower(strings.TrimSpace(in.Username))).Scan(&target, &discoverable)
	}
	if err != nil || target == me {
		return notFound()
	}
	var policy string
	var blocked bool
	s.DB.QueryRow(r.Context(), `SELECT COALESCE((SELECT friend_requests FROM user_settings WHERE user_id=$2),'everyone'),
		EXISTS(SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1))`, me, target).Scan(&policy, &blocked)
	if blocked || policy == "nobody" {
		return notFound()
	}
	shared, _ := s.sharesCircle(r.Context(), me, target)
	if (!discoverable || policy == "circles") && !shared {
		return notFound()
	}
	a, b := orderPair(me, target)
	var status string
	var by uuid.UUID
	err = s.DB.QueryRow(r.Context(), `SELECT status,requested_by FROM friendships WHERE user_a=$1 AND user_b=$2`, a, b).Scan(&status, &by)
	switch {
	case err == nil && status == "accepted":
		writeJSON(w, 200, map[string]string{"status": "accepted"})
		return nil
	case err == nil && by == me:
		writeJSON(w, 200, map[string]string{"status": "pending"})
		return nil
	case err == nil: // they already asked us: asking back accepts
		return s.finishAccept(w, r, a, b, me, target)
	case err != pgx.ErrNoRows:
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO friendships(user_a,user_b,requested_by,status) VALUES($1,$2,$3,'pending') ON CONFLICT DO NOTHING`, a, b, me); err != nil {
		return err
	}
	who := s.displayName(r.Context(), me)
	s.notifyUser(r.Context(), target, "friend_request", map[string]any{"user_id": me, "name": who},
		&push.Notification{Title: who, Body: "sent you a friend request", Thread: "friends",
			Data: map[string]string{"type": "friend_request", "user_id": me.String()}})
	writeJSON(w, 201, map[string]string{"status": "pending"})
	return nil
}

func (s *Server) finishAccept(w http.ResponseWriter, r *http.Request, a, b, me, other uuid.UUID) error {
	if _, err := s.DB.Exec(r.Context(), `UPDATE friendships SET status='accepted' WHERE user_a=$1 AND user_b=$2`, a, b); err != nil {
		return err
	}
	who := s.displayName(r.Context(), me)
	s.notifyUser(r.Context(), other, "friend_accepted", map[string]any{"user_id": me, "name": who},
		&push.Notification{Title: who, Body: "accepted your friend request", Thread: "friends",
			Data: map[string]string{"type": "friend_accepted", "user_id": me.String()}})
	writeJSON(w, 200, map[string]string{"status": "accepted"})
	return nil
}

func (s *Server) acceptFriend(w http.ResponseWriter, r *http.Request) error {
	other, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	a, b := orderPair(me, other)
	var status string
	var by uuid.UUID
	if err := s.DB.QueryRow(r.Context(), `SELECT status,requested_by FROM friendships WHERE user_a=$1 AND user_b=$2`, a, b).Scan(&status, &by); err != nil {
		return notFound()
	}
	if status != "pending" || by == me {
		return bad("no pending request from that user")
	}
	return s.finishAccept(w, r, a, b, me, other)
}

func (s *Server) removeFriend(w http.ResponseWriter, r *http.Request) error {
	other, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	a, b := orderPair(userID(r), other)
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM friendships WHERE user_a=$1 AND user_b=$2`, a, b); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) listFriends(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key,f.status,f.requested_by
		FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a=$1 THEN f.user_b ELSE f.user_a END
		WHERE f.user_a=$1 OR f.user_b=$1 ORDER BY f.created_at DESC`, me)
	if err != nil {
		return err
	}
	defer rows.Close()
	type fr struct {
		personDTO
		Status    string `json:"status"`
		Direction string `json:"direction"` // incoming | outgoing | mutual
	}
	out := []fr{}
	for rows.Next() {
		var f fr
		var by uuid.UUID
		if err := rows.Scan(&f.ID, &f.Username, &f.DisplayName, &f.AvatarKey, &f.Status, &by); err != nil {
			return err
		}
		switch {
		case f.Status == "accepted":
			f.Direction = "mutual"
		case by == me:
			f.Direction = "outgoing"
		default:
			f.Direction = "incoming"
		}
		out = append(out, f)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}
