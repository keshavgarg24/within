package api_test

import (
	"strings"
	"testing"
	"time"
)

func TestSwitchingOffOneKindOfAlertForOnePerson(t *testing.T) {
	e := newEnv(t)
	a, b, watcher := e.register("asha"), e.register("bina"), e.register("chitra")
	_, code := a.circle("Family")
	b.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	watcher.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	watcher.mustCall("PUT", "/v1/people/"+a.id.String()+"/alerts", map[string]any{"muted": []string{"driving"}}, 204, nil)
	watcher.mustCall("PUT", "/v1/people/"+a.id.String()+"/alerts", map[string]any{"muted": []string{"safety"}}, 400, nil) // an SOS can never be silenced
	var got struct{ Muted []string }
	watcher.mustCall("GET", "/v1/people/"+a.id.String()+"/alerts", nil, 200, &got)
	if len(got.Muted) != 1 || got.Muted[0] != "driving" {
		t.Fatalf("saved: %+v", got)
	}
	base := time.Now().Add(-5 * time.Minute)
	var pts []any
	for i := 0; i < 15; i++ {
		p := point(28.6+float64(i)*150/111320.0, 77.2, base.Add(time.Duration(i*10)*time.Second))
		p["speed"], p["accuracy"] = 15, 10
		pts = append(pts, p)
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": pts}, 200, nil)
	e.srv.Wait()
	// Bina hears about Asha's trip, Chitra (who switched driving alerts off for Asha) does not
	e.push.mu.Lock()
	defer e.push.mu.Unlock()
	trips := 0
	for _, n := range e.push.sent {
		if strings.Contains(n.Body, "car trip") {
			trips++
		}
	}
	if trips != 1 {
		t.Fatalf("%d trip alerts, want 1", trips)
	}
}
