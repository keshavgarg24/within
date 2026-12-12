package geo

import (
	"context"
	"math"
	"time"
)

// Sample is one fix used to build a day timeline.
type Sample struct {
	TS       time.Time
	Lat, Lng float64
	Speed    float64 // m/s
	Accuracy float64 // metres
	PhoneUse bool
}

// Event is a driving behaviour at one moment of a drive.
type Event struct {
	Kind  string    `json:"kind"` // speeding | hard_brake | rapid_accel | phone_use
	TS    time.Time `json:"ts"`
	Lat   float64   `json:"lat"`
	Lng   float64   `json:"lng"`
	Value float64   `json:"value"`
}

// Segment is a stay, a drive or a walk.
type Segment struct {
	Type      string       `json:"type"` // stay | drive | walk
	Start     time.Time    `json:"start"`
	End       time.Time    `json:"end"`
	Ongoing   bool         `json:"ongoing,omitempty"`
	Lat       float64      `json:"lat"`
	Lng       float64      `json:"lng"`
	EndLat    float64      `json:"end_lat"`
	EndLng    float64      `json:"end_lng"`
	DistanceM float64      `json:"distance_m"`
	MaxSpeed  float64      `json:"max_speed"`
	Events    []Event      `json:"events,omitempty"`
	Path      [][2]float64 `json:"path,omitempty"` // [lat,lng]
}

const (
	stayRadius     = 150.0
	stayEdge       = 40.0
	stayMin        = 10 * time.Minute
	maxFixAccuracy = 100.0
	minMoveDist    = 250.0
	maxMoveGap     = 30 * time.Minute // a silence longer than this splits two movements
	driveMaxSpeed  = 7.0
	driveAvgSpeed  = 5.5 // m/s over the whole movement (about 20 km/h): a brisk walk or a bicycle is well below it
	driveFast      = 7.0 // a sample at this speed (25 km/h) counts as "fast"
	driveFastCount = 5   // one noisy fast sample never makes a drive: it takes several
	driveMinDist   = 400.0
	walkMinDist    = 2000.0 // walks are only worth showing when they are long
	walkMinTime    = 20 * time.Minute
	brakeDecel     = 3.5
	accelRate      = 3.0
	maxPath        = 250
)

// DefaultSpeedLimit is the speeding threshold in m/s (80 km/h): free data has no per-road limits.
const DefaultSpeedLimit = 80.0 / 3.6

const (
	maxScan   = 1500  // a stay candidate never looks further ahead than this many fixes
	maxPoints = 40000 // denser input is thinned: nobody needs more to draw a day
)

// thin keeps at most maxPoints samples, always keeping the first, the last and fast-moving ones.
func thin(in []Sample) []Sample {
	if len(in) <= maxPoints {
		return in
	}
	stride := len(in)/maxPoints + 1
	out := make([]Sample, 0, maxPoints+len(in)/stride)
	for i, p := range in {
		if i%stride == 0 || i == len(in)-1 || p.Speed >= driveMaxSpeed {
			out = append(out, p)
		}
	}
	return out
}

// Timeline splits time-ordered samples into stays and movements. It gives up with ctx.Err() when ctx ends.
func Timeline(ctx context.Context, in []Sample, now time.Time, speedLimit float64) ([]Segment, error) {
	pts := make([]Sample, 0, len(in))
	for _, p := range thin(in) {
		if p.Accuracy <= maxFixAccuracy {
			pts = append(pts, p)
		}
	}
	out := []Segment{}
	moveFrom := 0
	flushMove := func(to int) { // movement covers pts[moveFrom..to]
		start := moveFrom
		for i := moveFrom + 1; i <= to; i++ {
			if pts[i].TS.Sub(pts[i-1].TS) > maxMoveGap {
				if s, ok := movement(pts[start:i], speedLimit); ok {
					out = append(out, s)
				}
				start = i
			}
		}
		if s, ok := movement(pts[start:to+1], speedLimit); ok {
			out = append(out, s)
		}
	}
	n := len(pts)
	for i := 0; i < n; {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		j := i + 1
		// Over 150 m a flat-earth distance is exact enough, and far cheaper than trigonometry per fix.
		kLat := 111320.0
		kLng := kLat * math.Cos(pts[i].Lat*math.Pi/180)
		for j < n && j-i < maxScan {
			dx, dy := (pts[j].Lng-pts[i].Lng)*kLng, (pts[j].Lat-pts[i].Lat)*kLat
			if dx*dx+dy*dy > stayRadius*stayRadius {
				break
			}
			j++
		}
		end := pts[j-1].TS
		ongoing := j == n
		if ongoing && now.After(end) {
			end = now
		}
		if end.Sub(pts[i].TS) < stayMin {
			i++
			continue
		}
		// The wide radius tolerates GPS drift but also swallows the approach and departure: anchor on the longest
		// dwell and trim both ends to it, so drives keep their full length.
		a := i
		var dwell time.Duration
		for k := i; k < j; k++ {
			next := end
			if k+1 < j {
				next = pts[k+1].TS
			}
			if d := next.Sub(pts[k].TS); d > dwell {
				a, dwell = k, d
			}
		}
		far := func(k int) bool { return Haversine(pts[a].Lat, pts[a].Lng, pts[k].Lat, pts[k].Lng) > stayEdge }
		for i < a && far(i) {
			i++
		}
		if !ongoing {
			for j-1 > a && far(j-1) {
				j--
			}
			end = pts[j-1].TS
		}
		if i > moveFrom {
			flushMove(i)
		}
		out = append(out, Segment{Type: "stay", Start: pts[i].TS, End: end, Ongoing: ongoing,
			Lat: pts[i].Lat, Lng: pts[i].Lng, EndLat: pts[i].Lat, EndLng: pts[i].Lng})
		moveFrom = j - 1
		i = j
	}
	if n > 0 && moveFrom < n-1 && (len(out) == 0 || !out[len(out)-1].Ongoing) {
		flushMove(n - 1)
	}
	return out, ctx.Err()
}

