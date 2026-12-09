package api

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
	"within/server/internal/places"
)

type searchHit struct {
	places.Place
	Source string `json:"source"` // saved | osm
}

func parseCoord(v string) (lat, lng float64, ok bool) {
	parts := strings.Split(v, ",")
	if len(parts) != 2 {
		return 0, 0, false
	}
	var err1, err2 error
	lat, err1 = strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
	lng, err2 = strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
	return lat, lng, err1 == nil && err2 == nil && geo.ValidCoord(lat, lng)
}

// searchPlaces suggests places as you type: your circles' saved places first, then OpenStreetMap results ranked
// around the position you send. Apple devices normally use MapKit on the phone; this serves Android and the web.
func (s *Server) searchPlaces(w http.ResponseWriter, r *http.Request) error {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if n := len([]rune(q)); n < 2 || n > 80 {
		return bad("q must be 2-80 characters")
	}
	me := userID(r)
	if !s.allow("psearch:"+me.String(), 90, time.Minute) {
		return tooMany()
	}
	lat, lng, bias := 0.0, 0.0, false
	if v := r.URL.Query().Get("near"); v != "" {
		lat, lng, bias = parseCoord(v)
	}
	out := []searchHit{}
	if rows, err := s.DB.Query(r.Context(), `SELECT DISTINCT ON (p.id) p.name, c.name, p.lat, p.lng, p.icon FROM places p
		JOIN circle_members cm ON cm.circle_id=p.circle_id AND cm.user_id=$1 JOIN circles c ON c.id=p.circle_id
		WHERE p.name ILIKE '%' || $2 || '%' LIMIT 4`, me, strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q)); err == nil {
		for rows.Next() {
			var h searchHit
			if rows.Scan(&h.Name, &h.Subtitle, &h.Lat, &h.Lng, &h.Kind) == nil {
				h.Source = "saved"
				out = append(out, h)
			}
		}
		rows.Close()
	}
	if r.URL.Query().Get("only") == "saved" { // phones with their own place search ask for the circles' saved places only
		writeJSON(w, 200, out)
		return nil
	}
	key := fmt.Sprintf("psearch:%s:%.1f,%.1f:%v", strings.ToLower(q), lat, lng, bias)
	var found []places.Place
	if !s.cacheGet(key, &found) {
		c, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		defer cancel()
		found, _ = s.Places.Search(c, q, lat, lng, bias, 8)
		if found != nil {
			s.cacheSet(key, found, 24*time.Hour)
		}
	}
	for _, p := range found {
		out = append(out, searchHit{Place: p, Source: "osm"})
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) reversePlace(w http.ResponseWriter, r *http.Request) error {
	lat, lng, ok := parseCoord(r.URL.Query().Get("at"))
	if !ok {
		return bad("at must be lat,lng")
	}
	if !s.allow("reverse:"+userID(r).String(), 120, time.Minute) {
		return tooMany()
	}
	writeJSON(w, 200, s.reverse(r.Context(), lat, lng))
	return nil
}

// reverse names a coordinate, cached for a week per ~11 m square.
func (s *Server) reverse(ctx context.Context, lat, lng float64) places.Place {
	key := fmt.Sprintf("rev:%.4f,%.4f", lat, lng)
	var p places.Place
	if s.cacheGet(key, &p) {
		return p
	}
	c, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	p, err := s.Places.Reverse(c, lat, lng)
	if err != nil {
		return places.Place{Name: "Unknown place", Lat: lat, Lng: lng}
	}
	s.cacheSet(key, p, 7*24*time.Hour)
	return p
}

// routeHandler estimates a drive between two points.
func (s *Server) routeHandler(w http.ResponseWriter, r *http.Request) error {
	flat, flng, ok1 := parseCoord(r.URL.Query().Get("from"))
	tlat, tlng, ok2 := parseCoord(r.URL.Query().Get("to"))
	if !ok1 || !ok2 {
		return bad("from and to must be lat,lng")
	}
	if !s.allow("route:"+userID(r).String(), 120, time.Minute) {
		return tooMany()
	}
	writeJSON(w, 200, s.route(r.Context(), flat, flng, tlat, tlng))
	return nil
}

// memberETA estimates how long a circle member needs to reach a destination (their location rules apply).
func (s *Server) memberETA(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	tlat, tlng, ok := parseCoord(r.URL.Query().Get("to"))
	if !ok {
		return bad("to must be lat,lng")
	}
	me := userID(r)
	if !s.allow("eta:"+me.String(), 120, time.Minute) {
		return tooMany()
	}
	lat, lng, visible, err := s.visiblePosition(r.Context(), me, target)
	if err != nil {
		return err
	}
	if !visible {
		return notFound()
	}
	rt := s.route(r.Context(), lat, lng, tlat, tlng)
	writeJSON(w, 200, map[string]any{"user_id": target, "distance_m": rt.DistanceM, "eta_s": rt.DurationS, "source": rt.Source})
	return nil
}

// visiblePosition returns where a person is, but only if some circle they share with the viewer currently shows it.
func (s *Server) visiblePosition(ctx context.Context, viewer, target uuid.UUID) (lat, lng float64, visible bool, err error) {
	if viewer == target {
		err = s.DB.QueryRow(ctx, `SELECT lat,lng FROM last_location WHERE user_id=$1`, target).Scan(&lat, &lng)
		return lat, lng, err == nil, nil
	}
	err = s.DB.QueryRow(ctx, `SELECT l.lat,l.lng FROM last_location l WHERE l.user_id=$2 AND EXISTS(
		SELECT 1 FROM circle_members v JOIN circle_members t ON t.circle_id=v.circle_id
		WHERE v.user_id=$1 AND t.user_id=$2 AND t.sharing AND (t.bubble_until IS NULL OR t.bubble_until <= now()))`, viewer, target).Scan(&lat, &lng)
	if err != nil {
		return 0, 0, false, nil
	}
	return lat, lng, true, nil
}
