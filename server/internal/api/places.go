package api

import (
	"net/http"
	"time"

	"github.com/google/uuid"

	"within/server/internal/geo"
)

type placeDTO struct {
	ID        uuid.UUID  `json:"id"`
	CircleID  uuid.UUID  `json:"circle_id"`
	Name      string     `json:"name"`
	Lat       float64    `json:"lat"`
	Lng       float64    `json:"lng"`
	Radius    float32    `json:"radius"`
	CreatedBy *uuid.UUID `json:"created_by"`
	Icon      string     `json:"icon"`
}

var placeIcons = map[string]bool{"pin": true, "home": true, "work": true, "school": true, "gym": true, "shop": true, "park": true, "food": true}

func validPlace(p *placeDTO) error {
	p.Name = clip(p.Name, 60)
	if p.Name == "" {
		return bad("name is required")
	}
	if !geo.ValidCoord(p.Lat, p.Lng) {
		return bad("invalid coordinates")
	}
	if p.Radius < 25 || p.Radius > 5000 {
		return bad("radius must be 25-5000 metres")
	}
	if !placeIcons[p.Icon] {
		p.Icon = "pin"
	}
	return nil
}

func (s *Server) createPlace(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	role, err := s.memberRole(r.Context(), cid, userID(r))
	if err != nil {
		return err
	}
	if !s.mayEditPlaces(r, cid, role) {
		return &httpErr{403, "only admins can add places in this circle"}
	}
	var p placeDTO
	if err := decode(w, r, &p); err != nil {
		return err
	}
	if err := validPlace(&p); err != nil {
		return err
	}
	var n int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM places WHERE circle_id=$1`, cid).Scan(&n)
	owner, _ := s.circleOwner(r, cid)
	if lim := s.limitFor(r.Context(), owner, "places"); n >= lim {
		return limitError("places", lim)
	}
	me := userID(r)
	p.ID, p.CircleID, p.CreatedBy = uuid.New(), cid, &me
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO places(id,circle_id,name,lat,lng,radius,created_by,icon) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
		p.ID, cid, p.Name, p.Lat, p.Lng, p.Radius, p.CreatedBy, p.Icon); err != nil {
		return err
	}
	s.placesChanged(r, cid)
	writeJSON(w, 201, p)
	return nil
}

func (s *Server) placesChanged(r *http.Request, cid uuid.UUID, resetPlace ...uuid.UUID) {
	s.invalidateCircle(r.Context(), cid)
	if len(resetPlace) > 0 {
		if members, err := s.roomMembersOfCircle(r.Context(), cid); err == nil {
			rc, cancel := rctx()
			p := s.Redis.Pipeline()
			for _, m := range members {
				p.HDel(rc, "pin:"+m.String(), resetPlace[0].String())
			}
			p.Exec(rc)
			cancel()
		}
	}
	mates, _ := s.circleMates(r.Context(), cid, userID(r))
	s.deliver(mates, &frame{T: "places", D: map[string]any{"circle_id": cid, "at": time.Now().UTC()}}, nil, false)
}

func (s *Server) listPlaces(w http.ResponseWriter, r *http.Request) error {
	cid, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, err := s.memberRole(r.Context(), cid, userID(r)); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,circle_id,name,lat,lng,radius,created_by,icon FROM places WHERE circle_id=$1 ORDER BY created_at`, cid)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []placeDTO{}
	for rows.Next() {
		var p placeDTO
		if err := rows.Scan(&p.ID, &p.CircleID, &p.Name, &p.Lat, &p.Lng, &p.Radius, &p.CreatedBy, &p.Icon); err != nil {
			return err
		}
		out = append(out, p)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// placeAccess loads a place and checks the caller may modify it (creator or circle admin).
func (s *Server) placeAccess(r *http.Request) (placeDTO, error) {
	pid, err := pathUUID(r, "pid")
	if err != nil {
		return placeDTO{}, err
	}
	var p placeDTO
	if err := s.DB.QueryRow(r.Context(), `SELECT id,circle_id,name,lat,lng,radius,created_by FROM places WHERE id=$1`, pid).
		Scan(&p.ID, &p.CircleID, &p.Name, &p.Lat, &p.Lng, &p.Radius, &p.CreatedBy); err != nil {
		return p, notFound()
	}
	role, err := s.memberRole(r.Context(), p.CircleID, userID(r))
	if err != nil {
		return p, notFound() // do not reveal places in circles the caller is not in
	}
	if role != "admin" && (!s.mayEditPlaces(r, p.CircleID, role) || p.CreatedBy == nil || *p.CreatedBy != userID(r)) {
		return p, forbidden()
	}
	return p, nil
}

func (s *Server) updatePlace(w http.ResponseWriter, r *http.Request) error {
	p, err := s.placeAccess(r)
	if err != nil {
		return err
	}
	var in placeDTO
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if err := validPlace(&in); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE places SET name=$2,lat=$3,lng=$4,radius=$5,icon=$6 WHERE id=$1`, p.ID, in.Name, in.Lat, in.Lng, in.Radius, in.Icon); err != nil {
		return err
	}
	// Moving or resizing a place invalidates remembered inside/outside state.
	s.placesChanged(r, p.CircleID, p.ID)
	in.ID, in.CircleID, in.CreatedBy = p.ID, p.CircleID, p.CreatedBy
	writeJSON(w, 200, in)
	return nil
}

func (s *Server) deletePlace(w http.ResponseWriter, r *http.Request) error {
	p, err := s.placeAccess(r)
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM places WHERE id=$1`, p.ID); err != nil {
		return err
	}
	s.placesChanged(r, p.CircleID)
	w.WriteHeader(204)
	return nil
}
