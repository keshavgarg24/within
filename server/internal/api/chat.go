package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"within/server/internal/push"
)

type messageIn struct {
	RoomID    uuid.UUID `json:"room_id"`
	Body      string    `json:"body"`
	Kind      string    `json:"kind"`
	MediaKey  *string   `json:"media_key"`
	ViewOnce  bool      `json:"view_once"`
	ReplyTo   *int64    `json:"reply_to"`
	ClientID  *string   `json:"client_id"`
	ExpiresIn int       `json:"expires_in"` // seconds, 0 = never
}

type messageDTO struct {
	ID        int64           `json:"id"`
	RoomID    uuid.UUID       `json:"room_id"`
	SenderID  uuid.UUID       `json:"sender_id"`
	Body      string          `json:"body"`
	MediaKey  *string         `json:"media_key"`
	Kind      string          `json:"kind"`
	ViewOnce  bool            `json:"view_once"`
	Viewed    bool            `json:"viewed"`
	ReplyTo   *int64          `json:"reply_to"`
	ClientID  *string         `json:"client_id,omitempty"`
	CreatedAt time.Time       `json:"created_at"`
	ExpiresAt *time.Time      `json:"expires_at"`
	Reactions json.RawMessage `json:"reactions"`
}

var mediaKinds = map[string]bool{"image": true, "video": true, "voice": true, "snap": true}

func (s *Server) isRoomMember(ctx context.Context, room, user uuid.UUID) (bool, error) {
	var ok bool
	err := s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2)`, room, user).Scan(&ok)
	return ok, err
}

func (s *Server) roomMembers(ctx context.Context, room uuid.UUID) ([]uuid.UUID, error) {
	rows, err := s.DB.Query(ctx, `SELECT user_id FROM room_members WHERE room_id=$1`, room)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []uuid.UUID
	for rows.Next() {
		var u uuid.UUID
		if err := rows.Scan(&u); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// sendMessage validates and stores a message, then fans it out. Retries with the same client_id return the original.
func (s *Server) sendMessage(ctx context.Context, uid uuid.UUID, in messageIn) (messageDTO, error) {
	var m messageDTO
	defer func(t time.Time) { mSend.Observe(time.Since(t).Seconds()) }(time.Now())
	meta, err := s.roomInfo(ctx, in.RoomID)
	if err != nil {
		return m, err
	}
	if !meta.has(uid) {
		return m, forbidden()
	}
	if meta.Kind == "dm" {
		for _, o := range meta.Members {
			if o != uid {
				if b, _ := s.blockedBetween(ctx, uid, o); b {
					return m, forbidden()
				}
			}
		}
	}
	if in.Kind == "" {
		in.Kind = "text"
	}
	if utf8.RuneCountInString(in.Body) > 4000 {
		return m, bad("message too long")
	}
	switch {
	case in.Kind == "text" && strings.TrimSpace(in.Body) == "":
		return m, bad("message is empty")
	case in.Kind == "text" || in.Kind == "location":
		in.MediaKey, in.ViewOnce = nil, false
	case mediaKinds[in.Kind]:
		if in.MediaKey == nil || !ownsKey(uid, *in.MediaKey) {
			return m, bad("media_key must be one of your uploads")
		}
	default:
		return m, bad("unknown message kind")
	}
	if in.ClientID != nil && len(*in.ClientID) > 64 {
		return m, bad("client_id too long")
	}
	if in.ExpiresIn < 0 || in.ExpiresIn > 7*24*3600 {
		return m, bad("expires_in must be 0-604800 seconds")
	}
	var exp *time.Time
	if in.ExpiresIn > 0 {
		t := time.Now().Add(time.Duration(in.ExpiresIn) * time.Second)
		exp = &t
	}
	if in.ReplyTo != nil {
		var same bool
		s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM messages WHERE id=$1 AND room_id=$2)`, *in.ReplyTo, in.RoomID).Scan(&same)
		if !same {
			return m, bad("reply_to is not in this room")
		}
	}
	err = s.DB.QueryRow(ctx, `INSERT INTO messages(room_id,sender_id,body,media_key,kind,view_once,reply_to,client_id,expires_at)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (sender_id,client_id) DO NOTHING
		RETURNING id,room_id,sender_id,body,media_key,kind,view_once,reply_to,client_id,created_at,expires_at`,
		in.RoomID, uid, in.Body, in.MediaKey, in.Kind, in.ViewOnce, in.ReplyTo, in.ClientID, exp).
		Scan(&m.ID, &m.RoomID, &m.SenderID, &m.Body, &m.MediaKey, &m.Kind, &m.ViewOnce, &m.ReplyTo, &m.ClientID, &m.CreatedAt, &m.ExpiresAt)
	if pe, ok := err.(*pgconn.PgError); ok && pe.Code == "23505" && strings.Contains(pe.ConstraintName, "media_key") {
		return m, bad("that upload is already attached to a message")
	}
	if err == pgx.ErrNoRows { // duplicate client_id: return the original, do not re-deliver
		err = s.DB.QueryRow(ctx, `SELECT id,room_id,sender_id,body,media_key,kind,view_once,reply_to,client_id,created_at,expires_at
			FROM messages WHERE sender_id=$1 AND client_id=$2`, uid, in.ClientID).
			Scan(&m.ID, &m.RoomID, &m.SenderID, &m.Body, &m.MediaKey, &m.Kind, &m.ViewOnce, &m.ReplyTo, &m.ClientID, &m.CreatedAt, &m.ExpiresAt)
		m.Reactions = json.RawMessage("[]")
		return m, err
	}
	if err != nil {
		return m, err
	}
	m.Reactions = json.RawMessage("[]")

	members := meta.Members
	var others []uuid.UUID
	for _, u := range members {
		if u != uid {
			others = append(others, u)
		}
	}
	s.deliver(members, &frame{T: "msg", U: &uid, D: m}, nil, false)
	title := s.displayName(ctx, uid)
	if meta.Kind != "dm" && meta.Name != "" {
		title += " · " + meta.Name
	}
	body := in.Body
	switch in.Kind {
	case "image":
		body = "Sent a photo"
	case "video":
		body = "Sent a video"
	case "voice":
		body = "Sent a voice message"
	case "snap":
		body = "Sent you a snap"
	case "location":
		body = "Shared a location"
	}
	if r := []rune(body); len(r) > 140 {
		body = string(r[:140]) + "…"
	}
	others = s.unmuted(ctx, in.RoomID, others)
	s.deliver(others, nil, &push.Notification{Title: title, Body: body, Thread: "room:" + in.RoomID.String(), Collapse: "",
		Data: map[string]string{"type": "msg", "room_id": in.RoomID.String(), "message_id": strconv.FormatInt(m.ID, 10)}}, false)
	return m, nil
}

