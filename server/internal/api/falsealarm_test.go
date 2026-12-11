package api_test

import (
	"testing"
	"time"
)

func fix(lat float64, at time.Time, speed, accuracy float64) map[string]any {
	p := point(lat, 77.2, at)
	p["speed"], p["accuracy"] = speed, accuracy
	return p
}

// The report: "somebody is driving at 66 km/h" about a person sitting still.
func TestAJumpingIndoorFixIsNotADrive(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	base := time.Now().Add(-5 * time.Minute)
	var pts []any
	for i := 0; i < 20; i++ {
		// a still phone indoors: poor fixes hopping 200 m back and forth, some claiming speed
		lat := 28.6 + float64(i%2)*200/111320.0
		pts = append(pts, fix(lat, base.Add(time.Duration(i*10)*time.Second), float64(i%2)*18.3, 180))
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": pts}, 200, nil)
	// and good fixes that claim speed while not actually going anywhere
	pts = nil
	for i := 0; i < 10; i++ {
		pts = append(pts, fix(28.6, base.Add(time.Duration(200+i*10)*time.Second), 18.3, 10))
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": pts}, 200, nil)
	e.srv.Wait()
	if e.push.has("car trip") || e.push.has("km/h") {
		t.Fatal("a phone that never moved raised a driving alert")
	}
}

func TestPeopleInTheSameCarAreNotAlerted(t *testing.T) {
	e := newEnv(t)
	a, b, away := e.register("asha"), e.register("bina"), e.register("chitra")
	_, code := a.circle("Family")
	b.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	away.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	base := time.Now().Add(-5 * time.Minute)
	var mine, theirs []any
	for i := 0; i < 15; i++ {
		lat := 28.6 + float64(i)*150/111320.0
		at := base.Add(time.Duration(i*10) * time.Second)
		mine = append(mine, fix(lat, at, 15, 10))
		theirs = append(theirs, fix(lat, at.Add(2*time.Second), 15, 10))
	}
	b.mustCall("POST", "/v1/location", map[string]any{"points": theirs}, 200, nil)
	e.srv.Wait()
	e.push.mu.Lock()
	e.push.sent = nil
	e.push.mu.Unlock()
	a.mustCall("POST", "/v1/location", map[string]any{"points": mine}, 200, nil)
	e.srv.Wait()
	// only the one who is somewhere else hears about it
	if got := e.push.count(); got != 1 {
		t.Fatalf("%d alerts, want 1 (not for the person in the car)", got)
	}
}
