package geo

import (
	"context"
	"testing"
	"time"
)

// at returns a sample m metres north of the origin, t seconds after t0.
func at(t0 time.Time, secs int, m, speed float64) Sample {
	return Sample{TS: t0.Add(time.Duration(secs) * time.Second), Lat: 28.6 + m/111320, Lng: 77.2, Speed: speed, Accuracy: 10}
}

func TestTimelineStayDriveStay(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 8, 0, 0, 0, time.UTC)
	pts := []Sample{at(t0, 0, 0, 0), at(t0, 900, 10, 0)}
	// drive 3 km at 15 m/s, one fix every 5 s
	for i := 1; i <= 40; i++ {
		pts = append(pts, at(t0, 900+i*5, float64(i)*75, 15))
	}
	pts = append(pts, at(t0, 1900, 3000, 0))
	got, _ := Timeline(context.Background(), pts, t0.Add(2*time.Hour), DefaultSpeedLimit)
	if len(got) != 3 || got[0].Type != "stay" || got[1].Type != "drive" || got[2].Type != "stay" || !got[2].Ongoing {
		t.Fatalf("segments = %+v", got)
	}
	if d := got[1].DistanceM; d < 2700 || d > 3100 {
		t.Fatalf("distance %f", d)
	}
	if len(got[1].Path) < 2 {
		t.Fatal("no path")
	}
}

func TestTimelineEvents(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 8, 0, 0, 0, time.UTC)
	speeds := []float64{10, 25, 25, 10, 24, 24}
	pts := []Sample{}
	for i, v := range speeds {
		p := at(t0, i*3, float64(i)*100, v)
		p.PhoneUse = i == 1 || i == 2
		pts = append(pts, p)
	}
	got, _ := Timeline(context.Background(), pts, t0.Add(time.Minute), DefaultSpeedLimit)
	if len(got) != 1 {
		t.Fatalf("segments = %+v", got)
	}
	n := map[string]int{}
	for _, e := range got[0].Events {
		n[e.Kind]++
	}
	if n["speeding"] != 2 || n["hard_brake"] != 1 || n["rapid_accel"] != 2 || n["phone_use"] != 1 {
		t.Fatalf("events = %v", n)
	}
}

func TestTimelineIgnoresBadFixes(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 8, 0, 0, 0, time.UTC)
	bad := at(t0, 600, 5000, 30)
	bad.Accuracy = 900
	got, _ := Timeline(context.Background(), []Sample{at(t0, 0, 0, 0), bad, at(t0, 1200, 5, 0)}, t0.Add(30*time.Minute), DefaultSpeedLimit)
	if len(got) != 1 || got[0].Type != "stay" {
		t.Fatalf("segments = %+v", got)
	}
}

// Dense, slowly drifting input must not make stay detection quadratic.
func TestTimelineDenseInputIsBounded(t *testing.T) {
	t0 := time.Date(2026, 12, 7, 8, 0, 0, 0, time.UTC)
	pts := make([]Sample, 0, 100000)
	for i := 0; i < 100000; i++ {
		pts = append(pts, Sample{TS: t0.Add(time.Duration(i) * 5 * time.Millisecond), Lat: 28.6 + float64(i)*1e-8, Lng: 77.2, Accuracy: 5})
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	start := time.Now()
	if _, err := Timeline(ctx, pts, t0.Add(time.Hour), DefaultSpeedLimit); err != nil {
		t.Fatalf("timed out after %v: %v", time.Since(start), err)
	}
}
