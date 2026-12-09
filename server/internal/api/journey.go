package api

import (
	"context"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/geo"
	"within/server/internal/push"
)

const (
	arriveRadius = 150.0
	journeyTTL   = 12 * time.Hour
)

type journeyDTO struct {
	ID        uuid.UUID  `json:"id"`
	UserID    uuid.UUID  `json:"user_id"`
	CircleID  uuid.UUID  `json:"circle_id"`
	Name      string     `json:"name"`
	Lat       float64    `json:"lat"`
	Lng       float64    `json:"lng"`
	TotalM    float64    `json:"total_m"`
	EtaAt     *time.Time `json:"eta_at"`
	StartedAt time.Time  `json:"started_at"`
}

const journeyCols = `id,user_id,circle_id,name,lat,lng,total_m,eta_at,started_at`

func scanJourney(row pgx.Row) (j journeyDTO, err error) {
	err = row.Scan(&j.ID, &j.UserID, &j.CircleID, &j.Name, &j.Lat, &j.Lng, &j.TotalM, &j.EtaAt, &j.StartedAt)
	return
}

func journeyProps(who string, j journeyDTO, remaining float64, done bool) map[string]any {
	p := map[string]any{"kind": "journey", "userId": j.UserID.String(), "name": who, "destination": j.Name,
		"remainingM": remaining, "totalM": j.TotalM, "arrived": done}
	if j.EtaAt != nil {
		p["etaAt"] = j.EtaAt.UnixMilli()
	}
	return p
}

func (s *Server) startJourney(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	var in struct {
		Name       string  `json:"name"`
		Lat        float64 `json:"lat"`
		Lng        float64 `json:"lng"`
		EtaSeconds int     `json:"eta_seconds"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	name := clip(in.Name, 80)
	if name == "" || !geo.ValidCoord(in.Lat, in.Lng) || in.EtaSeconds < 0 || in.EtaSeconds > 24*3600 {
		return bad("a destination is required")
	}
	me := userID(r)
	if !s.allow("journey:"+me.String(), 20, time.Hour) {
		return tooMany()
	}
	var visible bool
	if err := s.DB.QueryRow(r.Context(), `SELECT sharing AND (bubble_until IS NULL OR bubble_until <= now()) FROM circle_members
		WHERE circle_id=$1 AND user_id=$2`, cid, me).Scan(&visible); err != nil {
		return err
	}
	if !visible {
		return bad("turn location sharing on and pop your bubble first")
	}
	j := journeyDTO{ID: uuid.New(), UserID: me, CircleID: cid, Name: name, Lat: in.Lat, Lng: in.Lng, StartedAt: time.Now().UTC()}
	if in.EtaSeconds > 0 {
		t := j.StartedAt.Add(time.Duration(in.EtaSeconds) * time.Second)
		j.EtaAt = &t
	}
	var lat, lng float64
	if s.DB.QueryRow(r.Context(), `SELECT lat,lng FROM last_location WHERE user_id=$1`, me).Scan(&lat, &lng) == nil {
		j.TotalM = geo.Haversine(lat, lng, in.Lat, in.Lng)
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE journeys SET ended_at=now() WHERE user_id=$1 AND ended_at IS NULL`, me); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO journeys(`+journeyCols+`) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		j.ID, me, cid, name, j.Lat, j.Lng, j.TotalM, j.EtaAt, j.StartedAt); err != nil {
		return err
	}
	rc, cancel := rctx()
	s.Redis.Set(rc, "jr:"+me.String(), 1, journeyTTL)
	cancel()
	who := s.displayName(r.Context(), me)
	if err := s.announce(r.Context(), cid, me, "journey_start", map[string]any{"journey_id": j.ID, "destination": name},
		&push.Notification{Title: who, Body: "is on the way to " + name, Thread: "journey:" + me.String(),
			Data: map[string]string{"type": "journey_start", "user_id": me.String(), "circle_id": cid.String()}}, false); err != nil {
		return err
	}
	mates, err := s.circleMates(r.Context(), cid, me)
	if err != nil {
		return err
	}
	s.startActivities(mates, journeyProps(who, j, j.TotalM, false), who+" is on the way to "+name)
	writeJSON(w, 201, j)
	return nil
}