func movement(p []Sample, limit float64) (Segment, bool) {
	if len(p) < 2 {
		return Segment{}, false
	}
	first, last := p[0], p[len(p)-1]
	s := Segment{Type: "walk", Start: first.TS, End: last.TS, Lat: first.Lat, Lng: first.Lng, EndLat: last.Lat, EndLng: last.Lng}
	for i := 1; i < len(p); i++ {
		s.DistanceM += Haversine(p[i-1].Lat, p[i-1].Lng, p[i].Lat, p[i].Lng)
	}
	for _, x := range p {
		s.MaxSpeed = max(s.MaxSpeed, x.Speed)
	}
	if s.DistanceM < minMoveDist {
		return s, false
	}
	secs := s.End.Sub(s.Start).Seconds()
	fast := 0
	for _, x := range p {
		if x.Speed >= driveFast {
			fast++
		}
	}
	isDrive := s.DistanceM >= driveMinDist && (fast >= driveFastCount || (secs > 0 && s.DistanceM/secs >= driveAvgSpeed))
	if !isDrive && (s.DistanceM < walkMinDist || s.End.Sub(s.Start) < walkMinTime) {
		return s, false // a short walk, run or ride is not a trip
	}
	if isDrive {
		s.Type = "drive"
		s.Events = driveEvents(p, limit)
	}
	s.Path = simplify(p)
	return s, true
}

func driveEvents(p []Sample, limit float64) []Event {
	var ev []Event
	add := func(kind string, x Sample, v float64) {
		ev = append(ev, Event{Kind: kind, TS: x.TS, Lat: x.Lat, Lng: x.Lng, Value: v})
	}
	speeding, onPhone := false, false
	for i, x := range p {
		if x.Speed > limit && !speeding {
			add("speeding", x, x.Speed)
		}
		speeding = x.Speed > limit
		using := x.PhoneUse && x.Speed > driveAvgSpeed
		if using && !onPhone {
			add("phone_use", x, x.Speed)
		}
		onPhone = using
		if i == 0 {
			continue
		}
		dt := x.TS.Sub(p[i-1].TS).Seconds()
		if dt <= 0 || dt > 6 {
			continue
		}
		switch a := (x.Speed - p[i-1].Speed) / dt; {
		case a <= -brakeDecel:
			add("hard_brake", x, -a)
		case a >= accelRate:
			add("rapid_accel", x, a)
		}
	}
	return ev
}

func simplify(p []Sample) [][2]float64 {
	kept := [][2]float64{{p[0].Lat, p[0].Lng}}
	for _, x := range p[1 : len(p)-1] {
		l := kept[len(kept)-1]
		if Haversine(l[0], l[1], x.Lat, x.Lng) >= 20 {
			kept = append(kept, [2]float64{x.Lat, x.Lng})
		}
	}
	end := [2]float64{p[len(p)-1].Lat, p[len(p)-1].Lng}
	if len(kept) >= maxPath {
		stride := len(kept)/maxPath + 1
		thin := kept[:0]
		for i := 0; i < len(kept); i += stride {
			thin = append(thin, kept[i])
		}
		kept = thin
	}
	return append(kept, end)
}
