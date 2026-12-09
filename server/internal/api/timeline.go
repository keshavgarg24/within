package api

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
)

const maxTimelinePoints = 100000

type segmentDTO struct {
	geo.Segment
	Place *placeRef `json:"place,omitempty"`
}

type placeRef struct {
	ID   uuid.UUID `json:"id"`
	Name string    `json:"name"`
	Icon string    `json:"icon"`
}

type knownPlace struct {
	placeRef
	lat, lng, radius float64
}

// visiblePlaces are the places of every circle the viewer shares with the target (the viewer's own when equal).
func (s *Server) visiblePlaces(ctx context.Context, viewer, target uuid.UUID) ([]knownPlace, error) {
	rows, err := s.DB.Query(ctx, `SELECT p.id,p.name,p.icon,p.lat,p.lng,p.radius FROM places p
		JOIN circle_members v ON v.circle_id=p.circle_id AND v.user_id=$1
		JOIN circle_members t ON t.circle_id=p.circle_id AND t.user_id=$2
		ORDER BY p.radius`, viewer, target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []knownPlace
	for rows.Next() {
		var p knownPlace
		var r float32
		if err := rows.Scan(&p.ID, &p.Name, &p.Icon, &p.lat, &p.lng, &r); err != nil {
			return nil, err
		}
		p.radius = float64(r)
		out = append(out, p)
	}
	return out, rows.Err()
}

// placeAt returns the smallest place containing the position (places are ordered by radius).
func placeAt(places []knownPlace, lat, lng float64) *placeRef {
	for _, p := range places {
		if geo.Haversine(lat, lng, p.lat, p.lng) <= p.radius {
			ref := p.placeRef
			return &ref
		}
	}
	return nil
}

func samples(pts []pointDTO) []geo.Sample {
	out := make([]geo.Sample, len(pts))
	for i, p := range pts {
		out[i] = geo.Sample{TS: p.TS, Lat: p.Lat, Lng: p.Lng, Speed: float64(p.Speed), Accuracy: float64(p.Accuracy), PhoneUse: p.PhoneUse}
	}
	return out
}

func speedLimit(r *http.Request) float64 {
	if v, err := strconv.ParseFloat(r.URL.Query().Get("speed_limit_kmh"), 64); err == nil && v >= 30 && v <= 200 {
		return v / 3.6
	}
	return geo.DefaultSpeedLimit
}

func (s *Server) timeline(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	ok, err := s.canSeeLocation(r.Context(), me, target)
	if err != nil {
		return err
	}
	if !ok {
		return notFound()
	}
	from, to, err := parseRange(r)
	if err != nil {
		return err
	}
	if !s.allow("timeline:"+me.String(), 120, time.Minute) {
		return tooMany()
	}
	pts, err := s.historyFor(r.Context(), me, target, from, to, maxTimelinePoints)
	if err != nil {
		return err
	}
	places, err := s.visiblePlaces(r.Context(), me, target)
	if err != nil {
		return err
	}
	now := time.Now()
	if to.Before(now) {
		now = to
	}
	out := []segmentDTO{}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	segs, err := geo.Timeline(ctx, samples(pts), now, speedLimit(r))
	if err != nil {
		return &httpErr{503, "timeline is too large right now, try a shorter range"}
	}
	for _, seg := range segs {
		d := segmentDTO{Segment: seg}
		if seg.Type == "stay" {
			d.Place = placeAt(places, seg.Lat, seg.Lng)
		}
		out = append(out, d)
	}
	writeJSON(w, 200, out)
	return nil
}

type driveStats struct {
	Drives     int     `json:"drives"`
	DistanceM  float64 `json:"distance_m"`
	MaxSpeed   float64 `json:"max_speed"`
	Speeding   int     `json:"speeding"`
	PhoneUse   int     `json:"phone_use"`
	RapidAccel int     `json:"rapid_accel"`
	HardBrake  int     `json:"hard_brake"`
}

func statsFor(segs []geo.Segment, from, to time.Time) driveStats {
	var d driveStats
	for _, s := range segs {
		if s.Type != "drive" || s.Start.Before(from) || !s.Start.Before(to) {
			continue
		}
		d.Drives++
		d.DistanceM += s.DistanceM
		d.MaxSpeed = max(d.MaxSpeed, s.MaxSpeed)
		for _, e := range s.Events {
			switch e.Kind {
			case "speeding":
				d.Speeding++
			case "phone_use":
				d.PhoneUse++
			case "rapid_accel":
				d.RapidAccel++
			case "hard_brake":
				d.HardBrake++
			}
		}
	}
	return d
}

type memberDriving struct {
	UserID   uuid.UUID  `json:"user_id"`
	Week     driveStats `json:"week"`
	Previous driveStats `json:"previous"`
}

// driving is the weekly report for a circle. Each member's points pass the same visibility rule as history.
func (s *Server) driving(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	role, err := s.memberRole(r.Context(), cid, me)
	if err != nil {
		return err
	}
	var visibleTo string
	s.DB.QueryRow(r.Context(), `SELECT reports_visible_to FROM circles WHERE id=$1`, cid).Scan(&visibleTo)
	onlyMe := visibleTo == "admins" && role != "admin"
	if !s.allow("driving:"+me.String(), 60, time.Minute) {
		return tooMany()
	}
	start, err := time.Parse(time.RFC3339, r.URL.Query().Get("start"))
	if err != nil {
		return bad("start must be RFC3339")
	}
	end := start.AddDate(0, 0, 7)
	prev := start.AddDate(0, 0, -7)
	rows, err := s.DB.Query(r.Context(), `SELECT user_id FROM circle_members WHERE circle_id=$1 AND (sharing OR user_id=$2) AND (NOT $3 OR user_id=$2) ORDER BY joined_at`, cid, me, onlyMe)
	if err != nil {
		return err
	}
	var members []uuid.UUID
	for rows.Next() {
		var u uuid.UUID
		if err := rows.Scan(&u); err != nil {
			rows.Close()
			return err
		}
		members = append(members, u)
	}
	rows.Close()
	limit := speedLimit(r)
	out := []memberDriving{}
	for _, u := range members {
		pts, err := s.historyFor(r.Context(), me, u, prev, end, maxTimelinePoints*2)
		if err != nil {
			return err
		}
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		segs, err := geo.Timeline(ctx, samples(pts), time.Now(), limit)
		cancel()
		if err != nil {
			return &httpErr{503, "report is too large right now, try again later"}
		}
		out = append(out, memberDriving{UserID: u, Week: statsFor(segs, start, end), Previous: statsFor(segs, prev, start)})
	}
	writeJSON(w, 200, out)
	return nil
}
