package api

import (
	"github.com/google/uuid"
	"net/http"
	"time"

	"within/server/internal/geo"
	"within/server/internal/push"
)

type safetyIn struct {
	Lat       float64 `json:"lat"`
	Lng       float64 `json:"lng"`
	Message   string  `json:"message"`
	Speed     float64 `json:"speed"`
	Confirmed bool    `json:"confirmed"`
}

// safetyEvent powers SOS, check-in and crash alerts. SOS/crash push even to foreground users.
func (s *Server) safetyEvent(kind, verb string, critical bool) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		cid, err := pathUUID(r, "id")
		if err != nil {
			return err
		}
		me := userID(r)
		if _, err := s.memberRole(r.Context(), cid, me); err != nil {
			return err
		}
		var in safetyIn
		if err := decode(w, r, &in); err != nil {
			return err
		}
		if !s.allow(kind+":"+me.String(), 20, time.Hour) {
			return tooMany()
		}
		data := map[string]any{"message": clip(in.Message, 200)}
		if geo.ValidCoord(in.Lat, in.Lng) && (in.Lat != 0 || in.Lng != 0) {
			data["lat"], data["lng"] = in.Lat, in.Lng
		}
		if kind == "crash" {
			data["speed"], data["confirmed"] = in.Speed, in.Confirmed
		}
		who := s.displayName(r.Context(), me)
		body := who + " " + verb
		if m, _ := data["message"].(string); m != "" {
			body += ": " + m
		}
		if err := s.announce(r.Context(), cid, me, kind, data, &push.Notification{
			Title: who, Body: body, Thread: kind + ":" + me.String(), Critical: critical,
			Data: map[string]string{"type": kind, "user_id": me.String(), "circle_id": cid.String()},
		}, critical); err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	}
}

// pingMember asks a circle-mate's phone to report its location now (silent push + live socket).
func (s *Server) pingMember(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	me := userID(r)
	if _, err := s.memberRole(r.Context(), cid, me); err != nil {
		return err
	}
	if _, err := s.memberRole(r.Context(), cid, target); err != nil {
		return notFound()
	}
	if !s.allow("ping:"+me.String()+":"+target.String(), 1, 10*time.Second) {
		return tooMany()
	}
	s.deliver([]uuid.UUID{target}, &frame{T: "ping", U: &me}, &push.Notification{Silent: true,
		Data: map[string]string{"type": "ping", "from": me.String()}}, true)
	w.WriteHeader(204)
	return nil
}
