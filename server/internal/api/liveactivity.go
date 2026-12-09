package api

import (
	"context"
	"net/http"
	"regexp"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

var hexToken = regexp.MustCompile(`^[0-9a-fA-F]{32,512}$`)

// putActivityToken stores an ActivityKit token. Holding one grants nothing by itself: every send is addressed to
// the members of the subject's circle only.
func (s *Server) putActivityToken(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Token string `json:"token"`
		Kind  string `json:"kind"`
		Ref   string `json:"ref"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if !hexToken.MatchString(in.Token) || (in.Kind != "start" && in.Kind != "update") || len(in.Ref) > 64 {
		return bad("invalid activity token")
	}
	me := userID(r)
	if !s.allow("acttok:"+me.String(), 60, time.Hour) {
		return tooMany()
	}
	// An activity that was started by push cannot tell the app whom it is about: use what we started on this user's
	// phone. A token that is already registered keeps its subject.
	inferred := in.Ref == ""
	if inferred && in.Kind == "update" {
		rc, cancel := rctx()
		in.Ref = s.Redis.Get(rc, "lastact:"+me.String()).Val()
		cancel()
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO activity_tokens(token,user_id,kind,ref) VALUES($1,$2,$3,$4)
		ON CONFLICT (token) DO UPDATE SET user_id=EXCLUDED.user_id, kind=EXCLUDED.kind,
		  ref=CASE WHEN $5 AND activity_tokens.user_id=EXCLUDED.user_id THEN activity_tokens.ref ELSE EXCLUDED.ref END, updated_at=now()`,
		in.Token, me, in.Kind, in.Ref, inferred); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// sendActivities pushes to the matching tokens of exactly these users, in the background.
func (s *Server) sendActivities(users []uuid.UUID, kind, ref string, a push.Activity) {
	if s.Push == nil || len(users) == 0 {
		return
	}
	s.bg.Add(1)
	go func() {
		defer s.bg.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		rows, err := s.DB.Query(ctx, `SELECT token FROM activity_tokens WHERE user_id = ANY($1::uuid[]) AND kind=$2 AND ref=$3`, ids(users), kind, ref)
		if err != nil {
			return
		}
		var tokens []string
		for rows.Next() {
			var t string
			if rows.Scan(&t) == nil {
				tokens = append(tokens, t)
			}
		}
		rows.Close()
		s.Push.SendLive(ctx, tokens, a)
	}()
}

func (s *Server) startActivities(users []uuid.UUID, props map[string]any, body string) {
	subject, _ := props["userId"].(string)
	name, _ := props["name"].(string)
	rc, cancel := rctx()
	pipe := s.Redis.Pipeline()
	for _, u := range users {
		pipe.Set(rc, "lastact:"+u.String(), subject, time.Hour)
	}
	pipe.Exec(rc)
	cancel()
	s.sendActivities(users, "start", "", push.Activity{Event: "start", Props: props, URL: "within:///member/" + subject, Title: name, Body: body})
}

func (s *Server) updateActivities(users []uuid.UUID, ref string, props map[string]any) {
	s.sendActivities(users, "update", ref, push.Activity{Event: "update", Props: props})
}

func (s *Server) endActivities(users []uuid.UUID, ref string, props map[string]any) {
	s.sendActivities(users, "update", ref, push.Activity{Event: "end", Props: props})
}