func (s *Server) listJourneys(w http.ResponseWriter, r *http.Request) error {
	cid, err := s.circleFromPath(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT `+journeyCols+` FROM journeys
		WHERE circle_id=$1 AND ended_at IS NULL AND started_at > now() - interval '12 hours'`, cid)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []journeyDTO{}
	for rows.Next() {
		j, err := scanJourney(rows)
		if err != nil {
			return err
		}
		out = append(out, j)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) endJourney(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "jid")
	if err != nil {
		return err
	}
	me := userID(r)
	j, err := scanJourney(s.DB.QueryRow(r.Context(), `UPDATE journeys SET ended_at=now()
		WHERE id=$1 AND user_id=$2 AND ended_at IS NULL RETURNING `+journeyCols, id, me))
	if err != nil {
		return notFound()
	}
	s.finishJourney(r.Context(), j, 0, false)
	w.WriteHeader(204)
	return nil
}

func (s *Server) finishJourney(ctx context.Context, j journeyDTO, remaining float64, arrived bool) {
	rc, cancel := rctx()
	s.Redis.Del(rc, "jr:"+j.UserID.String())
	cancel()
	who := s.displayName(ctx, j.UserID)
	var n *push.Notification
	if arrived {
		n = &push.Notification{Title: who, Body: "arrived at " + j.Name, Thread: "journey:" + j.UserID.String(),
			Data: map[string]string{"type": "journey_end", "user_id": j.UserID.String(), "circle_id": j.CircleID.String()}}
	}
	s.announce(ctx, j.CircleID, j.UserID, "journey_end", map[string]any{"journey_id": j.ID, "destination": j.Name, "arrived": arrived}, n, false)
	if mates, err := s.circleMates(ctx, j.CircleID, j.UserID); err == nil {
		s.endActivities(append(mates, j.UserID), j.UserID.String(), journeyProps(who, j, remaining, arrived))
	}
}

// advanceJourney updates followers and closes the journey when the traveller reaches the destination.
func (s *Server) advanceJourney(ctx context.Context, uid uuid.UUID, p pointDTO) {
	rc, cancel := rctx()
	active := s.Redis.Exists(rc, "jr:"+uid.String()).Val() == 1
	cancel()
	if !active {
		return
	}
	j, err := scanJourney(s.DB.QueryRow(ctx, `SELECT `+journeyCols+` FROM journeys WHERE user_id=$1 AND ended_at IS NULL`, uid))
	if err != nil {
		return
	}
	// A bubble or paused sharing for this circle also stops the progress updates.
	var visible bool
	if s.DB.QueryRow(ctx, `SELECT sharing AND (bubble_until IS NULL OR bubble_until <= now()) FROM circle_members
		WHERE circle_id=$1 AND user_id=$2`, j.CircleID, uid).Scan(&visible) != nil || !visible {
		return
	}
	left := geo.Haversine(p.Lat, p.Lng, j.Lat, j.Lng)
	if left <= arriveRadius && p.Accuracy <= minFixAccuracy {
		tag, err := s.DB.Exec(ctx, `UPDATE journeys SET ended_at=now(), arrived=true WHERE id=$1 AND ended_at IS NULL`, j.ID)
		if err == nil && tag.RowsAffected() == 1 {
			s.finishJourney(ctx, j, left, true)
		}
		return
	}
	if s.allow("jrpush:"+uid.String(), 1, 30*time.Second) {
		if mates, err := s.circleMates(ctx, j.CircleID, uid); err == nil {
			s.updateActivities(append(mates, uid), uid.String(), journeyProps(s.displayName(ctx, uid), j, left, false))
		}
	}
}
