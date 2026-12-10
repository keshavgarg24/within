package api

import (
	"context"
	"net/http"
	"time"

	"github.com/google/uuid"
)

// Live location shared into one chat for a while. The sender chooses how long, can stop at any time, and the phone's
// normal location updates move the dot. Unlike messages this is not end-to-end encrypted: the server needs the
// position to pass it on, and the app says so before sharing.

type liveSpec struct {
	Minutes int        `json:"minutes,omitempty"` // 15, 60 or 480, from the app
	Until   *time.Time `json:"until,omitempty"`   // written by the server
}

func (l *liveSpec) valid() bool { return l.Minutes == 15 || l.Minutes == 60 || l.Minutes == 480 }

type liveDTO struct {
	MessageID int64     `json:"message_id"`
	RoomID    uuid.UUID `json:"room_id"`
	UserID    uuid.UUID `json:"user_id"`
	Until     time.Time `json:"until"`
	Lat       *float64  `json:"lat"`
	Lng       *float64  `json:"lng"`
	UpdatedAt time.Time `json:"updated_at"`
}

// startLive records a new share, seeded with the sender's last known position.
func (s *Server) startLive(ctx context.Context, message int64, room, uid uuid.UUID, until time.Time) error {
	_, err := s.DB.Exec(ctx, `INSERT INTO live_shares(message_id,room_id,user_id,until,lat,lng)
		SELECT $1,$2,$3,$4,l.lat,l.lng FROM (VALUES (1)) one LEFT JOIN last_location l ON l.user_id=$3
		ON CONFLICT DO NOTHING`, message, room, uid, until)
	return err
}

// moveLive passes a new fix on to every chat this person is currently sharing into.
func (s *Server) moveLive(ctx context.Context, uid uuid.UUID, p pointDTO) {
	rows, err := s.DB.Query(ctx, `UPDATE live_shares l SET lat=$2, lng=$3, updated_at=now()
		FROM room_members me WHERE l.user_id=$1 AND l.until>now() AND me.room_id=l.room_id AND me.user_id=$1
		RETURNING l.message_id, l.room_id, l.until`, uid, p.Lat, p.Lng)
	if err != nil {
		return
	}
	var hits []liveDTO
	for rows.Next() {
		d := liveDTO{UserID: uid, Lat: &p.Lat, Lng: &p.Lng, UpdatedAt: time.Now()}
		if rows.Scan(&d.MessageID, &d.RoomID, &d.Until) == nil {
			hits = append(hits, d)
		}
	}
	rows.Close()
	for _, d := range hits {
		s.deliverRoom(ctx, d.RoomID, &frame{T: "live", U: &uid, D: d})
	}
}

func (s *Server) deliverRoom(ctx context.Context, room uuid.UUID, f *frame) {
	rows, err := s.DB.Query(ctx, `SELECT user_id FROM room_members WHERE room_id=$1`, room)
	if err != nil {
		return
	}
	var members []uuid.UUID
	for rows.Next() {
		var u uuid.UUID
		if rows.Scan(&u) == nil {
			members = append(members, u)
		}
	}
	rows.Close()
	s.deliver(members, f, nil, false)
}

func (s *Server) listLive(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if ok, err := s.isRoomMember(r.Context(), room, userID(r)); err != nil {
		return err
	} else if !ok {
		return forbidden()
	}
	rows, err := s.DB.Query(r.Context(), `SELECT l.message_id,l.user_id,l.until,l.lat,l.lng,l.updated_at FROM live_shares l
		JOIN room_members m ON m.room_id=l.room_id AND m.user_id=l.user_id WHERE l.room_id=$1 AND l.until>now()`, room)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []liveDTO{}
	for rows.Next() {
		d := liveDTO{RoomID: room}
		if err := rows.Scan(&d.MessageID, &d.UserID, &d.Until, &d.Lat, &d.Lng, &d.UpdatedAt); err != nil {
			return err
		}
		out = append(out, d)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// stopLive ends the caller's own share at once.
func (s *Server) stopLive(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	var message int64
	if err := s.DB.QueryRow(r.Context(), `UPDATE live_shares SET until=now() WHERE room_id=$1 AND user_id=$2 AND until>now() RETURNING message_id`, room, me).Scan(&message); err == nil {
		s.deliverRoom(r.Context(), room, &frame{T: "live", U: &me, D: liveDTO{MessageID: message, RoomID: room, UserID: me, Until: time.Now(), UpdatedAt: time.Now()}})
	}
	w.WriteHeader(204)
	return nil
}
