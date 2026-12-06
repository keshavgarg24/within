package geo

import "time"

// Point is one location sample used for trip derivation.
type Point struct {
	TS       time.Time `json:"ts"`
	Lat      float64   `json:"lat"`
	Lng      float64   `json:"lng"`
	Speed    float64   `json:"speed"` // m/s
	Activity string    `json:"activity"`
}

// Trip is a contiguous drive/ride/walk segment.
type Trip struct {
	Start      time.Time `json:"start"`
	End        time.Time `json:"end"`
	DistanceM  float64   `json:"distance_m"`
	MaxSpeed   float64   `json:"max_speed"`
	AvgSpeed   float64   `json:"avg_speed"`
	HardBrakes int       `json:"hard_brakes"`
	Points     int       `json:"points"`
	StartLat   float64   `json:"start_lat"`
	StartLng   float64   `json:"start_lng"`
	EndLat     float64   `json:"end_lat"`
	EndLng     float64   `json:"end_lng"`
}

const (
	moveSpeed      = 1.5              // m/s: faster than this counts as moving
	tripGap        = 10 * time.Minute // a pause longer than this ends a trip
	hardBrakeDecel = 3.5              // m/s^2
	minTripDist    = 150.0            // metres; shorter segments are noise
)

// DeriveTrips splits time-ordered points into trips. Points must be sorted by TS ascending.
func DeriveTrips(pts []Point) []Trip {
	var trips []Trip
	var cur []Point
	flush := func() {
		if len(cur) >= 2 {
			if t := buildTrip(cur); t.DistanceM >= minTripDist {
				trips = append(trips, t)
			}
		}
		cur = nil
	}
	var lastMoving time.Time
	for _, p := range pts {
		moving := p.Speed >= moveSpeed
		if len(cur) > 0 && p.TS.Sub(cur[len(cur)-1].TS) > tripGap {
			flush()
		}
		if moving {
			lastMoving = p.TS
			cur = append(cur, p)
			continue
		}
		if len(cur) > 0 {
			if p.TS.Sub(lastMoving) > tripGap {
				flush()
			} else {
				cur = append(cur, p)
			}
		}
	}
	flush()
	return trips
}

func buildTrip(p []Point) Trip {
	t := Trip{Start: p[0].TS, End: p[len(p)-1].TS, Points: len(p),
		StartLat: p[0].Lat, StartLng: p[0].Lng, EndLat: p[len(p)-1].Lat, EndLng: p[len(p)-1].Lng}
	for i, pt := range p {
		if pt.Speed > t.MaxSpeed {
			t.MaxSpeed = pt.Speed
		}
		if i == 0 {
			continue
		}
		prev := p[i-1]
		t.DistanceM += Haversine(prev.Lat, prev.Lng, pt.Lat, pt.Lng)
		dt := pt.TS.Sub(prev.TS).Seconds()
		if dt > 0 && dt <= 5 && (prev.Speed-pt.Speed)/dt >= hardBrakeDecel {
			t.HardBrakes++
		}
	}
	if d := t.End.Sub(t.Start).Seconds(); d > 0 {
		t.AvgSpeed = t.DistanceM / d
	}
	return t
}
