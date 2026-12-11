package api

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/geo"
	"within/server/internal/push"
)

const (
	maxBatch        = 500
	maxPointAge     = 30 * 24 * time.Hour
	maxFuture       = 5 * time.Minute
	minFixAccuracy  = 100.0 // geofence transitions ignore fixes worse than this (metres)
	lowBatteryLevel = 15
)

func (s *Server) postLocation(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Points []pointDTO `json:"points"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if !s.allow("loc:"+userID(r).String(), 240, time.Minute) {
		return tooMany()
	}
	n, err := s.ingest(r.Context(), userID(r), in.Points)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"accepted": n, "watched": s.isWatched(userID(r))})
	return nil
}

// cleanPoints validates, drops bad samples, and returns the rest sorted by time.
func cleanPoints(pts []pointDTO, now time.Time) []pointDTO {
	out := make([]pointDTO, 0, len(pts))
	for _, p := range pts {
		if !geo.ValidCoord(p.Lat, p.Lng) || p.TS.IsZero() || p.TS.After(now.Add(maxFuture)) || p.TS.Before(now.Add(-maxPointAge)) {
			continue
		}
		if math.IsNaN(float64(p.Speed)) || math.IsInf(float64(p.Speed), 0) || p.Speed < 0 || p.Speed > 400 {
			p.Speed = 0
		}
		if p.Battery < -1 || p.Battery > 100 {
			p.Battery = -1
		}
		if p.Accuracy < 0 || math.IsNaN(float64(p.Accuracy)) {
			p.Accuracy = 0
		}
		p.Activity = clip(p.Activity, 24)
		p.TS = p.TS.UTC().Truncate(time.Millisecond)
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TS.Before(out[j].TS) })
	// A phone never needs more than one fix a second; denser input is noise that only costs storage.
	thin := out[:0]
	for _, p := range out {
		if n := len(thin); n > 0 && p.TS.Sub(thin[n-1].TS) < 900*time.Millisecond {
			continue
		}
		thin = append(thin, p)
	}
	return thin
}

const (
	maxPlausibleSpeed = 90.0 // m/s (324 km/h): faster between two fixes means one of them is wrong
	maxStoredAccuracy = 250.0
)

type prevFix struct {
	TS       time.Time
	Lat, Lng float64
	Accuracy float64
}

// filterPoints drops fixes that cannot be right (a GPS jump, a very poor fix) and fills in a missing speed from
// the distance travelled, so drives are recognised even when the phone did not report one.
func filterPoints(prev *prevFix, pts []pointDTO) []pointDTO {
	out := make([]pointDTO, 0, len(pts))
	last := prev
	for _, p := range pts {
		if float64(p.Accuracy) > maxSpeedAccuracy {
			p.Speed = 0 // a speed measured from a fix that vague is noise
		}
		if p.Accuracy > maxStoredAccuracy && last != nil {
			continue
		}
		if last != nil {
			if dt := p.TS.Sub(last.TS).Seconds(); dt > 0 {
				d := geo.Haversine(last.Lat, last.Lng, p.Lat, p.Lng)
				if d/dt > maxPlausibleSpeed && d > 100 {
					continue
				}
				// Filling in a missing speed from distance: only between two good fixes, and only for the ground that
				// their own error cannot explain. A phone lying still must never come out as "moving at 66 km/h".
				if moved := d - float64(p.Accuracy) - last.Accuracy; p.Speed <= 0 && dt >= 5 && dt <= 120 && moved > 25 &&
					float64(p.Accuracy) <= maxSpeedAccuracy && last.Accuracy <= maxSpeedAccuracy {
					p.Speed = float32(math.Min(moved/dt, 80))
				}
			}
		}
		out = append(out, p)
		if last == nil || p.TS.After(last.TS) {
			last = &prevFix{p.TS, p.Lat, p.Lng, float64(p.Accuracy)}
		}
	}
	return out
}

// ingest stores a batch (idempotent on (user, ts)) and, if the newest point is newer than the last known
// location, publishes it live and evaluates geofences and low-battery alerts.
func (s *Server) ingest(ctx context.Context, uid uuid.UUID, raw []pointDTO) (int, error) {
	defer func(t time.Time) { mIngest.Observe(time.Since(t).Seconds()) }(time.Now())
	if len(raw) > maxBatch {
		return 0, bad(fmt.Sprintf("at most %d points per request", maxBatch))
	}
	pts := cleanPoints(raw, time.Now())
	if len(pts) == 0 {
		return 0, nil
	}
	var prev *prevFix
	var pf prevFix
	if s.DB.QueryRow(ctx, `SELECT ts,lat,lng,accuracy FROM last_location WHERE user_id=$1`, uid).Scan(&pf.TS, &pf.Lat, &pf.Lng, &pf.Accuracy) == nil {
		prev = &pf
	}
	if pts = filterPoints(prev, pts); len(pts) == 0 {
		return 0, nil
	}
	last := pts[len(pts)-1]
	mates, err := s.sharingMates(ctx, uid)
	if err != nil {
		return 0, err
	}
	// One round trip: insert every point (idempotent on (user, ts)) and conditionally advance last_location.
	// The WHERE guard makes an out-of-order or duplicate batch a no-op, with no row lock held across calls.
	b := &pgx.Batch{}
	for _, p := range pts {
		// shared_with is computed by the database in the same statement, from the live sharing state: no cache, no race.
		b.Queue(`INSERT INTO locations(user_id,ts,lat,lng,accuracy,speed,heading,battery,charging,activity,phone_use,shared_with)
			VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
			       ARRAY(SELECT circle_id FROM circle_members WHERE user_id=$1 AND sharing AND (bubble_until IS NULL OR bubble_until <= now())))
			ON CONFLICT DO NOTHING`,
			uid, p.TS, p.Lat, p.Lng, p.Accuracy, p.Speed, p.Heading, p.Battery, p.Charging, p.Activity, p.PhoneUse)
	}
	var fresh bool
	var prevTS *time.Time
	var prevBat *int16
	var prevChg *bool
	b.Queue(`WITH prev AS (SELECT ts,battery,charging FROM last_location WHERE user_id=$1),
		up AS (
		  INSERT INTO last_location(user_id,ts,lat,lng,accuracy,speed,heading,battery,charging,activity,stay_since,stay_lat,stay_lng)
		  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$2,$3,$4)
		  ON CONFLICT (user_id) DO UPDATE SET ts=EXCLUDED.ts,lat=EXCLUDED.lat,lng=EXCLUDED.lng,accuracy=EXCLUDED.accuracy,
		    speed=EXCLUDED.speed,heading=EXCLUDED.heading,battery=EXCLUDED.battery,charging=EXCLUDED.charging,activity=EXCLUDED.activity,
		    stay_since=CASE WHEN (last_location.stay_lat IS NULL OR (EXCLUDED.accuracy <= 100 AND
		        111320 * sqrt(power(EXCLUDED.lat - last_location.stay_lat, 2) +
		          power((EXCLUDED.lng - last_location.stay_lng) * cos(radians(EXCLUDED.lat)), 2)) > 150)) THEN EXCLUDED.ts ELSE last_location.stay_since END,
		    stay_lat=CASE WHEN (last_location.stay_lat IS NULL OR (EXCLUDED.accuracy <= 100 AND
		        111320 * sqrt(power(EXCLUDED.lat - last_location.stay_lat, 2) +
		          power((EXCLUDED.lng - last_location.stay_lng) * cos(radians(EXCLUDED.lat)), 2)) > 150)) THEN EXCLUDED.lat ELSE last_location.stay_lat END,
		    stay_lng=CASE WHEN (last_location.stay_lat IS NULL OR (EXCLUDED.accuracy <= 100 AND
		        111320 * sqrt(power(EXCLUDED.lat - last_location.stay_lat, 2) +
		          power((EXCLUDED.lng - last_location.stay_lng) * cos(radians(EXCLUDED.lat)), 2)) > 150)) THEN EXCLUDED.lng ELSE last_location.stay_lng END
		  WHERE last_location.ts < EXCLUDED.ts
		  RETURNING 1)
		SELECT (SELECT count(*) FROM up) > 0, (SELECT ts FROM prev), (SELECT battery FROM prev), (SELECT charging FROM prev)`,
		uid, last.TS, last.Lat, last.Lng, last.Accuracy, last.Speed, last.Heading, last.Battery, last.Charging, last.Activity)
	br := s.DB.SendBatch(ctx, b)
	for range pts {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return 0, err
		}
	}
	if err := br.QueryRow().Scan(&fresh, &prevTS, &prevBat, &prevChg); err != nil {
		br.Close()
		return 0, err
	}
	if err := br.Close(); err != nil {
		return 0, err
	}
	mPoints.Add(float64(len(pts)))
	if !fresh {
		return len(pts), nil
	}

	s.deliver(mates, &frame{T: "loc", U: &uid, D: last}, nil, false)
	s.moveLive(ctx, uid, last)
	s.advanceJourney(ctx, uid, last)
	// A batch can hold a whole stretch of a drive: follow every new fix in order, not just the latest.
	newer := pts
	if prev != nil {
		newer = nil
		for _, p := range pts {
			if p.TS.After(prev.TS) {
				newer = append(newer, p)
			}
		}
	}
	if len(newer) > 200 {
		newer = newer[len(newer)-200:]
	}
	for _, p := range newer {
		s.trackDrive(ctx, uid, p)
	}

	if err := s.evalGeofences(ctx, uid, last); err != nil {
		return 0, err
	}
	if last.Battery >= 0 && last.Battery <= lowBatteryLevel && !last.Charging &&
		(prevTS == nil || *prevBat < 0 || *prevBat > lowBatteryLevel || *prevChg) {
		s.broadcastToSharingCircles(ctx, uid, "low_battery", map[string]any{"battery": last.Battery}, func(name, circle string) *push.Notification {
			return &push.Notification{Title: name, Body: fmt.Sprintf("Battery is low (%d%%)", last.Battery), Thread: "battery:" + uid.String(),
				Data: map[string]string{"type": "low_battery", "user_id": uid.String()}}
		})
	}
	return len(pts), nil
}

// broadcastToSharingCircles announces an event in every circle where uid is sharing.
func (s *Server) broadcastToSharingCircles(ctx context.Context, uid uuid.UUID, kind string, data map[string]any,
	note func(name, circle string) *push.Notification) {
	rows, err := s.DB.Query(ctx, `SELECT circle_id FROM circle_members WHERE user_id=$1 AND sharing AND (bubble_until IS NULL OR bubble_until <= now())`, uid)
	if err != nil {
		return
	}
	var circles []uuid.UUID
	for rows.Next() {
		var c uuid.UUID
		if rows.Scan(&c) == nil {
			circles = append(circles, c)
		}
	}
	rows.Close()
	name := s.displayName(ctx, uid)
	for _, c := range circles {
		var n *push.Notification
		if note != nil {
			n = note(name, c.String())
		}
		s.announce(ctx, c, uid, kind, data, n, false)
	}
}

type gfPlace struct {
	Meet   bool      `json:"m"` // a meetup point rather than a saved place: only arrivals matter
	ID     uuid.UUID `json:"id"`
	Circle uuid.UUID `json:"c"`
	Name   string    `json:"n"`
	Lat    float64   `json:"la"`
	Lng    float64   `json:"lo"`
	Radius float64   `json:"r"`
}

// geofencePlaces lists the places that matter to uid (circles where uid is sharing); cached in Redis.
func (s *Server) geofencePlaces(ctx context.Context, uid uuid.UUID) ([]gfPlace, error) {
	var out []gfPlace
	if s.cacheGet("gf:"+uid.String(), &out) {
		return out, nil
	}
	rows, err := s.DB.Query(ctx, `SELECT pl.id, pl.circle_id, pl.name, pl.lat, pl.lng, pl.radius, false
		FROM places pl JOIN circle_members cm ON cm.circle_id=pl.circle_id AND cm.user_id=$1 AND cm.sharing
		AND (cm.bubble_until IS NULL OR cm.bubble_until <= now())
		UNION ALL
		SELECT m.id, m.circle_id, m.name, m.lat, m.lng, 120::real, true
		FROM meetups m JOIN circle_members cm ON cm.circle_id=m.circle_id AND cm.user_id=$1 AND cm.sharing
		AND (cm.bubble_until IS NULL OR cm.bubble_until <= now())
		WHERE m.ended_at IS NULL AND m.expires_at > now()`, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out = []gfPlace{}
	for rows.Next() {
		var x gfPlace
		var rad float32
		if err := rows.Scan(&x.ID, &x.Circle, &x.Name, &x.Lat, &x.Lng, &rad, &x.Meet); err != nil {
			return nil, err
		}
		x.Radius = float64(rad)
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.cacheSet("gf:"+uid.String(), out, placesTTL)
	return out, nil
}

// evalGeofences emits arrive/leave events on inside/outside transitions. Per-place state lives in the Redis
// hash pin:<user> (AOF-persisted). Leaving uses a margin (radius + max(accuracy, 20% of radius)) so GPS jitter
// at the edge does not flap. The first observation of a place is recorded silently.
func (s *Server) evalGeofences(ctx context.Context, uid uuid.UUID, p pointDTO) error {
	if p.Accuracy > minFixAccuracy {
		return nil
	}
	places, err := s.geofencePlaces(ctx, uid)
	if err != nil || len(places) == 0 {
		return err
	}
	key := "pin:" + uid.String()
	rc, cancel := rctx()
	fields := make([]string, len(places))
	for i, pl := range places {
		fields[i] = pl.ID.String()
	}
	prev, err := s.Redis.HMGet(rc, key, fields...).Result()
	cancel()
	if err != nil {
		return nil // state store unavailable: skip alerts rather than guess
	}
	who := ""
	for i, x := range places {
		d := geo.Haversine(p.Lat, p.Lng, x.Lat, x.Lng)
		known := prev[i] != nil || x.Meet // a new meetup starts as "not there yet", so a first sighting inside counts as arriving
		wasInside := prev[i] != nil && prev[i] == "1"
		var now bool
		if wasInside {
			now = d <= x.Radius+math.Max(float64(p.Accuracy), x.Radius*0.2)
		} else {
			now = d <= x.Radius
		}
		if known && wasInside == now {
			continue
		}
		v := "0"
		if now {
			v = "1"
		}
		rc, cancel := rctx()
		s.Redis.HSet(rc, key, x.ID.String(), v)
		cancel()
		if !known {
			continue
		}
		if who == "" {
			who = s.displayName(ctx, uid)
		}
		if x.Meet {
			if now {
				s.meetupArrival(ctx, uid, x, who)
			}
			continue
		}
		kind, verb := "leave", "left"
		if now {
			kind, verb = "arrive", "arrived at"
		}
		s.announcePlace(ctx, x.Circle, uid, kind, map[string]any{"place_id": x.ID, "place": x.Name},
			&push.Notification{Title: who, Body: verb + " " + x.Name, Thread: "place:" + x.ID.String(),
				Data: map[string]string{"type": kind, "user_id": uid.String(), "circle_id": x.Circle.String()}})
	}
	return nil
}

// canSeeLocation: self, or a circle where both are members and the target is sharing.
func (s *Server) canSeeLocation(ctx context.Context, viewer, target uuid.UUID) (bool, error) {
	if viewer == target {
		return true, nil
	}
	var ok bool
	err := s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM circle_members v JOIN circle_members t ON t.circle_id=v.circle_id
		WHERE v.user_id=$1 AND t.user_id=$2 AND t.sharing)`, viewer, target).Scan(&ok)
	return ok, err
}

