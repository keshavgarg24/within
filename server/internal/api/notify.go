package api

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

// frame is the WebSocket envelope sent to the app.
type frame struct {
	T string     `json:"t"`
	U *uuid.UUID `json:"u,omitempty"`
	D any        `json:"d,omitempty"`
}

// deliver sends a WebSocket frame to each user (on this instance and, via Redis, on others), and a push to
// those who are not looking at the app. always=true pushes even to foreground users (SOS, crash).
func (s *Server) deliver(users []uuid.UUID, f *frame, n *push.Notification, always bool) {
	if len(users) == 0 {
		return
	}
	if f != nil {
		if b, err := json.Marshal(f); err == nil {
			for _, u := range users {
				s.Hub.Send(u, b)
			}
			s.publish(users, b)
		}
	}
	if n == nil || s.Push == nil {
		return
	}
	targets := users
	if !always {
		fg := s.foregroundMap(users)
		targets = nil
		for _, u := range users {
			if !fg[u] {
				targets = append(targets, u)
			}
		}
	}
	if len(targets) == 0 {
		return
	}
	s.bg.Add(1)
	go func() {
		defer s.bg.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		rows, err := s.DB.Query(ctx, `SELECT platform, push_token FROM devices WHERE user_id = ANY($1::uuid[])`, ids(targets))
		if err != nil {
			return
		}
		var devs []push.Device
		for rows.Next() {
			var d push.Device
			if rows.Scan(&d.Platform, &d.Token) == nil {
				devs = append(devs, d)
			}
		}
		rows.Close()
		s.Push.Send(ctx, devs, *n)
	}()
}

// circleMates returns the other members of circle (excluding `except`).
func (s *Server) circleMates(ctx context.Context, circle, except uuid.UUID) ([]uuid.UUID, error) {
	rows, err := s.DB.Query(ctx, `SELECT user_id FROM circle_members WHERE circle_id=$1 AND user_id<>$2`, circle, except)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []uuid.UUID
	for rows.Next() {
		var u uuid.UUID
		if err := rows.Scan(&u); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// sharingMates returns everyone who shares a circle with u in which u is currently sharing (cached).
func (s *Server) sharingMates(ctx context.Context, u uuid.UUID) ([]uuid.UUID, error) {
	// The cache key embeds a generation that every membership/sharing change bumps (see invalidateCircle). A reader
	// that loaded the database before a change can only write under the OLD generation, which nobody reads anymore.
	gen, cacheOK := s.matesGen(u)
	key := "mates:" + u.String() + ":" + gen
	var out []uuid.UUID
	if cacheOK && s.cacheGet(key, &out) {
		return out, nil
	}
	rows, err := s.DB.Query(ctx, `SELECT DISTINCT b.user_id FROM circle_members a
		JOIN circle_members b ON a.circle_id=b.circle_id
		WHERE a.user_id=$1 AND a.sharing AND (a.bubble_until IS NULL OR a.bubble_until <= now()) AND b.user_id<>$1`, u)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out = []uuid.UUID{}
	for rows.Next() {
		var x uuid.UUID
		if err := rows.Scan(&x); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if cacheOK {
		s.cacheSet(key, out, matesTTL)
	}
	return out, nil
}

// addEvent records a circle event and returns its id.
func (s *Server) addEvent(ctx context.Context, circle, user uuid.UUID, kind string, data map[string]any) (int64, error) {
	b, _ := json.Marshal(data)
	var id int64
	err := s.DB.QueryRow(ctx, `INSERT INTO events(circle_id,user_id,kind,data) VALUES($1,$2,$3,$4) RETURNING id`,
		circle, user, kind, b).Scan(&id)
	return id, err
}

func (s *Server) displayName(ctx context.Context, u uuid.UUID) string {
	var n string
	if s.cacheGet("name:"+u.String(), &n) {
		return n
	}
	if s.DB.QueryRow(ctx, `SELECT display_name FROM users WHERE id=$1`, u).Scan(&n) == nil {
		s.cacheSet("name:"+u.String(), n, nameTTL)
	}
	return n
}

// announce stores an event and delivers it to the rest of the circle.
func (s *Server) announce(ctx context.Context, circle, actor uuid.UUID, kind string, data map[string]any, n *push.Notification, always bool) error {
	if data == nil {
		data = map[string]any{}
	}
	if _, ok := data["name"]; !ok {
		data["name"] = s.displayName(ctx, actor)
	}
	id, err := s.addEvent(ctx, circle, actor, kind, data)
	if err != nil {
		return err
	}
	mates, err := s.circleMates(ctx, circle, actor)
	if err != nil {
		return err
	}
	s.deliver(mates, &frame{T: "event", U: &actor, D: map[string]any{
		"id": id, "circle_id": circle, "kind": kind, "data": data, "created_at": time.Now().UTC()}}, n, always)
	return nil
}

// announcePlace is announce for arrivals and departures: everyone sees the event, but people who muted alerts
// about the actor get no push.
func (s *Server) announcePlace(ctx context.Context, circle, actor uuid.UUID, kind string, data map[string]any, n *push.Notification) {
	if err := s.announce(ctx, circle, actor, kind, data, nil, false); err != nil {
		return
	}
	mates, err := s.circleMates(ctx, circle, actor)
	if err != nil {
		return
	}
	muted := map[uuid.UUID]bool{}
	rows, err := s.DB.Query(ctx, `SELECT viewer_id FROM alert_mutes WHERE target_id=$1`, actor)
	if err != nil {
		return
	}
	for rows.Next() {
		var u uuid.UUID
		if rows.Scan(&u) == nil {
			muted[u] = true
		}
	}
	rows.Close()
	s.deliver(s.alerting(mates, muted), nil, n, false)
}
