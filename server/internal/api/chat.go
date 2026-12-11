package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"within/server/internal/push"
)

const (
	maxBody          = 4000
	maxMeta          = 12 << 10
	maxSealedMeta    = 128 << 10 // an encrypted envelope grows with the number of phones in the chat
	maxExpirySeconds = 90 * 24 * 3600
	maxGroupSize     = 256
	syncPageSize     = 200
	firstSyncSize    = 40
)

type messageIn struct {
	RoomID       uuid.UUID       `json:"room_id"`
	Body         string          `json:"body"`
	Kind         string          `json:"kind"`
	MediaKey     *string         `json:"media_key"`
	ViewOnce     bool            `json:"view_once"`
	ReplyTo      *int64          `json:"reply_to"`
	ClientID     *string         `json:"client_id"`
	ExpiresIn    int             `json:"expires_in"` // seconds, 0 = the chat's setting
	TopicID      *uuid.UUID      `json:"topic_id"`
	Mentions     []uuid.UUID     `json:"mentions"`
	MentionRoles []uuid.UUID     `json:"mention_roles"`
	MentionAll   bool            `json:"mention_all"`
	Meta         json.RawMessage `json:"meta"`

	// Set only by the server itself (forwarding and broadcast), never decoded from a request.
	forwarded bool
	broadcast bool
	scheduled bool // encrypted when it was scheduled; phones may have changed since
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
	EditedAt  *time.Time      `json:"edited_at"`
	Deleted   bool            `json:"deleted"`
	Forwarded bool            `json:"forwarded"`
	TopicID   *uuid.UUID      `json:"topic_id"`
	Mentions  []string        `json:"mentions"`
	Meta      json.RawMessage `json:"meta"`
	Rev       int64           `json:"rev"`
	Reactions json.RawMessage `json:"reactions"`
	Votes     json.RawMessage `json:"votes"`
}

// stickerName keeps sticker references to plain identifiers: the app builds addresses from them.
var stickerName = regexp.MustCompile(`^[A-Za-z0-9_]{1,80}$`) // GIPHY ids use both cases

var mediaKinds = map[string]bool{"image": true, "video": true, "voice": true, "snap": true, "file": true}

// selectMessages reads messages as one viewer sees them. $1 is always the viewer.
// "viewed" is what the viewer opened or played; for the sender of a snap or voice message it is whether someone else
// did, and for voice only people who let the sender know that they played it count.
var selectMessages = `SELECT m.id,m.room_id,m.sender_id,m.body,m.media_key,m.kind,m.view_once,
	EXISTS(SELECT 1 FROM message_views v WHERE v.message_id=m.id AND (v.user_id=$1 OR (m.sender_id=$1
		AND (m.kind='snap' OR (m.kind='voice' AND ` + privacySQL("v.user_id", "$1::uuid", "voice_played", "'everyone'") + `))))),
	m.reply_to,m.client_id,m.created_at,m.expires_at,m.edited_at,m.deleted_at IS NOT NULL,m.forwarded,m.topic_id,m.mentions::text[],m.meta,m.rev,
	(SELECT coalesce(json_agg(json_build_object('user_id',x.user_id,'emoji',x.emoji)),'[]'::json) FROM message_reactions x WHERE x.message_id=m.id),
	(SELECT coalesce(json_agg(json_build_object('user_id',p.user_id,'option',p.option)),'[]'::json) FROM poll_votes p WHERE p.message_id=m.id)
	FROM messages m `

const notHidden = ` AND NOT EXISTS(SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=$1)
	AND (m.expires_at IS NULL OR m.expires_at>now()) `

