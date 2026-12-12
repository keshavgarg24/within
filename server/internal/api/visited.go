package api

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
)

// "Places I have been": a personal journal of spots with photos and who was there, plus suggestions built from the
// stays the phone has already recorded (a stop that is not a saved place, alone or together with someone from a space).

type visitedDTO struct {
	ID        uuid.UUID   `json:"id"`
	Name      string      `json:"name"`
	Lat       float64     `json:"lat"`
	Lng       float64     `json:"lng"`
	Note      string      `json:"note"`
	MediaKeys []string    `json:"media_keys"`
	With      []personRef `json:"with"`
	VisitedAt time.Time   `json:"visited_at"`
}

type personRef struct {
	ID          uuid.UUID `json:"id"`
	DisplayName string    `json:"display_name"`
	AvatarKey   *string   `json:"avatar_key"`
}

type visitedIn struct {
	Name      string      `json:"name"`
	Lat       float64     `json:"lat"`
	Lng       float64     `json:"lng"`
	Note      string      `json:"note"`
	MediaKeys []string    `json:"media_keys"`
	With      []uuid.UUID `json:"with"`
	VisitedAt time.Time   `json:"visited_at"`
}

func (s *Server) cleanVisited(r *http.Request, in *visitedIn) error {
	in.Name = clip(strings.TrimSpace(in.Name), 80)
	in.Note = clip(strings.TrimSpace(in.Note), 500)
	if in.Name == "" {
		return bad("give the place a name")
	}
	if in.Lat < -90 || in.Lat > 90 || in.Lng < -180 || in.Lng > 180 || math.IsNaN(in.Lat) || math.IsNaN(in.Lng) {
		return bad("invalid position")
	}
	if in.VisitedAt.IsZero() || in.VisitedAt.After(time.Now().Add(24*time.Hour)) {
		in.VisitedAt = time.Now()
	}
	if len(in.MediaKeys) > 8 {
		return bad("at most 8 photos")
	}
	me := userID(r)
	for _, k := range in.MediaKeys {
		if !ownsKey(me, k) || !strings.HasPrefix(k, "post/") {
			return bad("photos must be your uploads")
		}
	}
	if in.MediaKeys == nil {
		in.MediaKeys = []string{}
	}
	// only people the person shares a space with can be tagged
	var ok []uuid.UUID
	for _, u := range in.With {
		if u == me {
			continue
		}
		var n int
		s.DB.QueryRow(r.Context(), `SELECT count(*) FROM circle_members a JOIN circle_members b ON a.circle_id=b.circle_id WHERE a.user_id=$1 AND b.user_id=$2`, me, u).Scan(&n)
		if n > 0 && len(ok) < 12 {
			ok = append(ok, u)
		}
	}
	in.With = ok
	if in.With == nil {
		in.With = []uuid.UUID{}
	}
	return nil
}

