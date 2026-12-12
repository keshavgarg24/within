package api

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

// Suggested places: when someone in your space has stayed somewhere that is not a saved place for a day, two days or three,
// the space is offered the chance to save it, so everyone is told whenever that person arrives or leaves there again.
// Each person is asked once at each of those marks, and "not this one" is remembered.

type placeIdea struct {
	CircleID   uuid.UUID `json:"circle_id"`
	CircleName string    `json:"circle_name"`
	UserID     uuid.UUID `json:"user_id"`
	UserName   string    `json:"user_name"`
	Lat        float64   `json:"lat"`
	Lng        float64   `json:"lng"`
	Since      time.Time `json:"since"`
	Days       int       `json:"days"`
	Cell       string    `json:"cell"`
}

// stage is how many whole days (1 to 3) someone has stayed; later days keep the third stage.
func stage(since, now time.Time) int {
	d := int(now.Sub(since) / (24 * time.Hour))
	if d > 3 {
		d = 3
	}
	return d
}

// placeIdeas lists the long stays in this person's spaces that are not saved places and not dismissed by them.
func (s *Server) placeIdeas(ctx context.Context, viewer uuid.UUID, now time.Time) ([]placeIdea, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT c.id, c.name, ll.user_id, u.display_name, ll.stay_lat, ll.stay_lng,
		       CASE WHEN mm.user_id=me.user_id THEN ll.stay_since ELSE GREATEST(ll.stay_since, mm.joined_at, me.joined_at) END AS since
		FROM circle_members me
		JOIN circles c ON c.id=me.circle_id
		JOIN circle_members mm ON mm.circle_id=me.circle_id AND mm.sharing
		JOIN last_location ll ON ll.user_id=mm.user_id
		JOIN users u ON u.id=mm.user_id
		-- only what this space may already see: someone who shares just an area ("bubble") is never turned into an exact place,
		-- and a stay is counted from when both of you were in the space, as on the map
		WHERE me.user_id=$1 AND ll.stay_since IS NOT NULL AND ll.stay_lat IS NOT NULL
		  AND (mm.user_id=me.user_id OR mm.bubble_until IS NULL OR mm.bubble_until <= $2::timestamptz)
		  AND CASE WHEN mm.user_id=me.user_id THEN ll.stay_since ELSE GREATEST(ll.stay_since, mm.joined_at, me.joined_at) END < $2::timestamptz - interval '24 hours'
		  AND u.suspended_at IS NULL AND u.deletion_due_at IS NULL
		  AND NOT EXISTS (SELECT 1 FROM places p WHERE p.circle_id=c.id AND
		        power((p.lat-ll.stay_lat)*111320, 2) + power((p.lng-ll.stay_lng)*111320*cos(radians(ll.stay_lat)), 2) < power(p.radius+120, 2))
		ORDER BY ll.stay_since LIMIT 20`, viewer, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []placeIdea
	for rows.Next() {
		var x placeIdea
		if err := rows.Scan(&x.CircleID, &x.CircleName, &x.UserID, &x.UserName, &x.Lat, &x.Lng, &x.Since); err != nil {
			return nil, err
		}
		x.Days = stage(x.Since, now)
		x.Cell = cellOf(x.Lat, x.Lng)
		out = append(out, x)
	}
	if rows.Err() != nil {
		return nil, rows.Err()
	}
	// drop the ones this person said "not this one" to
	kept := out[:0]
	for _, x := range out {
		var no bool
		s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM visited_dismissed WHERE user_id=$1 AND cell=$2)`, viewer, "ps:"+x.Cell).Scan(&no)
		if !no {
			kept = append(kept, x)
		}
	}
	return kept, nil
}

func (s *Server) listPlaceIdeas(w http.ResponseWriter, r *http.Request) error {
	out, err := s.placeIdeas(r.Context(), userID(r), time.Now())
	if err != nil {
		return err
	}
	if out == nil {
		out = []placeIdea{}
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) dismissPlaceIdea(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Lat float64 `json:"lat"`
		Lng float64 `json:"lng"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO visited_dismissed(user_id,cell) VALUES($1,$2) ON CONFLICT DO NOTHING`, userID(r), "ps:"+cellOf(in.Lat, in.Lng)); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// PlaceIdeasAt sends the push for a long stay, once for each person at each of the day-one, day-two and day-three marks.
func (s *Server) PlaceIdeasAt(ctx context.Context, now time.Time) error {
	if !s.globalFlag(ctx, "place_ideas") {
		return nil
	}
	rows, err := s.DB.Query(ctx, `SELECT DISTINCT me.user_id FROM circle_members me JOIN circle_members mm ON mm.circle_id=me.circle_id AND mm.sharing
		JOIN last_location ll ON ll.user_id=mm.user_id WHERE ll.stay_since < $1::timestamptz - interval '24 hours' AND ll.stay_since IS NOT NULL
		AND (mm.user_id=me.user_id OR mm.bubble_until IS NULL OR mm.bubble_until <= $1::timestamptz)
		AND EXISTS(SELECT 1 FROM devices d WHERE d.user_id=me.user_id) LIMIT 2000`, now)
	if err != nil {
		return err
	}
	var viewers []uuid.UUID
	for rows.Next() {
		var v uuid.UUID
		if rows.Scan(&v) == nil {
			viewers = append(viewers, v)
		}
	}
	rows.Close()
	for _, v := range viewers {
		ideas, err := s.placeIdeas(ctx, v, now)
		if err != nil || len(ideas) == 0 {
			continue
		}
		// one a day per person at most, the longest stay first
		var sentToday bool
		s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sent_markers WHERE user_id=$1 AND kind='place_idea' AND sent_at > $2::timestamptz - interval '20 hours')`, v, now).Scan(&sentToday)
		if sentToday {
			continue
		}
		for _, x := range ideas {
			tag, _ := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,'place_idea',$2) ON CONFLICT DO NOTHING`, v, fmt.Sprintf("%s:%s:%d", x.UserID, x.Cell, x.Days))
			if tag.RowsAffected() == 0 {
				continue
			}
			who := x.UserName
			if x.UserID == v {
				who = "You have"
			} else {
				who += " has"
			}
			days := "a day"
			if x.Days > 1 {
				days = fmt.Sprintf("%d days", x.Days)
			}
			s.deliver([]uuid.UUID{v}, nil, &push.Notification{
				Title: "Save this place?", Body: fmt.Sprintf("%s been in one spot for %s. Save it to %s to be told when anyone arrives or leaves.", who, days, x.CircleName),
				Thread: "place_idea", Level: push.LevelPassive, Channel: "places",
				Data: map[string]string{"type": "place_idea", "circle_id": x.CircleID.String(), "user_id": x.UserID.String(), "lat": fmt.Sprintf("%.5f", x.Lat), "lng": fmt.Sprintf("%.5f", x.Lng)},
			}, false)
			break
		}
	}
	return nil
}

func (s *Server) placeIdeasJob(ctx context.Context) error { return s.PlaceIdeasAt(ctx, time.Now()) }
