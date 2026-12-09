package api

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
	"within/server/internal/places"
)

type meetupDTO struct {
	ID        uuid.UUID  `json:"id"`
	CircleID  uuid.UUID  `json:"circle_id"`
	Name      string     `json:"name"`
	Address   string     `json:"address"`
	Lat       float64    `json:"lat"`
	Lng       float64    `json:"lng"`
	ExpiresAt time.Time  `json:"expires_at"`
	CreatedBy *uuid.UUID `json:"created_by"`
	People    []etaDTO   `json:"people,omitempty"`
}

type etaDTO struct {
	UserID    uuid.UUID  `json:"user_id"`
	Arrived   bool       `json:"arrived"`
	Hidden    bool       `json:"hidden,omitempty"` // sharing is paused or in a bubble
	DistanceM float64    `json:"distance_m"`
	EtaS      float64    `json:"eta_s"`
	Source    string     `json:"source"`
	ArrivedAt *time.Time `json:"arrived_at,omitempty"`
}

func (s *Server) createMeetup(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	var in struct {
		Name    string  `json:"name"`
		Address string  `json:"address"`
		Lat     float64 `json:"lat"`
		Lng     float64 `json:"lng"`
		Minutes int     `json:"minutes"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Name, in.Address = clip(in.Name, 80), clip(in.Address, 160)
	if in.Name == "" || !geo.ValidCoord(in.Lat, in.Lng) || (in.Lat == 0 && in.Lng == 0) {
		return bad("a name and a place are required")
	}
	if in.Minutes < 15 || in.Minutes > 720 {
		in.Minutes = 120
	}
	me := userID(r)
	if !s.allow("meetup:"+me.String(), 20, time.Hour) {
		return tooMany()
	}
	m := meetupDTO{ID: uuid.New(), CircleID: cid, Name: in.Name, Address: in.Address, Lat: in.Lat, Lng: in.Lng, CreatedBy: &me, ExpiresAt: time.Now().Add(time.Duration(in.Minutes) * time.Minute)}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO meetups(id,circle_id,created_by,name,address,lat,lng,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
		m.ID, cid, me, m.Name, m.Address, m.Lat, m.Lng, m.ExpiresAt); err != nil {
		return err
	}
	s.invalidateCircle(r.Context(), cid, me)
	who := s.displayName(r.Context(), me)
	s.announce(r.Context(), cid, me, "meetup", map[string]any{"meetup_id": m.ID, "place": m.Name, "name": who},
		pushNote(who, "wants to meet at "+m.Name, "meetup:"+m.ID.String(), map[string]string{"type": "meetup", "circle_id": cid.String(), "meetup_id": m.ID.String()}), false)
	writeJSON(w, 201, m)
	return nil
}

func (s *Server) listMeetups(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,circle_id,name,address,lat,lng,expires_at,created_by FROM meetups
		WHERE circle_id=$1 AND ended_at IS NULL AND expires_at>now() ORDER BY created_at DESC LIMIT 5`, cid)
	if err != nil {
		return err
	}
	var out []meetupDTO
	for rows.Next() {
		var m meetupDTO
		if err := rows.Scan(&m.ID, &m.CircleID, &m.Name, &m.Address, &m.Lat, &m.Lng, &m.ExpiresAt, &m.CreatedBy); err != nil {
			rows.Close()
			return err
		}
		out = append(out, m)
	}
	rows.Close()
	for i := range out {
		out[i].People = s.meetupETAs(r.Context(), out[i])
	}
	if out == nil {
		out = []meetupDTO{}
	}
	writeJSON(w, 200, out)
	return nil
}

// meetupETAs works out how far every sharing member is from the meetup point.
func (s *Server) meetupETAs(ctx context.Context, m meetupDTO) []etaDTO {
	rows, err := s.DB.Query(ctx, `SELECT cm.user_id, (cm.sharing AND (cm.bubble_until IS NULL OR cm.bubble_until <= now())), l.lat, l.lng, ma.arrived_at
		FROM circle_members cm LEFT JOIN last_location l ON l.user_id=cm.user_id
		LEFT JOIN meetup_arrivals ma ON ma.meetup_id=$2 AND ma.user_id=cm.user_id WHERE cm.circle_id=$1 ORDER BY cm.joined_at`, m.CircleID, m.ID)
	if err != nil {
		return nil
	}
	type row struct {
		uid      uuid.UUID
		visible  bool
		lat, lng *float64
		arrived  *time.Time
	}
	var rs []row
	for rows.Next() {
		var x row
		if rows.Scan(&x.uid, &x.visible, &x.lat, &x.lng, &x.arrived) == nil {
			rs = append(rs, x)
		}
	}
	rows.Close()
	out := make([]etaDTO, len(rs))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 6)
	for i, x := range rs {
		out[i] = etaDTO{UserID: x.uid, Arrived: x.arrived != nil, ArrivedAt: x.arrived}
		if !x.visible || x.lat == nil {
			out[i].Hidden = !x.visible
			continue
		}
		if x.arrived != nil {
			continue
		}
		wg.Add(1)
		sem <- struct{}{}
		go func(i int, lat, lng float64) {
			defer wg.Done()
			defer func() { <-sem }()
			rt := s.route(ctx, lat, lng, m.Lat, m.Lng)
			out[i].DistanceM, out[i].EtaS, out[i].Source = rt.DistanceM, rt.DurationS, rt.Source
		}(i, *x.lat, *x.lng)
	}
	wg.Wait()
	return out
}

func (s *Server) endMeetup(w http.ResponseWriter, r *http.Request) error {
	id, cid, err := s.ownedRow(r, "mid", `SELECT circle_id FROM meetups WHERE id=$1`)
	if err != nil {
		return err
	}
	var by *uuid.UUID
	s.DB.QueryRow(r.Context(), `SELECT created_by FROM meetups WHERE id=$1`, id).Scan(&by)
	if err := s.mayRemove(r, cid, by); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE meetups SET ended_at=now() WHERE id=$1`, id); err != nil {
		return err
	}
	s.invalidateCircle(r.Context(), cid, userID(r))
	w.WriteHeader(204)
	return nil
}

// meetupArrival records the first time someone reaches a meetup point and tells the circle.
func (s *Server) meetupArrival(ctx context.Context, uid uuid.UUID, g gfPlace, who string) {
	tag, err := s.DB.Exec(ctx, `INSERT INTO meetup_arrivals(meetup_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, g.ID, uid)
	if err != nil || tag.RowsAffected() == 0 {
		return
	}
	s.announce(ctx, g.Circle, uid, "meetup_arrive", map[string]any{"meetup_id": g.ID, "place": g.Name, "name": who},
		pushNote(who, "arrived at "+g.Name, "meetup:"+g.ID.String(), map[string]string{"type": "meetup_arrive", "circle_id": g.Circle.String(), "meetup_id": g.ID.String(), "user_id": uid.String()}), false)
}

// route returns a cached driving estimate (traffic-adjusted for the time of day).
func (s *Server) route(ctx context.Context, fromLat, fromLng, toLat, toLng float64) places.Route {
	key := fmt.Sprintf("route:%.3f,%.3f>%.3f,%.3f", fromLat, fromLng, toLat, toLng)
	var rt places.Route
	if s.cacheGet(key, &rt) {
		return rt
	}
	c, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	rt = s.Places.Route(c, fromLat, fromLng, toLat, toLng, time.Now())
	ttl := 2 * time.Minute
	if rt.Source != "osrm" {
		ttl = 20 * time.Second // retry the real service soon
	}
	s.cacheSet(key, rt, ttl)
	return rt
}
