// Package places searches addresses and estimates travel time using free OpenStreetMap-based services
// (Photon for search, OSRM for routing). Apple devices use MapKit on the phone instead; this serves Android,
// meetups and Live Activity ETAs, where the server needs an answer itself.
package places

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Place is one search result.
type Place struct {
	Name     string  `json:"name"`
	Subtitle string  `json:"subtitle"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
	Kind     string  `json:"kind"` // osm tag value: cafe, school, residential ...
}

// Route is a driving estimate.
type Route struct {
	DistanceM float64 `json:"distance_m"`
	DurationS float64 `json:"duration_s"`
	Source    string  `json:"source"` // "osrm" or "estimate"
}

// Client talks to the public services with short timeouts.
type Client struct {
	HTTP      *http.Client
	PhotonURL string
	OSRMURL   string
	UserAgent string
}

func NewClient(h *http.Client) *Client {
	if h == nil {
		h = &http.Client{Timeout: 4 * time.Second}
	}
	return &Client{HTTP: h, PhotonURL: "https://photon.komoot.io", OSRMURL: "https://router.project-osrm.org", UserAgent: "Within/2 (private family app)"}
}

func (c *Client) get(ctx context.Context, u string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", c.UserAgent)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("places: %s answered %d", req.URL.Host, resp.StatusCode)
	}
	return json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 1<<20)).Decode(out)
}

type photonResp struct {
	Features []struct {
		Geometry struct {
			Coordinates []float64 `json:"coordinates"`
		} `json:"geometry"`
		Properties struct {
			Name, Street, Housenumber, District, City, State, Country, Postcode string
			OSMValue                                                            string `json:"osm_value"`
		} `json:"properties"`
	} `json:"features"`
}

func (p photonResp) places() []Place {
	var out []Place
	for _, f := range p.Features {
		if len(f.Geometry.Coordinates) < 2 {
			continue
		}
		pr := f.Properties
		street := strings.TrimSpace(pr.Housenumber + " " + pr.Street)
		name := pr.Name
		if name == "" {
			name = street
		}
		if name == "" {
			continue
		}
		var parts []string
		for _, s := range []string{street, pr.District, pr.City, pr.State} {
			if s != "" && s != name {
				parts = append(parts, s)
			}
		}
		out = append(out, Place{Name: name, Subtitle: strings.Join(parts, ", "), Lat: f.Geometry.Coordinates[1], Lng: f.Geometry.Coordinates[0], Kind: pr.OSMValue})
	}
	return out
}

// Search finds places matching q, biased towards (lat, lng) when bias is true.
func (c *Client) Search(ctx context.Context, q string, lat, lng float64, bias bool, limit int) ([]Place, error) {
	v := url.Values{"q": {q}, "limit": {fmt.Sprint(limit)}, "lang": {"en"}}
	if bias {
		v.Set("lat", fmt.Sprintf("%.5f", lat))
		v.Set("lon", fmt.Sprintf("%.5f", lng))
	}
	var r photonResp
	if err := c.get(ctx, c.PhotonURL+"/api/?"+v.Encode(), &r); err != nil {
		return nil, err
	}
	return r.places(), nil
}

// Reverse names the place at a coordinate.
func (c *Client) Reverse(ctx context.Context, lat, lng float64) (Place, error) {
	var r photonResp
	u := fmt.Sprintf("%s/reverse?lat=%.6f&lon=%.6f&lang=en", c.PhotonURL, lat, lng)
	if err := c.get(ctx, u, &r); err != nil {
		return Place{}, err
	}
	if ps := r.places(); len(ps) > 0 {
		return ps[0], nil
	}
	return Place{}, fmt.Errorf("places: nothing there")
}

// Route estimates a drive. Free OSRM has no live traffic, so the duration is scaled by a typical-traffic factor
// for the local time; when OSRM is unreachable a straight-line estimate is returned instead of an error.
func (c *Client) Route(ctx context.Context, fromLat, fromLng, toLat, toLng float64, at time.Time) Route {
	var r struct {
		Routes []struct{ Distance, Duration float64 } `json:"routes"`
	}
	u := fmt.Sprintf("%s/route/v1/driving/%.6f,%.6f;%.6f,%.6f?overview=false", c.OSRMURL, fromLng, fromLat, toLng, toLat)
	if err := c.get(ctx, u, &r); err == nil && len(r.Routes) > 0 {
		return Route{DistanceM: r.Routes[0].Distance, DurationS: r.Routes[0].Duration * TrafficFactor(at), Source: "osrm"}
	}
	return Estimate(Haversine(fromLat, fromLng, toLat, toLng), at)
}

// TrafficFactor is how much slower than free-flowing a drive typically is at a local time.
func TrafficFactor(t time.Time) float64 {
	h := t.Hour()
	weekend := t.Weekday() == time.Saturday || t.Weekday() == time.Sunday
	switch {
	case !weekend && h >= 8 && h < 11:
		return 1.35
	case !weekend && h >= 17 && h < 21:
		return 1.45
	case h >= 11 && h < 17:
		return 1.15
	}
	return 1.0
}

// Estimate is the offline fallback: road distance is about 1.35x the straight line, at 28 km/h door to door.
func Estimate(straightM float64, at time.Time) Route {
	road := straightM * 1.35
	return Route{DistanceM: road, DurationS: road / 7.8 * TrafficFactor(at), Source: "estimate"}
}

// Haversine is the great-circle distance in metres.
func Haversine(lat1, lng1, lat2, lng2 float64) float64 {
	const r = math.Pi / 180
	a := math.Sin((lat2-lat1)*r/2)*math.Sin((lat2-lat1)*r/2) +
		math.Cos(lat1*r)*math.Cos(lat2*r)*math.Sin((lng2-lng1)*r/2)*math.Sin((lng2-lng1)*r/2)
	return 12742017.6 * math.Asin(math.Min(1, math.Sqrt(a)))
}