func parseRange(r *http.Request) (from, to time.Time, err error) {
	to = time.Now()
	from = to.Add(-24 * time.Hour)
	if v := r.URL.Query().Get("to"); v != "" {
		if to, err = time.Parse(time.RFC3339, v); err != nil {
			return from, to, bad("to must be RFC3339")
		}
	}
	if v := r.URL.Query().Get("from"); v != "" {
		if from, err = time.Parse(time.RFC3339, v); err != nil {
			return from, to, bad("from must be RFC3339")
		}
	} else {
		from = to.Add(-24 * time.Hour)
	}
	if !to.After(from) || to.Sub(from) > 31*24*time.Hour {
		return from, to, bad("range must be positive and at most 31 days")
	}
	return from, to, nil
}

func (s *Server) history(w http.ResponseWriter, r *http.Request) error {
	pts, err := s.loadHistory(r)
	if err != nil {
		return err
	}
	writeJSON(w, 200, pts)
	return nil
}

func (s *Server) loadHistory(r *http.Request) ([]pointDTO, error) {
	target, err := pathUUID(r, "id")
	if err != nil {
		return nil, err
	}
	ok, err := s.canSeeLocation(r.Context(), userID(r), target)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, notFound()
	}
	from, to, err := parseRange(r)
	if err != nil {
		return nil, err
	}
	return s.historyFor(r.Context(), userID(r), target, from, to, 20000)
}