func (s *Server) queryMessages(ctx context.Context, viewer uuid.UUID, tail string, args ...any) ([]messageDTO, error) {
	rows, err := s.DB.Query(ctx, selectMessages+tail, append([]any{viewer}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []messageDTO{}
	for rows.Next() {
		var m messageDTO
		if err := rows.Scan(&m.ID, &m.RoomID, &m.SenderID, &m.Body, &m.MediaKey, &m.Kind, &m.ViewOnce, &m.Viewed,
			&m.ReplyTo, &m.ClientID, &m.CreatedAt, &m.ExpiresAt, &m.EditedAt, &m.Deleted, &m.Forwarded, &m.TopicID,
			&m.Mentions, &m.Meta, &m.Rev, &m.Reactions, &m.Votes); err != nil {
			return nil, err
		}
		if m.ViewOnce && m.Viewed && m.SenderID != viewer {
			m.MediaKey = nil // already opened: the snap is gone
		}
		if m.SenderID != viewer {
			m.ClientID = nil
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Server) loadMessage(ctx context.Context, viewer uuid.UUID, id int64) (messageDTO, error) {
	l, err := s.queryMessages(ctx, viewer, `WHERE m.id=$2`, id)
	if err != nil {
		return messageDTO{}, err
	}
	if len(l) == 0 {
		return messageDTO{}, notFound()
	}
	return l[0], nil
}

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
	return pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
}

// roomMeta is what sending needs to know about a room, fetched in one query.
type roomMeta struct {
	Kind, Name, SendPolicy, MentionAll string
	SlowSeconds, DisappearSeconds      int
	Members                            []uuid.UUID
	Admins                             []uuid.UUID
}

func (m roomMeta) has(u uuid.UUID) bool     { return slices.Contains(m.Members, u) }
func (m roomMeta) isAdmin(u uuid.UUID) bool { return slices.Contains(m.Admins, u) }
func (m roomMeta) others(u uuid.UUID) []uuid.UUID {
	return slices.DeleteFunc(slices.Clone(m.Members), func(x uuid.UUID) bool { return x == u })
}

func (s *Server) roomInfo(ctx context.Context, room uuid.UUID) (roomMeta, error) {
	var m roomMeta
	var all, admins []string
	err := s.DB.QueryRow(ctx, `SELECT r.kind, r.name, r.send_policy, r.mention_all, r.slow_seconds, r.disappear_seconds,
		array_agg(rm.user_id::text), COALESCE(array_agg(rm.user_id::text) FILTER (WHERE rm.role='admin'), '{}')
		FROM rooms r JOIN room_members rm ON rm.room_id=r.id WHERE r.id=$1 GROUP BY r.id`, room).
		Scan(&m.Kind, &m.Name, &m.SendPolicy, &m.MentionAll, &m.SlowSeconds, &m.DisappearSeconds, &all, &admins)
	if err == pgx.ErrNoRows {
		return m, forbidden()
	}
	if err != nil {
		return m, err
	}
	m.Members, m.Admins = parseIDs(all), parseIDs(admins)
	return m, nil
}

// bump advances a room's revision inside tx and returns the new value.
func bump(ctx context.Context, tx pgx.Tx, room uuid.UUID) (rev int64, err error) {
	err = tx.QueryRow(ctx, `UPDATE rooms SET rev=rev+1 WHERE id=$1 RETURNING rev`, room).Scan(&rev)
	return
}

// changeMessage runs fn and stamps the message with a new room revision, so every device picks the change up.
func (s *Server) changeMessage(ctx context.Context, room uuid.UUID, id int64, fn func(pgx.Tx) error) error {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	rev, err := bump(ctx, tx, room)
	if err != nil {
		return err
	}
	if fn != nil {
		if err := fn(tx); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE messages SET rev=$2 WHERE id=$1`, id, rev); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// announceChange sends the current state of a message to everyone in its room.
func (s *Server) announceChange(ctx context.Context, room uuid.UUID, id int64, actor uuid.UUID) {
	members, err := s.roomMembers(ctx, room)
	if err != nil {
		return
	}
	m, err := s.loadMessage(ctx, uuid.Nil, id)
	if err != nil {
		return
	}
	m.ClientID = nil
	s.deliver(members, &frame{T: "msg_changed", U: &actor, D: m}, nil, false)
}

type messageMeta struct {
	W        int             `json:"w,omitempty"`
	H        int             `json:"h,omitempty"`
	Duration float64         `json:"duration,omitempty"`
	Waveform []int           `json:"waveform,omitempty"`
	Thumb    string          `json:"thumb,omitempty"` // tiny base64 preview
	Name     string          `json:"name,omitempty"`
	Size     int64           `json:"size,omitempty"`
	Mime     string          `json:"mime,omitempty"`
	Sticker  *stickerRef     `json:"sticker,omitempty"`
	URL      string          `json:"url,omitempty"` // GIF
	Poll     *pollSpec       `json:"poll,omitempty"`
	Contact  *contactRef     `json:"contact,omitempty"`
	Link     *linkPreview    `json:"link,omitempty"`
	Reply    *replySnippet   `json:"reply,omitempty"`
	System   json.RawMessage `json:"system,omitempty"`
	Call     json.RawMessage `json:"call,omitempty"`
	Silent   bool            `json:"silent,omitempty"`
	Bcast    bool            `json:"broadcast,omitempty"`
	// An end-to-end encrypted message: everything private is inside Enc, which the server cannot open.
	Enc       json.RawMessage `json:"enc,omitempty"`
	PollCount int             `json:"poll_count,omitempty"`
	PollMulti bool            `json:"poll_multi,omitempty"`
	Live      *liveSpec       `json:"live,omitempty"`
}

type stickerRef struct {
	Pack string `json:"pack"`
	ID   string `json:"id"`
}
type pollSpec struct {
	Question string   `json:"question"`
	Options  []string `json:"options"`
	Multi    bool     `json:"multi"`
}
type contactRef struct {
	UserID uuid.UUID `json:"user_id"`
	Name   string    `json:"name"`
}
type linkPreview struct {
	URL   string `json:"url"`
	Title string `json:"title"`
	Text  string `json:"text,omitempty"`
}
type replySnippet struct {
	SenderID uuid.UUID `json:"sender_id"`
	Body     string    `json:"body"`
	Kind     string    `json:"kind"`
}

func httpsURL(raw string, hosts ...string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || len(raw) > 600 {
		return false
	}
	if len(hosts) == 0 {
		return true
	}
	return slices.ContainsFunc(hosts, func(h string) bool { return u.Host == h || strings.HasSuffix(u.Host, "."+h) })
}

// validate checks what a client sent and returns the parts of its meta the server keeps.
func (in *messageIn) validate(uid uuid.UUID) (messageMeta, error) {
	var meta messageMeta
	if in.Kind == "" {
		in.Kind = "text"
	}
	if utf8.RuneCountInString(in.Body) > maxBody {
		return meta, bad("message too long")
	}
	if len(in.Meta) > maxSealedMeta {
		return meta, bad("message details are too large")
	}
	if len(in.Meta) > 0 && string(in.Meta) != "null" {
		if err := json.Unmarshal(in.Meta, &meta); err != nil {
			return meta, bad("bad message details")
		}
	}
	if len(meta.Enc) == 0 && len(in.Meta) > maxMeta {
		return meta, bad("message details are too large")
	}
	// Only the server writes these.
	meta.Reply, meta.System, meta.Call, meta.Bcast = nil, nil, nil, in.broadcast
	if len(meta.Waveform) > 64 {
		meta.Waveform = meta.Waveform[:64]
	}
	meta.Name = clip(meta.Name, 160)
	if meta.Link != nil {
		if !httpsURL(meta.Link.URL) {
			meta.Link = nil
		} else {
			meta.Link.Title, meta.Link.Text = clip(meta.Link.Title, 200), clip(meta.Link.Text, 300)
		}
	}
	ownMedia := func() error {
		if in.MediaKey == nil || (!in.forwarded && !ownsKey(uid, *in.MediaKey)) {
			return bad("media_key must be one of your uploads")
		}
		return nil
	}
	if len(meta.Enc) > 0 {
		return in.validateSealed(uid, meta)
	}
	meta.PollCount, meta.PollMulti = 0, false
	if err := in.checkLive(&meta); err != nil {
		return meta, err
	}
	switch {
	case in.Kind == "text":
		if strings.TrimSpace(in.Body) == "" {
			return meta, bad("message is empty")
		}
		in.MediaKey, in.ViewOnce = nil, false
	case in.Kind == "location":
		in.MediaKey, in.ViewOnce = nil, false
	case mediaKinds[in.Kind]:
		if err := ownMedia(); err != nil {
			return meta, err
		}
	case in.Kind == "sticker":
		in.ViewOnce = false
		if meta.Sticker != nil {
			in.MediaKey = nil
			meta.Sticker.Pack, meta.Sticker.ID = clip(meta.Sticker.Pack, 40), clip(meta.Sticker.ID, 80)
		} else if err := ownMedia(); err != nil {
			// a saved sticker someone else made travels by forwarding
			return meta, err
		}
	case in.Kind == "gif":
		in.ViewOnce = false
		if meta.URL != "" {
			if !httpsURL(meta.URL, "giphy.com") {
				return meta, bad("that GIF address is not supported")
			}
			in.MediaKey = nil
		} else if err := ownMedia(); err != nil {
			return meta, err
		}
	case in.Kind == "poll":
		p := meta.Poll
		if p == nil {
			return meta, bad("a poll needs a question and options")
		}
		p.Question = clip(p.Question, 200)
		var opts []string
		for _, o := range p.Options {
			if o = clip(o, 100); o != "" && !slices.Contains(opts, o) {
				opts = append(opts, o)
			}
		}
		if p.Question == "" || len(opts) < 2 || len(opts) > 12 {
			return meta, bad("a poll needs a question and 2-12 different options")
		}
		p.Options = opts
		in.MediaKey, in.ViewOnce = nil, false
	case in.Kind == "contact":
		if meta.Contact == nil {
			return meta, bad("choose a contact to share")
		}
		meta.Contact.Name = clip(meta.Contact.Name, 80)
		in.MediaKey, in.ViewOnce = nil, false
	default:
		return meta, bad("unknown message kind")
	}
	// A remote address is only ever a GIPHY GIF: anything else would make recipients' phones call a stranger's server.
	if in.Kind != "gif" {
		meta.URL = ""
	}
	if meta.Sticker != nil && (in.Kind != "sticker" || !stickerName.MatchString(meta.Sticker.Pack) || !stickerName.MatchString(meta.Sticker.ID)) {
		return meta, bad("unknown sticker")
	}
	if in.ClientID != nil && len(*in.ClientID) > 100 {
		return meta, bad("client_id too long")
	}
	if in.ExpiresIn < 0 || in.ExpiresIn > maxExpirySeconds {
		return meta, bad("expires_in must be 0-7776000 seconds")
	}
	return meta, nil
}

// checkLive turns the requested duration of a live location into the moment it ends.
func (in *messageIn) checkLive(meta *messageMeta) error {
	if meta.Live == nil {
		return nil
	}
	if in.Kind != "location" || in.scheduled || in.broadcast || in.forwarded || !meta.Live.valid() {
		return bad("live location can be shared for 15 minutes, 1 hour or 8 hours")
	}
	until := time.Now().Add(time.Duration(meta.Live.Minutes) * time.Minute).UTC()
	meta.Live = &liveSpec{Minutes: meta.Live.Minutes, Until: &until}
	return nil
}

// validateSealed checks the little the server is allowed to know about an encrypted message.
func (in *messageIn) validateSealed(uid uuid.UUID, meta messageMeta) (messageMeta, error) {
	clean := messageMeta{Enc: meta.Enc, Silent: meta.Silent, Bcast: in.broadcast, Live: meta.Live}
	if err := in.checkLive(&clean); err != nil {
		return clean, err
	}
	if in.Body != "" {
		return clean, bad("an encrypted message carries no readable text")
	}
	switch {
	case mediaKinds[in.Kind]:
		if in.MediaKey == nil || !ownsKey(uid, *in.MediaKey) {
			return clean, bad("media_key must be one of your uploads")
		}
	case in.Kind == "poll":
		if meta.PollCount < 2 || meta.PollCount > 12 {
			return clean, bad("a poll needs 2-12 options")
		}
		clean.PollCount, clean.PollMulti = meta.PollCount, meta.PollMulti
		in.MediaKey, in.ViewOnce = nil, false
	case in.Kind == "text" || in.Kind == "location" || in.Kind == "contact":
		in.MediaKey, in.ViewOnce = nil, false
	case in.Kind == "sticker" || in.Kind == "gif":
		in.ViewOnce = false
		if in.MediaKey != nil && !ownsKey(uid, *in.MediaKey) {
			return clean, bad("media_key must be one of your uploads")
		}
	default:
		return clean, bad("unknown message kind")
	}
	if in.ClientID != nil && len(*in.ClientID) > 100 {
		return clean, bad("client_id too long")
	}
	if in.ExpiresIn < 0 || in.ExpiresIn > maxExpirySeconds {
		return clean, bad("expires_in must be 0-7776000 seconds")
	}
	return clean, nil
}

// resolveMentions turns the people, roles and "everyone" a sender named into members of the room.
func (s *Server) resolveMentions(ctx context.Context, room, uid uuid.UUID, meta roomMeta, in messageIn) ([]uuid.UUID, error) {
	var out []uuid.UUID
	add := func(u uuid.UUID) {
		if u != uid && meta.has(u) && !slices.Contains(out, u) {
			out = append(out, u)
		}
	}
	if in.MentionAll {
		if meta.MentionAll == "admins" && !meta.isAdmin(uid) {
			return nil, bad("only admins can mention everyone here")
		}
		for _, u := range meta.Members {
			add(u)
		}
		return out, nil
	}
	for _, u := range in.Mentions {
		add(u)
	}
	if len(in.MentionRoles) > 0 {
		rows, err := s.DB.Query(ctx, `SELECT user_id FROM room_members WHERE room_id=$1 AND role_ids && $2::uuid[]`, room, ids(in.MentionRoles))
		if err != nil {
			return nil, err
		}
		tagged, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
		if err != nil {
			return nil, err
		}
		for _, u := range tagged {
			add(u)
		}
	}
	return out, nil
}

// sendMessage validates and stores a message, then fans it out. Retries with the same client_id return the original.
func (s *Server) sendMessage(ctx context.Context, uid uuid.UUID, in messageIn) (messageDTO, error) {
	var none messageDTO
	defer func(t time.Time) { mSend.Observe(time.Since(t).Seconds()) }(time.Now())
	room, err := s.roomInfo(ctx, in.RoomID)
	if err != nil {
		return none, err
	}
	if !room.has(uid) {
		return none, forbidden()
	}
	if in.ClientID != nil { // a retry: answer with what was stored, before any rule that could now refuse it
		var id int64
		// scoped to this chat: a client_id reused elsewhere must not read a chat the sender may have left
		err := s.DB.QueryRow(ctx, `SELECT id FROM messages WHERE sender_id=$1 AND client_id=$2 AND room_id=$3`, uid, *in.ClientID, in.RoomID).Scan(&id)
		if err == nil {
			return s.loadMessage(ctx, uid, id)
		}
		if err != pgx.ErrNoRows {
			return none, err
		}
	}
	meta, err := in.validate(uid)
	if err != nil {
		return none, err
	}
	if room.Kind == "dm" {
		for _, o := range room.others(uid) {
			if b, _ := s.blockedBetween(ctx, uid, o); b {
				return none, forbidden()
			}
			if !s.allows(ctx, o, uid, "message_me") {
				return none, &httpErr{403, "this person is not accepting messages from you"}
			}
		}
	}
	if len(meta.Enc) > 0 && !in.scheduled {
		if err := s.coversRoom(ctx, in.RoomID, meta.Enc); err != nil {
			return none, err
		}
	}
	admin := room.isAdmin(uid)
	if room.Kind == "group" && room.SendPolicy == "admins" && !admin {
		return none, &httpErr{403, "only admins can send messages here"}
	}
	if in.TopicID != nil {
		var adminOnly bool
		if err := s.DB.QueryRow(ctx, `SELECT admin_only FROM room_topics WHERE id=$1 AND room_id=$2`, *in.TopicID, in.RoomID).Scan(&adminOnly); err != nil {
			return none, bad("that topic is not in this group")
		}
		if adminOnly && !admin {
			return none, &httpErr{403, "only admins can post in this topic"}
		}
	}
	mentions, err := s.resolveMentions(ctx, in.RoomID, uid, room, in)
	if err != nil {
		return none, err
	}
	if in.ReplyTo != nil {
		var r replySnippet
		var body string
		var disappears bool
		// only something the sender can still see may be quoted
		err := s.DB.QueryRow(ctx, `SELECT m.sender_id, m.body, m.kind, m.expires_at IS NOT NULL OR m.view_once FROM messages m
			WHERE m.id=$2 AND m.room_id=$3 AND m.deleted_at IS NULL`+notHidden+`
			AND m.id > (SELECT cleared_id FROM room_members WHERE room_id=$3 AND user_id=$1)`, uid, *in.ReplyTo, in.RoomID).
			Scan(&r.SenderID, &body, &r.Kind, &disappears)
		if err != nil {
			return none, bad("reply_to is not in this room")
		}
		if !disappears { // a quote must not outlive a disappearing message
			r.Body = clip(body, 140)
		}
		meta.Reply = &r
	}
	if room.SlowSeconds > 0 && !admin {
		rc, cancel := rctx()
		first, err := s.Redis.SetNX(rc, "slow:"+in.RoomID.String()+":"+uid.String(), 1, time.Duration(room.SlowSeconds)*time.Second).Result()
		cancel()
		if err == nil && !first {
			return none, &httpErr{429, "slow mode is on, wait a moment"}
		}
	}
	ttl := in.ExpiresIn
	if ttl == 0 {
		ttl = room.DisappearSeconds
	}
	var exp *time.Time
	if ttl > 0 {
		t := time.Now().Add(time.Duration(ttl) * time.Second)
		exp = &t
	}
	metaJSON, err := json.Marshal(meta)
	if err != nil {
		return none, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return none, err
	}
	defer tx.Rollback(ctx)
	rev, err := bump(ctx, tx, in.RoomID)
	if err != nil {
		return none, err
	}
	var id int64
	err = tx.QueryRow(ctx, `INSERT INTO messages(room_id,sender_id,body,media_key,kind,view_once,reply_to,client_id,expires_at,meta,forwarded,topic_id,mentions,rev)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::uuid[],$14) ON CONFLICT (sender_id,client_id) DO NOTHING RETURNING id`,
		in.RoomID, uid, in.Body, in.MediaKey, in.Kind, in.ViewOnce, in.ReplyTo, in.ClientID, exp, string(metaJSON), in.forwarded, in.TopicID, ids(mentions), rev).Scan(&id)
	var pe *pgconn.PgError
	switch {
	case errors.As(err, &pe) && pe.Code == "23505" && strings.Contains(pe.ConstraintName, "media_key"):
		return none, bad("that upload is already attached to a message")
	case err == pgx.ErrNoRows: // two retries raced: return the stored one, do not re-deliver
		tx.Rollback(ctx)
		err := s.DB.QueryRow(ctx, `SELECT id FROM messages WHERE sender_id=$1 AND client_id=$2 AND room_id=$3`, uid, in.ClientID, in.RoomID).Scan(&id)
		if err == pgx.ErrNoRows {
			return none, bad("client_id was already used in another chat")
		}
		if err != nil {
			return none, err
		}
		return s.loadMessage(ctx, uid, id)
	case err != nil:
		return none, err
	}
	if _, err := tx.Exec(ctx, `UPDATE room_members SET last_read_id=GREATEST(last_read_id,$3), last_delivered_id=GREATEST(last_delivered_id,$3), marked_unread=false
		WHERE room_id=$1 AND user_id=$2`, in.RoomID, uid, id); err != nil {
		return none, err
	}
	if _, err := tx.Exec(ctx, `UPDATE room_members rm SET archived=false WHERE rm.room_id=$1 AND rm.archived AND rm.user_id<>$2
		AND EXISTS(SELECT 1 FROM user_settings us WHERE us.user_id=rm.user_id AND us.chat_prefs->>'keep_archived'='false')`, in.RoomID, uid); err != nil {
		return none, err
	}
	if err := tx.Commit(ctx); err != nil {
		return none, err
	}
	if meta.Live != nil {
		if err := s.startLive(ctx, id, in.RoomID, uid, *meta.Live.Until); err != nil {
			return none, err
		}
	}
	m, err := s.loadMessage(ctx, uid, id)
	if err != nil {
		return none, err
	}
	// Everyone gets the same message; only the sender's own devices keep the client_id they use to match it up.
	shared := m
	shared.ClientID = nil
	s.deliver(room.others(uid), &frame{T: "msg", U: &uid, D: shared}, nil, false)
	s.deliver([]uuid.UUID{uid}, &frame{T: "msg", U: &uid, D: m}, nil, false)
	if !meta.Silent {
		s.pushMessage(ctx, room, m, mentions)
	}
	return m, nil
}

// previewText is the one-line summary of a message used in notifications.
func previewText(kind, body string, meta json.RawMessage) string {
	var mm messageMeta
	_ = json.Unmarshal(meta, &mm)
	text := body
	if len(mm.Enc) > 0 && (kind == "text" || kind == "poll") {
		return "New message" // the server cannot read it, so the notification cannot show it
	}
	switch kind {
	case "image":
		text = "📷 Photo"
	case "video":
		text = "🎥 Video"
	case "voice":
		text = "🎤 Voice message"
	case "snap":
		text = "Sent you a snap"
	case "location":
		text = "📍 Location"
	case "sticker":
		text = "Sticker"
	case "gif":
		text = "GIF"
	case "file":
		text = "📄 " + mm.Name
	case "poll":
		if mm.Poll != nil {
			text = "📊 " + mm.Poll.Question
		}
	case "contact":
		text = "👤 Contact"
	}
	if kind != "text" && kind != "location" && body != "" && (kind == "image" || kind == "video") {
		text += " · " + body
	}
	if r := []rune(text); len(r) > 140 {
		text = string(r[:140]) + "…"
	}
	return text
}

// pushMessage notifies each member the way they asked to be notified for this chat.
func (s *Server) pushMessage(ctx context.Context, room roomMeta, m messageDTO, mentions []uuid.UUID) {
	rows, err := s.DB.Query(ctx, `SELECT rm.user_id, COALESCE(rm.muted_until > now(), false), rm.mentions_only, rm.preview, rm.hidden,
		COALESCE(us.chat_prefs->>'notification_content','full'), COALESCE(us.chat_prefs->>'mentions_override_mute','true')='true'
		FROM room_members rm LEFT JOIN user_settings us ON us.user_id=rm.user_id WHERE rm.room_id=$1 AND rm.user_id<>$2`, m.RoomID, m.SenderID)
	if err != nil {
		return
	}
	type variant struct {
		level     string
		mentioned bool
	}
	groups := map[variant][]uuid.UUID{}
	for rows.Next() {
		var u uuid.UUID
		var muted, mentionsOnly, hidden, override bool
		var preview, content string
		if rows.Scan(&u, &muted, &mentionsOnly, &preview, &hidden, &content, &override) != nil {
			continue
		}
		mentioned := slices.Contains(mentions, u)
		if (muted && !(mentioned && override)) || (mentionsOnly && !mentioned) {
			continue
		}
		level := "full"
		switch {
		case hidden || preview == "none" || content == "hidden":
			level = "hidden"
		case preview == "name" || content == "name":
			level = "name"
		}
		v := variant{level, mentioned && level != "hidden"}
		groups[v] = append(groups[v], u)
	}
	rows.Close()
	if len(groups) == 0 {
		return
	}
	sender := s.displayName(ctx, m.SenderID)
	title := sender
	if room.Kind != "dm" && room.Name != "" {
		title += " · " + room.Name
	}
	for v, users := range groups {
		n := &push.Notification{Title: title, Body: previewText(m.Kind, m.Body, m.Meta), Thread: "room:" + m.RoomID.String(),
			Data: map[string]string{"type": "msg", "room_id": m.RoomID.String(), "message_id": strconv.FormatInt(m.ID, 10)}}
		switch v.level {
		case "name":
			n.Body = "New message"
		case "hidden":
			n.Title, n.Body = "Within", "New message"
		}
		if v.mentioned {
			n.Subtitle = "Mentioned you"
		}
		if isSealed(m.Meta) {
			n.Category = "private" // no quick-reply button: a reply typed there could not be encrypted
		}
		s.deliver(users, nil, n, false)
	}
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

// listMessages pages backwards through a chat (older history than the device holds).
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
	out, err := s.queryMessages(r.Context(), me, `WHERE m.room_id=$2 AND m.id<$3
		AND m.id > (SELECT cleared_id FROM room_members WHERE room_id=$2 AND user_id=$1)`+notHidden+`ORDER BY m.id DESC LIMIT $4`, room, before, limit)
	if err != nil {
		return err
	}
	writeJSON(w, 200, out)
	return nil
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

// listRooms is the simple chat list (Siri, widgets and older app versions). The app itself uses /v1/chat/sync.
func (s *Server) listRooms(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	rows, err := s.DB.Query(r.Context(), `SELECT r.id,r.kind,r.name,r.circle_id,
		(SELECT array_agg(user_id::text) FROM room_members x WHERE x.room_id=r.id),
		(SELECT count(*) FROM messages m WHERE m.room_id=r.id AND m.id>rm.last_read_id AND m.sender_id<>$1 AND m.deleted_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>now())),
		lm.id,lm.sender_id,lm.body,lm.kind,lm.created_at, rm.pinned, rm.muted_until, r.avatar_key
		FROM room_members rm JOIN rooms r ON r.id=rm.room_id
		LEFT JOIN LATERAL (SELECT id,sender_id,body,kind,created_at FROM messages
			WHERE room_id=r.id AND id>rm.cleared_id AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at>now()) ORDER BY id DESC LIMIT 1) lm ON true
		WHERE rm.user_id=$1 AND NOT rm.hidden ORDER BY rm.pinned DESC, COALESCE(lm.created_at, r.created_at) DESC`, me)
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

// markDelivered records that a device has stored everything up to id and tells the people allowed to know.
func (s *Server) markDelivered(ctx context.Context, uid, room uuid.UUID, id int64) error {
	var now int64
	err := s.DB.QueryRow(ctx, `UPDATE room_members SET last_delivered_id=$3 WHERE room_id=$1 AND user_id=$2 AND last_delivered_id<$3
		AND EXISTS(SELECT 1 FROM messages WHERE id=$3 AND room_id=$1) RETURNING last_delivered_id`, room, uid, id).Scan(&now)
	if err == pgx.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	members, err := s.roomMembers(ctx, room)
	if err != nil {
		return err
	}
	s.deliver(s.permitted(ctx, uid, "delivered_receipts", members), &frame{T: "delivered", U: &uid, D: map[string]any{"room_id": room, "message_id": now}}, nil, false)
	return nil
}

func (s *Server) postDelivered(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Rooms map[uuid.UUID]int64 `json:"rooms"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if len(in.Rooms) > 200 {
		return bad("too many chats at once")
	}
	for room, id := range in.Rooms {
		if err := s.markDelivered(r.Context(), userID(r), room, id); err != nil {
			return err
		}
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) markRead(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		MessageID int64 `json:"message_id"`
		Quiet     bool  `json:"quiet"` // clear my unread badge without telling the sender
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	tag, err := s.DB.Exec(r.Context(), `UPDATE room_members SET last_read_id=GREATEST(last_read_id,$3),
		last_delivered_id=GREATEST(last_delivered_id,$3), marked_unread=false WHERE room_id=$1 AND user_id=$2`, room, me, in.MessageID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return forbidden()
	}
	audience := []uuid.UUID{me}
	if !in.Quiet {
		members, err := s.roomMembers(r.Context(), room)
		if err != nil {
			return err
		}
		audience = s.permitted(r.Context(), me, "read_receipts", members)
	}
	s.deliver(audience, &frame{T: "read", U: &me, D: map[string]any{"room_id": room, "message_id": in.MessageID}}, nil, false)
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
		JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$2 WHERE m.id=$1 AND m.deleted_at IS NULL`, id, userID(r)).Scan(&room, &sender)
	if err == pgx.ErrNoRows {
		return 0, uuid.Nil, uuid.Nil, notFound()
	}
	return
}

func (s *Server) react(w http.ResponseWriter, r *http.Request) error {
	id, room, sender, err := s.messageRoom(r)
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
		// family emoji with skin tones are long: allow a whole grapheme cluster, not just a few runes
		if n := utf8.RuneCountInString(in.Emoji); n == 0 || n > 16 || len(in.Emoji) > 64 {
			return bad("send one emoji")
		}
		emoji = &in.Emoji
	}
	err = s.changeMessage(r.Context(), room, id, func(tx pgx.Tx) error {
		if emoji == nil {
			_, err := tx.Exec(r.Context(), `DELETE FROM message_reactions WHERE message_id=$1 AND user_id=$2`, id, me)
			return err
		}
		_, err := tx.Exec(r.Context(), `INSERT INTO message_reactions(message_id,user_id,emoji) VALUES($1,$2,$3)
			ON CONFLICT (message_id,user_id) DO UPDATE SET emoji=EXCLUDED.emoji`, id, me, *emoji)
		return err
	})
	if err != nil {
		return err
	}
	members, _ := s.roomMembers(r.Context(), room)
	s.deliver(members, &frame{T: "reaction", U: &me, D: map[string]any{"room_id": room, "message_id": id, "emoji": emoji}}, nil, false)
	s.announceChange(r.Context(), room, id, me)
	if emoji != nil && sender != me {
		muted := len(s.unmuted(r.Context(), room, []uuid.UUID{sender})) == 0
		if !muted {
			s.deliver([]uuid.UUID{sender}, nil, &push.Notification{Title: s.displayName(r.Context(), me), Body: "Reacted " + *emoji + " to your message",
				Thread: "room:" + room.String(), Collapse: "react:" + strconv.FormatInt(id, 10),
				Data: map[string]string{"type": "reaction", "room_id": room.String(), "message_id": strconv.FormatInt(id, 10)}}, false)
		}
	}
	w.WriteHeader(204)
	return nil
}

// deleteMessage removes a message for everyone (its sender, or a group admin), or with ?for=me only from the
// caller's own devices.
func (s *Server) deleteMessage(w http.ResponseWriter, r *http.Request) error {
	id, room, sender, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if r.URL.Query().Get("for") == "me" {
		if sender == me {
			s.endLive(r.Context(), id) // removing your own share must not leave it running where you cannot see it
		}
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO message_hidden(user_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, me, id); err != nil {
			return err
		}
		s.deliver([]uuid.UUID{me}, &frame{T: "msg_hidden", U: &me, D: map[string]any{"room_id": room, "message_id": id}}, nil, false)
		w.WriteHeader(204)
		return nil
	}
	if sender != me {
		kind, role, err := s.roomRole(r, room)
		if err != nil {
			return err
		}
		if kind != "group" || role != "admin" {
			return forbidden()
		}
	}
	s.endLive(r.Context(), id)
	err = s.changeMessage(r.Context(), room, id, func(tx pgx.Tx) error {
		ctx := r.Context()
		for _, q := range []string{
			`UPDATE messages SET body='', media_key=NULL, meta='{}', mentions='{}', deleted_at=now() WHERE id=$1`,
			`DELETE FROM message_reactions WHERE message_id=$1`,
			`DELETE FROM poll_votes WHERE message_id=$1`,
			`DELETE FROM room_pins WHERE message_id=$1`,
			`DELETE FROM message_stars WHERE message_id=$1`,
			// replies quoted the deleted text: take the quote out of them too
			`UPDATE messages SET meta = meta - 'reply', rev=(SELECT rev FROM rooms WHERE id=messages.room_id) WHERE reply_to=$1`,
		} {
			if _, err := tx.Exec(ctx, q, id); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	members, _ := s.roomMembers(r.Context(), room)
	s.deliver(members, &frame{T: "msg_deleted", U: &me, D: map[string]any{"room_id": room, "message_id": id}}, nil, false)
	s.announceChange(r.Context(), room, id, me)
	w.WriteHeader(204)
	return nil
}

func (s *Server) editMessage(w http.ResponseWriter, r *http.Request) error {
	id, room, sender, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if sender != me {
		return forbidden()
	}
	var in struct {
		Body string          `json:"body"`
		Enc  json.RawMessage `json:"enc"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if len(in.Enc) > 0 {
		if len(in.Enc) > maxSealedMeta || in.Body != "" {
			return bad("bad encrypted message")
		}
		if err := s.coversRoom(r.Context(), room, in.Enc); err != nil {
			return err
		}
	} else if n := utf8.RuneCountInString(in.Body); n > maxBody || strings.TrimSpace(in.Body) == "" {
		return bad("body must be 1-4000 characters")
	}
	var wasSealed bool
	if err := s.DB.QueryRow(r.Context(), `SELECT meta ? 'enc' FROM messages WHERE id=$1`, id).Scan(&wasSealed); err != nil {
		return err
	}
	if wasSealed != (len(in.Enc) > 0) {
		return bad("an edit must stay encrypted the same way as the message")
	}
	var sealed *string
	if len(in.Enc) > 0 {
		v := string(in.Enc)
		sealed = &v
	}
	var at time.Time
	err = s.changeMessage(r.Context(), room, id, func(tx pgx.Tx) error {
		err := tx.QueryRow(r.Context(), `UPDATE messages SET body=$2, meta=CASE WHEN $3::text IS NULL THEN meta ELSE jsonb_set(meta,'{enc}',$3::jsonb) END, edited_at=now()
			WHERE id=$1 AND kind='text' AND created_at > now() - interval '15 minutes' RETURNING edited_at`, id, in.Body, sealed).Scan(&at)
		if err == pgx.ErrNoRows {
			return bad("only text messages can be edited, within 15 minutes of sending")
		}
		return err
	})
	if err != nil {
		return err
	}
	members, _ := s.roomMembers(r.Context(), room)
	s.deliver(members, &frame{T: "msg_edited", U: &me, D: map[string]any{"room_id": room, "message_id": id, "body": in.Body, "edited_at": at}}, nil, false)
	s.announceChange(r.Context(), room, id, me)
	w.WriteHeader(204)
	return nil
}

// markViewed records that the caller opened a snap or played a voice message.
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
		var kind string
		s.DB.QueryRow(r.Context(), `SELECT kind FROM messages WHERE id=$1`, id).Scan(&kind)
		if kind != "voice" || s.allows(r.Context(), me, sender, "voice_played") {
			s.deliver([]uuid.UUID{sender}, &frame{T: "viewed", U: &me, D: map[string]any{"room_id": room, "message_id": id}}, nil, false)
		}
	}
	w.WriteHeader(204)
	return nil
}

// isSealed reports whether a stored message is end-to-end encrypted.
func isSealed(meta json.RawMessage) bool {
	var m struct {
		Enc json.RawMessage `json:"enc"`
	}
	return json.Unmarshal(meta, &m) == nil && len(m.Enc) > 0
}
