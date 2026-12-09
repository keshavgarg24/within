package places

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSearchParsesPhotonAndSendsBias(t *testing.T) {
	var q string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q = r.URL.RawQuery
		w.Write([]byte(`{"features":[{"geometry":{"coordinates":[77.07,28.59]},"properties":{"name":"Karim's","street":"Sector 6","city":"New Delhi","osm_value":"restaurant"}},{"geometry":{"coordinates":[1]},"properties":{"name":"bad"}}]}`))
	}))
	defer srv.Close()
	c := NewClient(srv.Client())
	c.PhotonURL = srv.URL
	ps, err := c.Search(context.Background(), "karim", 28.59, 77.04, true, 5)
	if err != nil || len(ps) != 1 || ps[0].Name != "Karim's" || ps[0].Lat != 28.59 || ps[0].Subtitle != "Sector 6, New Delhi" {
		t.Fatalf("%+v %v", ps, err)
	}
	if !strings.Contains(q, "lat=28.59000") || !strings.Contains(q, "lon=77.04000") {
		t.Fatalf("no location bias: %s", q)
	}
}

func TestRouteFallsBackToEstimate(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(502) }))
	defer srv.Close()
	c := NewClient(srv.Client())
	c.OSRMURL = srv.URL
	at := time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC) // Wednesday evening rush hour
	r := c.Route(context.Background(), 28.6, 77.2, 28.7, 77.2, at)
	if r.Source != "estimate" || r.DistanceM < 14000 || r.DurationS < r.DistanceM/7.8 {
		t.Fatalf("%+v", r)
	}
}

func TestRouteUsesOSRMAndTraffic(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"routes":[{"distance":5000,"duration":600}]}`))
	}))
	defer srv.Close()
	c := NewClient(srv.Client())
	c.OSRMURL = srv.URL
	night := c.Route(context.Background(), 1, 1, 2, 2, time.Date(2026, 12, 9, 2, 0, 0, 0, time.UTC))
	rush := c.Route(context.Background(), 1, 1, 2, 2, time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC))
	if night.Source != "osrm" || night.DurationS != 600 || rush.DurationS <= night.DurationS {
		t.Fatalf("%+v %+v", night, rush)
	}
}
