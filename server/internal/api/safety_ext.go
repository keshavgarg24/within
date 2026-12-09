package api

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

// postCheckIn tells one circle you are safe, with your position unless a bubble hides it.
func (s *Server) postCheckIn(r *http.Request, cid, me uuid.UUID) {
	ctx := r.Context()
	data := map[string]any{"message": "I'm safe"}
	var shows bool
	s.DB.QueryRow(ctx, `SELECT sharing AND (bubble_until IS NULL OR bubble_until <= now()) FROM circle_members WHERE circle_id=$1 AND user_id=$2`, cid, me).Scan(&shows)
	if lat, lng, ok, _ := s.visiblePosition(ctx, me, me); ok && shows {
		data["lat"], data["lng"] = lat, lng
	}
	who := s.displayName(ctx, me)
	s.announce(ctx, cid, me, "checkin", data, &push.Notification{Title: who, Body: who + " checked in: I'm safe", Thread: "checkin:" + me.String(),
		Data: map[string]string{"type": "checkin", "user_id": me.String(), "circle_id": cid.String()}}, false)
}

// requestCheckIn asks a circle-mate to check in; they get a push with an action button.
func (s *Server) requestCheckIn(w http.ResponseWriter, r *http.Request) error {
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
	if _, err := s.memberRole(r.Context(), cid, target); err != nil || target == me {
		return notFound()
	}
	if !s.allow("chkreq:"+me.String()+":"+target.String(), 1, 5*time.Minute) {
		return tooMany()
	}
	who := s.displayName(r.Context(), me)
	s.notifyUser(r.Context(), target, "checkin_request", map[string]any{"circle_id": cid, "user_id": me, "name": who},
		&push.Notification{Title: who, Subtitle: "Check-in request", Body: "would like you to check in", Thread: "chkreq:" + me.String(), Collapse: "chkreq:" + me.String(),
			Data: map[string]string{"type": "checkin_request", "user_id": me.String(), "circle_id": cid.String()}})
	w.WriteHeader(204)
	return nil
}

// pauseSharing is the timed version of the sharing switch: "pause for an hour".
func (s *Server) afterSharingChange(ctx context.Context, cid, me uuid.UUID, sharing bool, minutes int) {
	name := s.displayName(ctx, me)
	body := name + " paused location sharing"
	if sharing {
		body = name + " is sharing their location again"
	} else if minutes > 0 {
		body = fmt.Sprintf("%s paused location sharing for %s", name, durationWords(time.Duration(minutes)*time.Minute))
	}
	var circle string
	s.DB.QueryRow(ctx, `SELECT name FROM circles WHERE id=$1`, cid).Scan(&circle)
	mates, _ := s.circleMates(ctx, cid, me)
	s.deliver(mates, nil, &push.Notification{Title: circle, Body: body, Thread: "sharing:" + me.String(), Collapse: "sharing:" + me.String(),
		Data: map[string]string{"type": "sharing", "user_id": me.String(), "circle_id": cid.String()}}, false)
}