func (s *Server) listVisited(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	rows, err := s.DB.Query(r.Context(), `SELECT v.id,v.name,v.lat,v.lng,v.note,v.media_keys,v.with_users,v.visited_at FROM visited_places v WHERE v.user_id=$1 ORDER BY v.visited_at DESC LIMIT 500`, me)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []visitedDTO{}
	var all []uuid.UUID
	var raw [][]uuid.UUID
	for rows.Next() {
		var v visitedDTO
		var with []uuid.UUID
		if err := rows.Scan(&v.ID, &v.Name, &v.Lat, &v.Lng, &v.Note, &v.MediaKeys, &with, &v.VisitedAt); err != nil {
			return err
		}
		v.With = []personRef{}
		out = append(out, v)
		raw = append(raw, with)
		all = append(all, with...)
	}
	rows.Close()
	if len(all) > 0 {
		people := map[uuid.UUID]personRef{}
		pr, err := s.DB.Query(r.Context(), `SELECT id,display_name,avatar_key FROM users WHERE id=ANY($1)`, all)
		if err != nil {
			return err
		}
		for pr.Next() {
			var p personRef
			if err := pr.Scan(&p.ID, &p.DisplayName, &p.AvatarKey); err != nil {
				pr.Close()
				return err
			}
			people[p.ID] = p
		}
		pr.Close()
		for i := range out {
			for _, u := range raw[i] {
				if p, ok := people[u]; ok {
					out[i].With = append(out[i].With, p)
				}
			}
		}
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) createVisited(w http.ResponseWriter, r *http.Request) error {
	var in visitedIn
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if err := s.cleanVisited(r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("visited:"+me.String(), 60, time.Hour) {
		return tooMany()
	}
	id := uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO visited_places(id,user_id,name,lat,lng,note,media_keys,with_users,visited_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		id, me, in.Name, in.Lat, in.Lng, in.Note, in.MediaKeys, in.With, in.VisitedAt); err != nil {
		return err
	}
	// a suggestion for this spot is answered, so it does not come back
	s.DB.Exec(r.Context(), `INSERT INTO visited_dismissed(user_id,cell) VALUES($1,$2) ON CONFLICT DO NOTHING`, me, cellOf(in.Lat, in.Lng))
	writeJSON(w, 201, map[string]any{"id": id})
	return nil
}

func (s *Server) updateVisited(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in visitedIn
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if err := s.cleanVisited(r, &in); err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE visited_places SET name=$3,lat=$4,lng=$5,note=$6,media_keys=$7,with_users=$8,visited_at=$9 WHERE id=$1 AND user_id=$2`,
		id, userID(r), in.Name, in.Lat, in.Lng, in.Note, in.MediaKeys, in.With, in.VisitedAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) deleteVisited(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `DELETE FROM visited_places WHERE id=$1 AND user_id=$2`, id, userID(r))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

// cellOf buckets a position to about 150 m, so "the same spot" can be remembered without storing exact places.
func cellOf(lat, lng float64) string {
	return fmt.Sprintf("%d:%d", int(math.Floor(lat*700)), int(math.Floor(lng*700/math.Max(0.2, math.Cos(lat*math.Pi/180)))))
}

type suggestionDTO struct {
	Lat       float64     `json:"lat"`
	Lng       float64     `json:"lng"`
	Start     time.Time   `json:"start"`
	End       time.Time   `json:"end"`
	With      []personRef `json:"with"`
	Cell      string      `json:"cell"`
	Together  bool        `json:"together"`
	MinutesAt int         `json:"minutes"`
}

func (s *Server) staysOf(ctx context.Context, viewer, target uuid.UUID, from, to time.Time) []geo.Segment {
	pts, err := s.historyFor(ctx, viewer, target, from, to, maxTimelinePoints)
	if err != nil || len(pts) == 0 {
		return nil
	}
	c, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	segs, err := geo.Timeline(c, samples(pts), to, geo.DefaultSpeedLimit)
	if err != nil {
		return nil
	}
	var out []geo.Segment
	for _, g := range segs {
		if g.Type == "stay" && g.End.Sub(g.Start) >= 20*time.Minute {
			out = append(out, g)
		}
	}
	return out
}

// visitedSuggestions: stops of the last two weeks that are not a saved place and not already in the journal. When someone
// from a shared space stopped at the same spot at the same time, they are named, so the app can ask "add it together?".
func (s *Server) visitedSuggestions(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	if !s.allow("visitsug:"+me.String(), 30, time.Hour) {
		return tooMany()
	}
	to := time.Now()
	from := to.AddDate(0, 0, -14)
	places, err := s.visiblePlaces(r.Context(), me, me)
	if err != nil {
		return err
	}
	known := map[string]bool{}
	rows, err := s.DB.Query(r.Context(), `SELECT lat,lng FROM visited_places WHERE user_id=$1 UNION ALL SELECT 0,0 WHERE false`, me)
	if err != nil {
		return err
	}
	for rows.Next() {
		var la, ln float64
		if rows.Scan(&la, &ln) == nil {
			known[cellOf(la, ln)] = true
		}
	}
	rows.Close()
	dr, err := s.DB.Query(r.Context(), `SELECT cell FROM visited_dismissed WHERE user_id=$1`, me)
	if err != nil {
		return err
	}
	for dr.Next() {
		var c string
		if dr.Scan(&c) == nil {
			known[c] = true
		}
	}
	dr.Close()

	mine := s.staysOf(r.Context(), me, me, from, to)
	var candidates []geo.Segment
	for _, g := range mine {
		if placeAt(places, g.Lat, g.Lng) == nil && !known[cellOf(g.Lat, g.Lng)] {
			candidates = append(candidates, g)
		}
	}
	out := []suggestionDTO{}
	if len(candidates) == 0 {
		writeJSON(w, 200, out)
		return nil
	}
	// the people the person could have been with: members of their spaces whose location they may see
	mates := []uuid.UUID{}
	mr, err := s.DB.Query(r.Context(), `SELECT DISTINCT b.user_id FROM circle_members a JOIN circle_members b ON a.circle_id=b.circle_id WHERE a.user_id=$1 AND b.user_id<>$1 LIMIT 8`, me)
	if err == nil {
		for mr.Next() {
			var u uuid.UUID
			if mr.Scan(&u) == nil {
				mates = append(mates, u)
			}
		}
		mr.Close()
	}
	theirs := map[uuid.UUID][]geo.Segment{}
	for _, u := range mates {
		if ok, _ := s.canSeeLocation(r.Context(), me, u); ok {
			theirs[u] = s.staysOf(r.Context(), me, u, from, to)
		}
	}
	seen := map[string]bool{}
	for i := len(candidates) - 1; i >= 0 && len(out) < 10; i-- {
		g := candidates[i]
		cell := cellOf(g.Lat, g.Lng)
		if seen[cell] {
			continue
		}
		seen[cell] = true
		sug := suggestionDTO{Lat: g.Lat, Lng: g.Lng, Start: g.Start, End: g.End, Cell: cell, With: []personRef{}, MinutesAt: int(g.End.Sub(g.Start).Minutes())}
		var together []uuid.UUID
		for u, stays := range theirs {
			for _, o := range stays {
				overlap := minTime(g.End, o.End).Sub(maxTime(g.Start, o.Start))
				if overlap >= 15*time.Minute && geo.Haversine(g.Lat, g.Lng, o.Lat, o.Lng) <= 200 {
					together = append(together, u)
					break
				}
			}
		}
		if len(together) > 0 {
			sug.Together = true
			pr, err := s.DB.Query(r.Context(), `SELECT id,display_name,avatar_key FROM users WHERE id=ANY($1)`, together)
			if err == nil {
				for pr.Next() {
					var p personRef
					if pr.Scan(&p.ID, &p.DisplayName, &p.AvatarKey) == nil {
						sug.With = append(sug.With, p)
					}
				}
				pr.Close()
			}
		}
		out = append(out, sug)
	}
	writeJSON(w, 200, out)
	return nil
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}
func maxTime(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

func (s *Server) dismissSuggestion(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Lat float64 `json:"lat"`
		Lng float64 `json:"lng"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO visited_dismissed(user_id,cell) VALUES($1,$2) ON CONFLICT DO NOTHING`, userID(r), cellOf(in.Lat, in.Lng)); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}
