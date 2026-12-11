package api

import (
	"net/http"
	"slices"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
	"within/server/internal/push"
)

const watchTTL = 45 * time.Second

// watch asks a circle-mate's phone to report often while the caller is looking at them. The app repeats the
// call every 30 s; the phone returns to its battery-friendly rate when the key expires.
func (s *Server) watch(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	if target == me {
		return bad("cannot watch yourself")
	}
	ok, err := s.canSeeLocation(r.Context(), me, target)
	if err != nil {
		return err
	}
	if !ok {
		return notFound()
	}
	if !s.allow("watch:"+me.String(), 30, time.Minute) {
		return tooMany()
	}
	rc, cancel := rctx()
	defer cancel()
	s.Redis.Set(rc, "watch:"+target.String(), 1, watchTTL)
	// A silent push wakes a suspended phone; Apple throttles these, so at most one every two minutes.
	var n *push.Notification
	if first, _ := s.Redis.SetNX(rc, "watchpush:"+target.String(), 1, 2*time.Minute).Result(); first {
		n = &push.Notification{Silent: true, Data: map[string]string{"type": "watch"}}
	}
	s.deliver([]uuid.UUID{target}, &frame{T: "watch", D: map[string]any{"seconds": int(watchTTL.Seconds())}}, n, true)
	w.WriteHeader(204)
	return nil
}

func (s *Server) isWatched(u uuid.UUID) bool {
	rc, cancel := rctx()
	defer cancel()
	return s.Redis.Exists(rc, "watch:"+u.String()).Val() == 1
}

// setAlerts turns arrive/leave pushes about one person on or off for the caller.
func (s *Server) setAlerts(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		PlaceAlerts bool `json:"place_alerts"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if ok, err := s.canSeeLocation(r.Context(), me, target); err != nil {
		return err
	} else if !ok {
		return notFound()
	}
	q := `INSERT INTO alert_mutes(viewer_id,target_id) VALUES($1,$2) ON CONFLICT DO NOTHING`
	if in.PlaceAlerts {
		q = `DELETE FROM alert_mutes WHERE viewer_id=$1 AND target_id=$2`
	}
	if _, err := s.DB.Exec(r.Context(), q, me, target); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// setBubble hides the caller's precise position from one circle for a while. minutes=0 pops it.
func (s *Server) setBubble(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Minutes int     `json:"minutes"`
		Radius  float64 `json:"radius"`
		Lat     float64 `json:"lat"`
		Lng     float64 `json:"lng"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if in.Minutes < 0 || in.Minutes > 360 {
		return bad("minutes must be 0-360")
	}
	var until *time.Time
	if in.Minutes > 0 {
		if !geo.ValidCoord(in.Lat, in.Lng) || in.Radius < 250 || in.Radius > 50000 {
			return bad("a position and a radius of 250-50000 metres are required")
		}
		t := time.Now().Add(time.Duration(in.Minutes) * time.Minute)
		until = &t
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE circle_members SET bubble_until=$3,bubble_lat=$4,bubble_lng=$5,bubble_radius=$6
		WHERE circle_id=$1 AND user_id=$2`, cid, me, until, in.Lat, in.Lng, in.Radius)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return forbidden()
	}
	if in.Minutes > 0 { // a journey cannot continue while the position is hidden
		s.DB.Exec(r.Context(), `UPDATE journeys SET ended_at=now() WHERE circle_id=$1 AND user_id=$2 AND ended_at IS NULL`, cid, me)
	}
	s.invalidateCircle(r.Context(), cid, me)
	mates, _ := s.circleMates(r.Context(), cid, me)
	s.deliver(mates, &frame{T: "sharing", U: &me, D: map[string]any{"circle_id": cid}}, nil, false)
	w.WriteHeader(204)
	return nil
}

// alerting filters out the people who muted place alerts about actor.
func (s *Server) alerting(r []uuid.UUID, muted map[uuid.UUID]bool) []uuid.UUID {
	out := make([]uuid.UUID, 0, len(r))
	for _, u := range r {
		if !muted[u] {
			out = append(out, u)
		}
	}
	return out
}

// getPersonAlerts and setPersonAlerts: which kinds of alert about one person the caller has switched off.
func (s *Server) getPersonAlerts(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	muted := []string{}
	s.DB.QueryRow(r.Context(), `SELECT muted FROM person_alert_prefs WHERE viewer_id=$1 AND target_id=$2`, userID(r), target).Scan(&muted)
	writeJSON(w, 200, map[string]any{"muted": muted, "kinds": mutableForPerson})
	return nil
}

func (s *Server) setPersonAlerts(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Muted []string `json:"muted"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	clean := []string{}
	for _, c := range in.Muted {
		if !personMutable(c) {
			return bad("that kind of alert cannot be switched off for one person")
		}
		if !slices.Contains(clean, c) {
			clean = append(clean, c)
		}
	}
	me := userID(r)
	if me == target {
		return bad("choose someone else")
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO person_alert_prefs(viewer_id,target_id,muted) SELECT $1,u.id,$3 FROM users u WHERE u.id=$2
		ON CONFLICT (viewer_id,target_id) DO UPDATE SET muted=$3`, me, target, clean); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}
