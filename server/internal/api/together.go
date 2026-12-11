package api

import (
	"context"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
)

// People who are with someone do not need to be told what that person is doing: a passenger alerted that the person
// beside them is "driving" is noise at best and wrong at worst.

const (
	togetherMoving = 250.0 // metres between two phones that reported within a minute of each other
	togetherStill  = 150.0 // metres from where the other phone last said it was
	togetherRecent = 30 * time.Minute
)

// apart drops those recipients whose own phone shows them next to the person at that moment.
func (s *Server) apart(ctx context.Context, subject uuid.UUID, recipients []uuid.UUID) []uuid.UUID {
	if len(recipients) == 0 {
		return recipients
	}
	var lat, lng float64
	var at time.Time
	if s.DB.QueryRow(ctx, `SELECT lat,lng,ts FROM last_location WHERE user_id=$1`, subject).Scan(&lat, &lng, &at) != nil {
		return recipients
	}
	near := map[uuid.UUID]bool{}
	rows, err := s.DB.Query(ctx, `SELECT user_id,lat,lng,true FROM locations WHERE user_id=ANY($1::uuid[]) AND ts BETWEEN $2 AND $3
		UNION ALL SELECT user_id,lat,lng,false FROM last_location WHERE user_id=ANY($1::uuid[]) AND ts > $4`,
		ids(recipients), at.Add(-time.Minute), at.Add(time.Minute), at.Add(-togetherRecent))
	if err != nil {
		return recipients
	}
	defer rows.Close()
	for rows.Next() {
		var u uuid.UUID
		var la, lo float64
		var moving bool
		if rows.Scan(&u, &la, &lo, &moving) != nil {
			continue
		}
		limit := togetherStill
		if moving {
			limit = togetherMoving
		}
		if geo.Haversine(lat, lng, la, lo) <= limit {
			near[u] = true
		}
	}
	out := make([]uuid.UUID, 0, len(recipients))
	for _, u := range recipients {
		if !near[u] {
			out = append(out, u)
		}
	}
	return out
}