func (s *Server) postMessage(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in messageIn
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.RoomID = room
	if !s.allow("msg:"+userID(r).String(), 120, time.Minute) {
		return tooMany()
	}
	m, err := s.sendMessage(r.Context(), userID(r), in)
	if err != nil {
		return err
	}
	writeJSON(w, 201, m)
	return nil
}

func (s *Server) listMessages(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	if ok, err := s.isRoomMember(r.Context(), room, me); err != nil {
		return err
	} else if !ok {
		return forbidden()
	}
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	if before <= 0 {
		before = 1 << 62
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := s.DB.Query(r.Context(), `SELECT m.id,m.room_id,m.sender_id,m.body,m.media_key,m.kind,m.view_once,
		EXISTS(SELECT 1 FROM message_views v WHERE v.message_id=m.id AND v.user_id=$2),
		m.reply_to,m.created_at,m.expires_at,
		(SELECT coalesce(json_agg(json_build_object('user_id',x.user_id,'emoji',x.emoji)),'[]'::json) FROM message_reactions x WHERE x.message_id=m.id)
		FROM messages m WHERE m.room_id=$1 AND m.id<$3 AND (m.expires_at IS NULL OR m.expires_at>now())
		ORDER BY m.id DESC LIMIT $4`, room, me, before, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []messageDTO{}
	for rows.Next() {
		var m messageDTO
		if err := rows.Scan(&m.ID, &m.RoomID, &m.SenderID, &m.Body, &m.MediaKey, &m.Kind, &m.ViewOnce, &m.Viewed,
			&m.ReplyTo, &m.CreatedAt, &m.ExpiresAt, &m.Reactions); err != nil {
			return err
		}
		if m.ViewOnce && m.Viewed && m.SenderID != me {
			m.MediaKey = nil // already opened: the snap is gone
		}
		out = append(out, m)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

type roomDTO struct {
	ID         uuid.UUID  `json:"id"`
	Kind       string     `json:"kind"`
	Name       string     `json:"name"`
	CircleID   *uuid.UUID `json:"circle_id"`
	Members    []string   `json:"members"`
	Unread     int        `json:"unread"`
	Pinned     bool       `json:"pinned"`
	MutedUntil *time.Time `json:"muted_until"`
	AvatarKey  *string    `json:"avatar_key"`
	LastMsg    *struct {
		ID        int64     `json:"id"`
		SenderID  uuid.UUID `json:"sender_id"`
		Body      string    `json:"body"`
		Kind      string    `json:"kind"`
		CreatedAt time.Time `json:"created_at"`
	} `json:"last_message"`
}

func (s *Server) listRooms(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	rows, err := s.DB.Query(r.Context(), `SELECT r.id,r.kind,r.name,r.circle_id,
		(SELECT array_agg(user_id::text) FROM room_members x WHERE x.room_id=r.id),
		(SELECT count(*) FROM messages m WHERE m.room_id=r.id AND m.id>rm.last_read_id AND m.sender_id<>$1 AND (m.expires_at IS NULL OR m.expires_at>now())),
		lm.id,lm.sender_id,lm.body,lm.kind,lm.created_at, rm.pinned, rm.muted_until, r.avatar_key
		FROM room_members rm JOIN rooms r ON r.id=rm.room_id
		LEFT JOIN LATERAL (SELECT id,sender_id,body,kind,created_at FROM messages
			WHERE room_id=r.id AND (expires_at IS NULL OR expires_at>now()) ORDER BY id DESC LIMIT 1) lm ON true
		WHERE rm.user_id=$1 ORDER BY rm.pinned DESC, COALESCE(lm.created_at, r.created_at) DESC`, me)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []roomDTO{}
	for rows.Next() {
		var d roomDTO
		var lid *int64
		var lsender *uuid.UUID
		var lbody, lkind *string
		var lat *time.Time
		if err := rows.Scan(&d.ID, &d.Kind, &d.Name, &d.CircleID, &d.Members, &d.Unread, &lid, &lsender, &lbody, &lkind, &lat, &d.Pinned, &d.MutedUntil, &d.AvatarKey); err != nil {
			return err
		}
		if lid != nil {
			d.LastMsg = &struct {
				ID        int64     `json:"id"`
				SenderID  uuid.UUID `json:"sender_id"`
				Body      string    `json:"body"`
				Kind      string    `json:"kind"`
				CreatedAt time.Time `json:"created_at"`
			}{*lid, *lsender, *lbody, *lkind, *lat}
		}
		out = append(out, d)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// createRoom makes a 1:1 DM (reused if it exists) or a group. Everyone must share a circle with the creator.
func (s *Server) createRoom(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Kind    string      `json:"kind"`
		Name    string      `json:"name"`
		UserIDs []uuid.UUID `json:"user_ids"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	seen := map[uuid.UUID]bool{me: true}
	var others []uuid.UUID
	for _, u := range in.UserIDs {
		if !seen[u] {
			seen[u] = true
			others = append(others, u)
		}
	}
	switch in.Kind {
	case "dm":
		if len(others) != 1 {
			return bad("a DM needs exactly one other user")
		}
	case "group":
		if len(others) < 1 || len(others) > 49 {
			return bad("a group needs 1-49 other users")
		}
		in.Name = clip(in.Name, 60)
		if in.Name == "" {
			return bad("group name is required")
		}
	default:
		return bad("kind must be dm or group")
	}
	for _, u := range others {
		ok, err := s.connected(r.Context(), me, u)
		if err != nil {
			return err
		}
		if !ok {
			return forbidden()
		}
	}
	if in.Kind == "dm" {
		var existing uuid.UUID
		err := s.DB.QueryRow(r.Context(), `SELECT r.id FROM rooms r
			JOIN room_members a ON a.room_id=r.id AND a.user_id=$1 JOIN room_members b ON b.room_id=r.id AND b.user_id=$2
			WHERE r.kind='dm'`, me, others[0]).Scan(&existing)
		if err == nil {
			writeJSON(w, 200, map[string]any{"id": existing})
			return nil
		}
		if err != pgx.ErrNoRows {
			return err
		}
		in.Name = ""
	}
	room := uuid.New()
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	if _, err := tx.Exec(r.Context(), `INSERT INTO rooms(id,kind,name,created_by) VALUES($1,$2,$3,$4)`, room, in.Kind, in.Name, me); err != nil {
		return err
	}
	for _, u := range append([]uuid.UUID{me}, others...) {
		role := "member"
		if u == me {
			role = "admin"
		}
		if _, err := tx.Exec(r.Context(), `INSERT INTO room_members(room_id,user_id,role) VALUES($1,$2,$3)`, room, u, role); err != nil {
			return err
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	s.deliver(others, &frame{T: "room", U: &me, D: map[string]any{"room_id": room}}, nil, false)
	writeJSON(w, 201, map[string]any{"id": room})
	return nil
}

func (s *Server) markRead(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		MessageID int64 `json:"message_id"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	tag, err := s.DB.Exec(r.Context(), `UPDATE room_members SET last_read_id=GREATEST(last_read_id,$3) WHERE room_id=$1 AND user_id=$2`, room, me, in.MessageID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return forbidden()
	}
	var receipts bool
	if s.DB.QueryRow(r.Context(), `SELECT COALESCE((SELECT read_receipts FROM user_settings WHERE user_id=$1), true)`, me).Scan(&receipts); !receipts {
		w.WriteHeader(204)
		return nil
	}
	members, _ := s.roomMembers(r.Context(), room)
	s.deliver(members, &frame{T: "read", U: &me, D: map[string]any{"room_id": room, "message_id": in.MessageID}}, nil, false)
	w.WriteHeader(204)
	return nil
}

// messageRoom loads a message's room, requiring the caller to be a member.
func (s *Server) messageRoom(r *http.Request) (id int64, room, sender uuid.UUID, err error) {
	id, perr := strconv.ParseInt(r.PathValue("mid"), 10, 64)
	if perr != nil {
		return 0, uuid.Nil, uuid.Nil, bad("bad message id")
	}
	err = s.DB.QueryRow(r.Context(), `SELECT m.room_id,m.sender_id FROM messages m
		JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$2 WHERE m.id=$1`, id, userID(r)).Scan(&room, &sender)
	if err == pgx.ErrNoRows {
		return 0, uuid.Nil, uuid.Nil, notFound()
	}
	return
}

func (s *Server) react(w http.ResponseWriter, r *http.Request) error {
	id, room, _, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	me := userID(r)
	var emoji *string
	if r.Method == http.MethodPut {
		var in struct {
			Emoji string `json:"emoji"`
		}
		if err := decode(w, r, &in); err != nil {
			return err
		}
		if n := utf8.RuneCountInString(in.Emoji); n == 0 || n > 8 {
			return bad("emoji must be 1-8 characters")
		}
		emoji = &in.Emoji
		_, err = s.DB.Exec(r.Context(), `INSERT INTO message_reactions(message_id,user_id,emoji) VALUES($1,$2,$3)
			ON CONFLICT (message_id,user_id) DO UPDATE SET emoji=EXCLUDED.emoji`, id, me, in.Emoji)
	} else {
		_, err = s.DB.Exec(r.Context(), `DELETE FROM message_reactions WHERE message_id=$1 AND user_id=$2`, id, me)
	}
	if err != nil {
		return err
	}
	members, _ := s.roomMembers(r.Context(), room)
	s.deliver(members, &frame{T: "reaction", U: &me, D: map[string]any{"room_id": room, "message_id": id, "emoji": emoji}}, nil, false)
	w.WriteHeader(204)
	return nil
}

func (s *Server) deleteMessage(w http.ResponseWriter, r *http.Request) error {
	id, room, sender, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	if sender != userID(r) {
		return forbidden()
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM messages WHERE id=$1`, id); err != nil {
		return err
	}
	members, _ := s.roomMembers(r.Context(), room)
	me := userID(r)
	s.deliver(members, &frame{T: "msg_deleted", U: &me, D: map[string]any{"room_id": room, "message_id": id}}, nil, false)
	w.WriteHeader(204)
	return nil
}

// markViewed records that the caller opened a message; for view-once snaps this ends access to the media.
func (s *Server) markViewed(w http.ResponseWriter, r *http.Request) error {
	id, room, sender, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if me != sender {
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO message_views(message_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, id, me); err != nil {
			return err
		}
		s.deliver([]uuid.UUID{sender}, &frame{T: "viewed", U: &me, D: map[string]any{"room_id": room, "message_id": id}}, nil, false)
	}
	w.WriteHeader(204)
	return nil
}

// roomMeta is a room's kind, name and member list, fetched in one query.
type roomMeta struct {
	Kind, Name string
	Members    []uuid.UUID
}

func (m roomMeta) has(u uuid.UUID) bool {
	for _, x := range m.Members {
		if x == u {
			return true
		}
	}
	return false
}

func (s *Server) roomInfo(ctx context.Context, room uuid.UUID) (roomMeta, error) {
	var m roomMeta
	var ids []string
	err := s.DB.QueryRow(ctx, `SELECT r.kind, r.name, array_agg(rm.user_id::text) FROM rooms r
		JOIN room_members rm ON rm.room_id=r.id WHERE r.id=$1 GROUP BY r.id`, room).Scan(&m.Kind, &m.Name, &ids)
	if err == pgx.ErrNoRows {
		return m, forbidden()
	}
	if err != nil {
		return m, err
	}
	for _, x := range ids {
		if u, err := uuid.Parse(x); err == nil {
			m.Members = append(m.Members, u)
		}
	}
	return m, nil
}
