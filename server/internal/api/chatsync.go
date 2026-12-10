package api

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/google/uuid"
)

type syncMember struct {
	ID        uuid.UUID   `json:"id"`
	Name      string      `json:"name"`
	Username  string      `json:"username"`
	AvatarKey *string     `json:"avatar_key"`
	Role      string      `json:"role"`
	RoleIDs   []uuid.UUID `json:"role_ids"`
	Read      int64       `json:"read"`
	Delivered int64       `json:"delivered"`
	// What this person lets the caller do with their messages.
	NoForward bool `json:"no_forward,omitempty"`
	NoCopy    bool `json:"no_copy,omitempty"`
	NoSave    bool `json:"no_save,omitempty"`
}

type syncRoom struct {
	ID          uuid.UUID       `json:"id"`
	Kind        string          `json:"kind"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	AvatarKey   *string         `json:"avatar_key"`
	CircleID    *uuid.UUID      `json:"circle_id"`
	CreatedAt   time.Time       `json:"created_at"`
	Rev         int64           `json:"rev"`
	Settings    json.RawMessage `json:"settings"`
	Mine        json.RawMessage `json:"mine"`
	Members     []syncMember    `json:"members"`
	Topics      json.RawMessage `json:"topics"`
	Roles       json.RawMessage `json:"roles"`
	Pins        json.RawMessage `json:"pins"`
	Unread      int             `json:"unread"`
	Mentioned   int             `json:"mentioned"`
	CallID      *uuid.UUID      `json:"call_id"`
}

const syncRoomsSQL = `SELECT r.id,r.kind,r.name,r.description,r.avatar_key,r.circle_id,r.created_at,r.rev,
	json_build_object('send_policy',r.send_policy,'edit_policy',r.edit_policy,'add_policy',r.add_policy,'mention_all',r.mention_all,
		'slow_seconds',r.slow_seconds,'disappear_seconds',r.disappear_seconds,'invite_approval',r.invite_approval),
	json_build_object('role',rm.role,'pinned',rm.pinned,'muted_until',rm.muted_until,'archived',rm.archived,'locked',rm.locked,
		'hidden',rm.hidden,'preview',rm.preview,'marked_unread',rm.marked_unread,'mentions_only',rm.mentions_only,'look',rm.look,
		'last_read_id',rm.last_read_id,'cleared_id',rm.cleared_id),
	(SELECT coalesce(json_agg(json_build_object('id',t.id,'name',t.name,'emoji',t.emoji,'admin_only',t.admin_only) ORDER BY t.created_at),'[]'::json) FROM room_topics t WHERE t.room_id=r.id),
	(SELECT coalesce(json_agg(json_build_object('id',o.id,'name',o.name,'color',o.color) ORDER BY o.name),'[]'::json) FROM room_roles o WHERE o.room_id=r.id),
	(SELECT coalesce(json_agg(p.message_id ORDER BY p.message_id DESC),'[]'::json) FROM room_pins p WHERE p.room_id=r.id AND (p.until IS NULL OR p.until>now())),
	(SELECT count(*) FROM messages m WHERE m.room_id=r.id AND m.id>GREATEST(rm.last_read_id,rm.cleared_id) AND m.sender_id<>$1 AND m.deleted_at IS NULL AND m.kind<>'system' AND (m.expires_at IS NULL OR m.expires_at>now())),
	(SELECT count(*) FROM messages m WHERE m.room_id=r.id AND m.id>rm.last_read_id AND $1 = ANY(m.mentions) AND m.deleted_at IS NULL),
	(SELECT c.id FROM calls c WHERE c.room_id=r.id AND c.ended_at IS NULL)
	FROM room_members rm JOIN rooms r ON r.id=rm.room_id WHERE rm.user_id=$1`

// chatSync is the single request a device makes to catch up. It sends the revision it holds for each chat and gets
// back every chat's current state, the messages that changed since, and the chats it should forget.
func (s *Server) chatSync(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Rooms map[uuid.UUID]int64 `json:"rooms"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	ctx := r.Context()
	rows, err := s.DB.Query(ctx, syncRoomsSQL, me)
	if err != nil {
		return err
	}
	var rooms []*syncRoom
	byID := map[uuid.UUID]*syncRoom{}
	for rows.Next() {
		d := &syncRoom{Members: []syncMember{}}
		if err := rows.Scan(&d.ID, &d.Kind, &d.Name, &d.Description, &d.AvatarKey, &d.CircleID, &d.CreatedAt, &d.Rev,
			&d.Settings, &d.Mine, &d.Topics, &d.Roles, &d.Pins, &d.Unread, &d.Mentioned, &d.CallID); err != nil {
			rows.Close()
			return err
		}
		rooms = append(rooms, d)
		byID[d.ID] = d
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	// Members of all my chats in one pass, with each person's privacy toward me applied.
	flags := func(key, def string) string {
		return `COALESCE((SELECT o.allow FROM privacy_overrides o WHERE o.user_id=u.id AND o.other_id=$1 AND o.key='` + key + `'),
			CASE COALESCE((SELECT p.audience FROM privacy_rules p WHERE p.user_id=u.id AND p.key='` + key + `'), ` + def + `)
				WHEN 'everyone' THEN true WHEN 'contacts' THEN ` + connectedSQL("u.id", "$1::uuid") + `
				WHEN 'only' THEN $1 = ANY((SELECT p.people FROM privacy_rules p WHERE p.user_id=u.id AND p.key='` + key + `')::uuid[])
				WHEN 'except' THEN NOT ($1 = ANY((SELECT p.people FROM privacy_rules p WHERE p.user_id=u.id AND p.key='` + key + `')::uuid[]))
				ELSE false END)`
	}
	mrows, err := s.DB.Query(ctx, `SELECT rm.room_id,u.id,u.display_name,u.username,u.avatar_key,rm.role,rm.role_ids::text[],
		rm.last_read_id,rm.last_delivered_id,
		u.id=$1 OR `+flags("read_receipts", `CASE WHEN (SELECT read_receipts FROM user_settings WHERE user_id=u.id) IS FALSE THEN 'nobody' ELSE 'everyone' END`)+`,
		u.id=$1 OR `+flags("delivered_receipts", `'everyone'`)+`,
		u.id=$1 OR `+flags("profile_photo", `'everyone'`)+`,
		u.id=$1 OR `+flags("forward_my_messages", `'everyone'`)+`,
		u.id=$1 OR `+flags("copy_my_messages", `'everyone'`)+`,
		u.id=$1 OR `+flags("save_my_media", `'everyone'`)+`
		FROM room_members mine JOIN room_members rm ON rm.room_id=mine.room_id JOIN users u ON u.id=rm.user_id
		WHERE mine.user_id=$1 ORDER BY u.display_name`, me)
	if err != nil {
		return err
	}
	for mrows.Next() {
		var room uuid.UUID
		var m syncMember
		var roleIDs []string
		var seeRead, seeDelivered, seePhoto, forward, copyOK, save bool
		if err := mrows.Scan(&room, &m.ID, &m.Name, &m.Username, &m.AvatarKey, &m.Role, &roleIDs, &m.Read, &m.Delivered,
			&seeRead, &seeDelivered, &seePhoto, &forward, &copyOK, &save); err != nil {
			mrows.Close()
			return err
		}
		m.RoleIDs = parseIDs(roleIDs)
		if !seeRead {
			m.Read = 0
		}
		if !seeDelivered {
			m.Delivered = 0
		}
		if !seePhoto {
			m.AvatarKey = nil
		}
		m.NoForward, m.NoCopy, m.NoSave = !forward, !copyOK, !save
		if d := byID[room]; d != nil {
			d.Members = append(d.Members, m)
		}
	}
	mrows.Close()
	if err := mrows.Err(); err != nil {
		return err
	}

	messages := []messageDTO{}
	cursors := map[uuid.UUID]int64{}
	more := []uuid.UUID{}
	for _, d := range rooms {
		since, known := in.Rooms[d.ID]
		cursors[d.ID] = d.Rev
		if known && since >= d.Rev {
			continue
		}
		var list []messageDTO
		if !known || since <= 0 { // first time on this device: just the latest screenful
			list, err = s.queryMessages(ctx, me, `WHERE m.room_id=$2
				AND m.id > (SELECT cleared_id FROM room_members WHERE room_id=$2 AND user_id=$1)`+notHidden+`ORDER BY m.id DESC LIMIT $3`, d.ID, firstSyncSize)
		} else {
			list, err = s.queryMessages(ctx, me, `WHERE m.room_id=$2 AND m.rev>$3
				AND m.id > (SELECT cleared_id FROM room_members WHERE room_id=$2 AND user_id=$1)`+notHidden+`ORDER BY m.rev LIMIT $4`, d.ID, since, syncPageSize)
			if len(list) == syncPageSize {
				cursors[d.ID] = list[len(list)-1].Rev
				more = append(more, d.ID)
			}
		}
		if err != nil {
			return err
		}
		messages = append(messages, list...)
	}

	removed := []uuid.UUID{}
	for id := range in.Rooms {
		if byID[id] == nil {
			removed = append(removed, id)
		}
	}
	var hidden, stars []int64
	if err := s.DB.QueryRow(ctx, `SELECT
		COALESCE((SELECT array_agg(message_id) FROM message_hidden WHERE user_id=$1), '{}'),
		COALESCE((SELECT array_agg(message_id) FROM message_stars WHERE user_id=$1), '{}')`, me).Scan(&hidden, &stars); err != nil {
		return err
	}
	if rooms == nil {
		rooms = []*syncRoom{}
	}
	writeJSON(w, 200, map[string]any{"rooms": rooms, "messages": messages, "cursors": cursors, "more": more, "removed": removed,
		"hidden": hidden, "starred": stars, "prefs": s.chatPrefs(ctx, me)})
	return nil
}
