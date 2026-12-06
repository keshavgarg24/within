package geo

import (
	"math"
	"testing"
	"time"
)

func TestHaversineKnownDistance(t *testing.T) {
	// Delhi -> Mumbai is roughly 1148 km.
	d := Haversine(28.6139, 77.2090, 19.0760, 72.8777) / 1000
	if math.Abs(d-1148) > 10 {
		t.Fatalf("got %.1f km", d)
	}
}

func TestValidCoord(t *testing.T) {
	if ValidCoord(91, 0) || ValidCoord(0, 181) || ValidCoord(math.NaN(), 0) || !ValidCoord(12.9, 77.6) {
		t.Fatal("ValidCoord wrong")
	}
}

func TestDeriveTripsAndHardBrake(t *testing.T) {
	base := time.Date(2026, 1, 1, 9, 0, 0, 0, time.UTC)
	var pts []Point
	// 120 s driving north at ~15 m/s, one point per 2 s, with a hard stop at the end.
	lat := 12.9
	for i := 0; i < 60; i++ {
		sp := 15.0
		if i == 59 {
			sp = 5 // 10 m/s drop over 2 s = 5 m/s^2 -> hard brake
		}
		pts = append(pts, Point{TS: base.Add(time.Duration(i*2) * time.Second), Lat: lat, Lng: 77.6, Speed: sp})
		lat += 15.0 * 2 / 111320
	}
	trips := DeriveTrips(pts)
	if len(trips) != 1 {
		t.Fatalf("want 1 trip, got %d", len(trips))
	}
	if trips[0].HardBrakes != 1 || trips[0].DistanceM < 1500 || trips[0].MaxSpeed != 15 {
		t.Fatalf("bad trip %+v", trips[0])
	}
}

func TestStationaryNoiseIsNotATrip(t *testing.T) {
	base := time.Now()
	var pts []Point
	for i := 0; i < 20; i++ {
		pts = append(pts, Point{TS: base.Add(time.Duration(i) * time.Minute), Lat: 12.9, Lng: 77.6, Speed: 0.1})
	}
	if n := len(DeriveTrips(pts)); n != 0 {
		t.Fatalf("got %d trips", n)
	}
}

func TestGapSplitsTrips(t *testing.T) {
	base := time.Now().Add(-3 * time.Hour)
	mk := func(start time.Time, lat float64) []Point {
		var p []Point
		for i := 0; i < 30; i++ {
			p = append(p, Point{TS: start.Add(time.Duration(i*5) * time.Second), Lat: lat + float64(i)*0.0005, Lng: 77.6, Speed: 12})
		}
		return p
	}
	pts := append(mk(base, 12.9), mk(base.Add(time.Hour), 13.1)...)
	if n := len(DeriveTrips(pts)); n != 2 {
		t.Fatalf("want 2 trips, got %d", n)
	}
}
