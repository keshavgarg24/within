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
		FROM room_members me, messages m WHERE l.user_id=$1 AND l.until>now() AND me.room_id=l.room_id AND me.user_id=$1 AND `+liveMessage+`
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
		s.deliverLive(ctx, d.RoomID, uid, d)
	}
}

// A share ends with its message: deleted or disappeared means no more positions.
const liveMessage = `m.id=l.message_id AND m.deleted_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>now())`

// notBlocked is true when neither of the two people has blocked the other.
func notBlocked(a, b string) string {
	return `NOT EXISTS(SELECT 1 FROM blocks bl WHERE (bl.blocker_id=` + a + ` AND bl.blocked_id=` + b + `) OR (bl.blocker_id=` + b + ` AND bl.blocked_id=` + a + `))`
}

// deliverLive sends a position (or the end of a share) to the chat, never to someone on either side of a block.
func (s *Server) deliverLive(ctx context.Context, room, sharer uuid.UUID, d liveDTO) {
	rows, err := s.DB.Query(ctx, `SELECT user_id FROM room_members rm WHERE room_id=$1 AND `+notBlocked("rm.user_id", "$2"), room, sharer)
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
	s.deliver(members, &frame{T: "live", U: &sharer, D: d}, nil, false)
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
		JOIN room_members mm ON mm.room_id=l.room_id AND mm.user_id=l.user_id JOIN messages m ON `+liveMessage+`
		WHERE l.room_id=$1 AND l.until>now() AND `+notBlocked("l.user_id", "$2"), room, userID(r))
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
		s.deliverLive(r.Context(), room, me, liveDTO{MessageID: message, RoomID: room, UserID: me, Until: time.Now(), UpdatedAt: time.Now()})
	}
	w.WriteHeader(204)
	return nil
}

// endLive stops the share a message started, if its owner is the one removing it.
func (s *Server) endLive(ctx context.Context, message int64) {
	var room, uid uuid.UUID
	if s.DB.QueryRow(ctx, `UPDATE live_shares SET until=now() WHERE message_id=$1 AND until>now() RETURNING room_id, user_id`, message).Scan(&room, &uid) == nil {
		s.deliverLive(ctx, room, uid, liveDTO{MessageID: message, RoomID: room, UserID: uid, Until: time.Now(), UpdatedAt: time.Now()})
	}
}