// historyFor is the only reader of stored points. The user always sees their own full history. Anyone else sees a
// point only if, in some circle they share with the target, the point was shared with that circle when stored, and it
// was stored after BOTH of them had joined it (so neither a late joiner nor a re-joiner sees earlier points).
func (s *Server) historyFor(ctx context.Context, viewer, target uuid.UUID, from, to time.Time, limit int) ([]pointDTO, error) {
	rows, err := s.DB.Query(ctx, `SELECT l.ts,l.lat,l.lng,l.accuracy,l.speed,l.heading,l.battery,l.charging,l.activity,l.phone_use FROM locations l
		WHERE l.user_id=$1 AND l.ts>=$2 AND l.ts<$3
		  AND ($4::uuid = $1 OR EXISTS (
		        SELECT 1 FROM circle_members v JOIN circle_members t ON t.circle_id=v.circle_id
		        WHERE v.user_id=$4 AND t.user_id=$1 AND t.sharing AND t.circle_id = ANY(l.shared_with)
		          AND l.received_at >= GREATEST(v.joined_at, t.joined_at)))
		ORDER BY l.ts LIMIT $5`, target, from, to, viewer, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []pointDTO{}
	for rows.Next() {
		var p pointDTO
		if err := rows.Scan(&p.TS, &p.Lat, &p.Lng, &p.Accuracy, &p.Speed, &p.Heading, &p.Battery, &p.Charging, &p.Activity, &p.PhoneUse); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Server) trips(w http.ResponseWriter, r *http.Request) error {
	pts, err := s.loadHistory(r)
	if err != nil {
		return err
	}
	gp := make([]geo.Point, len(pts))
	for i, p := range pts {
		gp[i] = geo.Point{TS: p.TS, Lat: p.Lat, Lng: p.Lng, Speed: float64(p.Speed), Activity: p.Activity}
	}
	t := geo.DeriveTrips(gp)
	if t == nil {
		t = []geo.Trip{}
	}
	writeJSON(w, 200, t)
	return nil
}
