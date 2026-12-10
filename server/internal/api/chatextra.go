package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// ---- stars, pins, polls ----

func (s *Server) starMessage(w http.ResponseWriter, r *http.Request) error {
	id, room, _, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	me := userID(r)
	q := `INSERT INTO message_stars(user_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING`
	on := r.Method == http.MethodPut
	if !on {
		q = `DELETE FROM message_stars WHERE user_id=$1 AND message_id=$2`
	}
	if _, err := s.DB.Exec(r.Context(), q, me, id); err != nil {
		return err
	}
	s.deliver([]uuid.UUID{me}, &frame{T: "star", U: &me, D: map[string]any{"room_id": room, "message_id": id, "on": on}}, nil, false)
	w.WriteHeader(204)
	return nil
}

func (s *Server) listStarred(w http.ResponseWriter, r *http.Request) error {
	out, err := s.queryMessages(r.Context(), userID(r), `JOIN message_stars st ON st.message_id=m.id AND st.user_id=$1
		JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$1
		WHERE m.deleted_at IS NULL`+notHidden+`ORDER BY st.created_at DESC LIMIT 200`)
	if err != nil {
		return err
	}
	writeJSON(w, 200, out)
	return nil
}

// pinMessage pins a message to the top of a chat, for a while or until unpinned. A chat holds up to three pins.
func (s *Server) pinMessage(w http.ResponseWriter, r *http.Request) error {
	id, room, _, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	kind, role, err := s.roomRole(r, room)
	if err != nil {
		return err
	}
	if kind == "group" && role != "admin" {
		var policy string
		s.DB.QueryRow(r.Context(), `SELECT edit_policy FROM rooms WHERE id=$1`, room).Scan(&policy)
		if policy != "all" {
			return &httpErr{403, "only admins can pin messages here"}
		}
	}
	me := userID(r)
	var until *time.Time
	if r.Method == http.MethodPut {
		var in struct {
			Hours int `json:"hours"`
		}
		if err := decodeOptional(r, &in); err != nil {
			return err
		}
		if in.Hours < 0 || in.Hours > 24*30 {
			return bad("hours must be 0-720")
		}
		if in.Hours > 0 {
			t := time.Now().Add(time.Duration(in.Hours) * time.Hour)
			until = &t
		}
	}
	err = s.changeMessage(r.Context(), room, id, func(tx pgx.Tx) error {
		if r.Method != http.MethodPut {
			_, err := tx.Exec(r.Context(), `DELETE FROM room_pins WHERE room_id=$1 AND message_id=$2`, room, id)
			return err
		}
		if _, err := tx.Exec(r.Context(), `INSERT INTO room_pins(room_id,message_id,pinned_by,until) VALUES($1,$2,$3,$4)
			ON CONFLICT (room_id,message_id) DO UPDATE SET until=$4`, room, id, me, until); err != nil {
			return err
		}
		_, err := tx.Exec(r.Context(), `DELETE FROM room_pins WHERE room_id=$1 AND message_id NOT IN
			(SELECT message_id FROM room_pins WHERE room_id=$1 ORDER BY (message_id=$2) DESC, message_id DESC LIMIT 3)`, room, id)
		return err
	})
	if err != nil {
		return err
	}
	members, _ := s.roomMembers(r.Context(), room)
	s.deliver(members, &frame{T: "room", U: &me, D: map[string]any{"room_id": room}}, nil, false)
	w.WriteHeader(204)
	return nil
}

func (s *Server) votePoll(w http.ResponseWriter, r *http.Request) error {
	id, room, _, err := s.messageRoom(r)
	if err != nil {
		return err
	}
	var in struct {
		Options []int16 `json:"options"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	var raw []byte
	var kind string
	if err := s.DB.QueryRow(r.Context(), `SELECT kind, meta FROM messages WHERE id=$1`, id).Scan(&kind, &raw); err != nil {
		return err
	}
	var meta messageMeta
	if kind != "poll" || json.Unmarshal(raw, &meta) != nil || meta.Poll == nil {
		return bad("that message is not a poll")
	}
	slices.Sort(in.Options)
	in.Options = slices.Compact(in.Options)
	for _, o := range in.Options {
		if o < 0 || int(o) >= len(meta.Poll.Options) {
			return bad("unknown option")
		}
	}
	if !meta.Poll.Multi && len(in.Options) > 1 {
		return bad("this poll takes one answer")
	}
	me := userID(r)
	err = s.changeMessage(r.Context(), room, id, func(tx pgx.Tx) error {
		if _, err := tx.Exec(r.Context(), `DELETE FROM poll_votes WHERE message_id=$1 AND user_id=$2`, id, me); err != nil {
			return err
		}
		for _, o := range in.Options {
			if _, err := tx.Exec(r.Context(), `INSERT INTO poll_votes(message_id,user_id,option) VALUES($1,$2,$3)`, id, me, o); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.announceChange(r.Context(), room, id, me)
	w.WriteHeader(204)
	return nil
}

// ---- forwarding ----

// forwardMessages copies messages the caller can see into other chats, honouring each author's forwarding choice.
func (s *Server) forwardMessages(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		MessageIDs []int64     `json:"message_ids"`
		RoomIDs    []uuid.UUID `json:"room_ids"`
		ClientID   string      `json:"client_id"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if len(in.MessageIDs) == 0 || len(in.MessageIDs) > 30 || len(in.RoomIDs) == 0 || len(in.RoomIDs) > 10 {
		return bad("forward 1-30 messages to 1-10 chats")
	}
	me := userID(r)
	if in.ClientID == "" {
		in.ClientID = uuid.NewString()
	}
	if !s.allow("fwd:"+me.String(), 60, time.Minute) {
		return tooMany()
	}
	list, err := s.queryMessages(r.Context(), me, `JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$1
		WHERE m.id = ANY($2) AND m.deleted_at IS NULL AND NOT m.view_once AND m.kind NOT IN ('system','call')`+notHidden+`ORDER BY m.id`, in.MessageIDs)
	if err != nil {
		return err
	}
	if len(list) != len(in.MessageIDs) {
		return bad("some of those messages cannot be forwarded")
	}
	for _, m := range list {
		if !s.allows(r.Context(), m.SenderID, me, "forward_my_messages") {
			return &httpErr{403, "the sender does not allow this message to be forwarded"}
		}
	}
	for _, room := range in.RoomIDs {
		for _, m := range list {
			var meta messageMeta
			_ = json.Unmarshal(m.Meta, &meta)
			meta.Reply, meta.Silent, meta.Bcast = nil, false, false
			raw, err := json.Marshal(meta)
			if err != nil {
				return err
			}
			cid := in.ClientID + ":" + room.String()[:8] + ":" + strconv.FormatInt(m.ID, 10)
			if _, err := s.sendMessage(r.Context(), me, messageIn{RoomID: room, Kind: m.Kind, Body: m.Body, MediaKey: m.MediaKey,
				Meta: raw, ClientID: &cid, forwarded: true}); err != nil {
				return err
			}
		}
	}
	w.WriteHeader(204)
	return nil
}

// ---- scheduled messages ----

type scheduledDTO struct {
	ID      uuid.UUID       `json:"id"`
	RoomID  uuid.UUID       `json:"room_id"`
	SendAt  time.Time       `json:"send_at"`
	Error   string          `json:"error"`
	Message json.RawMessage `json:"message"`
}

func checkSendAt(t time.Time) error {
	if until := time.Until(t); until < 30*time.Second || until > 366*24*time.Hour {
		return bad("send_at must be between 30 seconds and a year from now")
	}
	return nil
}

func (s *Server) scheduleMessage(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		SendAt  time.Time `json:"send_at"`
		Message messageIn `json:"message"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if err := checkSendAt(in.SendAt); err != nil {
		return err
	}
	me := userID(r)
	if ok, err := s.isRoomMember(r.Context(), room, me); err != nil {
		return err
	} else if !ok {
		return forbidden()
	}
	msg := in.Message
	msg.RoomID, msg.ClientID, msg.ViewOnce = room, nil, false
	check := msg
	if _, err := check.validate(me); err != nil {
		return err
	}
	var n int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM scheduled_messages WHERE user_id=$1`, me).Scan(&n)
	if n >= 100 {
		return bad("you can have 100 messages waiting")
	}
	raw, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	id := uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO scheduled_messages(id,user_id,room_id,payload,send_at) VALUES($1,$2,$3,$4,$5)`,
		id, me, room, string(raw), in.SendAt); err != nil {
		return err
	}
	writeJSON(w, 201, scheduledDTO{ID: id, RoomID: room, SendAt: in.SendAt, Message: raw})
	return nil
}

func (s *Server) listScheduled(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id,room_id,send_at,error,payload FROM scheduled_messages WHERE user_id=$1 ORDER BY send_at`, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []scheduledDTO{}
	for rows.Next() {
		var d scheduledDTO
		if err := rows.Scan(&d.ID, &d.RoomID, &d.SendAt, &d.Error, &d.Message); err != nil {
			return err
		}
		out = append(out, d)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) patchScheduled(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		SendAt time.Time `json:"send_at"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if err := checkSendAt(in.SendAt); err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE scheduled_messages SET send_at=$3, error='' WHERE id=$1 AND user_id=$2`, id, userID(r), in.SendAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) deleteScheduled(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `DELETE FROM scheduled_messages WHERE id=$1 AND user_id=$2`, id, userID(r))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

// SendDueMessages sends every scheduled message whose time has come. The client_id derived from the schedule makes
// a second attempt (another instance, or a crash before the row was removed) a no-op.
func (s *Server) SendDueMessages(ctx context.Context) {
	rows, err := s.DB.Query(ctx, `SELECT s.id, s.user_id, s.room_id, s.payload FROM scheduled_messages s JOIN users u ON u.id=s.user_id
		WHERE s.send_at<=now() AND s.error='' AND u.suspended_at IS NULL AND u.deletion_due_at IS NULL ORDER BY s.send_at LIMIT 50`)
	if err != nil {
		return
	}
	type due struct {
		id, user, room uuid.UUID
		payload        []byte
	}
	var list []due
	for rows.Next() {
		var d due
		if rows.Scan(&d.id, &d.user, &d.room, &d.payload) == nil {
			list = append(list, d)
		}
	}
	rows.Close()
	for _, d := range list {
		var in messageIn
		if err := json.Unmarshal(d.payload, &in); err == nil {
			cid := "sched:" + d.id.String()
			in.RoomID, in.ClientID = d.room, &cid
			_, err = s.sendMessage(ctx, d.user, in)
			if err == nil {
				s.DB.Exec(ctx, `DELETE FROM scheduled_messages WHERE id=$1`, d.id)
			} else if he, ok := err.(*httpErr); ok { // a rule now forbids it: keep it and show why
				s.DB.Exec(ctx, `UPDATE scheduled_messages SET error=$2 WHERE id=$1`, d.id, he.msg)
			} else {
				slog.Warn("scheduled message", "err", err)
				continue
			}
		} else {
			s.DB.Exec(ctx, `DELETE FROM scheduled_messages WHERE id=$1`, d.id)
		}
		s.deliver([]uuid.UUID{d.user}, &frame{T: "scheduled", D: map[string]any{"id": d.id}}, nil, false)
	}
}

func (s *Server) scheduledLoop(ctx context.Context) {
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.SendDueMessages(ctx)
		}
	}
}

// ---- broadcast lists ----

type broadcastDTO struct {
	ID      uuid.UUID   `json:"id"`
	Name    string      `json:"name"`
	Members []uuid.UUID `json:"members"`
}

func (s *Server) listBroadcasts(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id,name,members::text[] FROM broadcast_lists WHERE owner_id=$1 ORDER BY name`, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []broadcastDTO{}
	for rows.Next() {
		var d broadcastDTO
		var m []string
		if err := rows.Scan(&d.ID, &d.Name, &m); err != nil {
			return err
		}
		d.Members = parseIDs(m)
		out = append(out, d)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// saveBroadcast creates a list (POST) or replaces one (PUT).
func (s *Server) saveBroadcast(w http.ResponseWriter, r *http.Request) error {
	var in broadcastDTO
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	in.Name = clip(in.Name, 60)
	var members []uuid.UUID
	for _, u := range in.Members {
		if u != me && !slices.Contains(members, u) {
			members = append(members, u)
		}
	}
	if in.Name == "" || len(members) < 1 || len(members) > maxGroupSize {
		return bad("a broadcast list needs a name and 1-256 people")
	}
	for _, u := range members {
		if ok, err := s.connected(r.Context(), me, u); err != nil {
			return err
		} else if !ok {
			return forbidden()
		}
	}
	in.Members = members
	if r.Method == http.MethodPost {
		in.ID = uuid.New()
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO broadcast_lists(id,owner_id,name,members) VALUES($1,$2,$3,$4::uuid[])`, in.ID, me, in.Name, ids(members)); err != nil {
			return err
		}
		writeJSON(w, 201, in)
		return nil
	}
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE broadcast_lists SET name=$3, members=$4::uuid[] WHERE id=$1 AND owner_id=$2`, id, me, in.Name, ids(members))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) deleteBroadcast(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM broadcast_lists WHERE id=$1 AND owner_id=$2`, id, userID(r)); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// sendBroadcast delivers one message to each person's own direct chat with the sender.
func (s *Server) sendBroadcast(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in messageIn
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	var raw []string
	if err := s.DB.QueryRow(r.Context(), `SELECT members::text[] FROM broadcast_lists WHERE id=$1 AND owner_id=$2`, id, me).Scan(&raw); err != nil {
		return notFound()
	}
	if !s.allow("broadcast:"+me.String(), 20, time.Hour) {
		return tooMany()
	}
	check := in
	if _, err := check.validate(me); err != nil {
		return err
	}
	base := uuid.NewString()
	if in.ClientID != nil {
		base = *in.ClientID
	}
	in.ReplyTo, in.ViewOnce, in.TopicID, in.Mentions, in.MentionAll, in.MentionRoles = nil, false, nil, nil, false, nil
	sent, skipped := 0, 0
	for _, u := range parseIDs(raw) {
		if !s.allows(r.Context(), u, me, "message_me") {
			skipped++
			continue
		}
		room, err := s.ensureDM(r.Context(), me, u)
		if err != nil {
			return err
		}
		msg := in
		cid := base + ":" + u.String()[:8]
		msg.RoomID, msg.ClientID, msg.broadcast = room, &cid, true
		// every copy after the first points at the same upload, which the one-message-per-upload rule allows for copies
		msg.forwarded = sent > 0 && msg.MediaKey != nil
		if _, err := s.sendMessage(r.Context(), me, msg); err != nil {
			if _, ok := err.(*httpErr); !ok {
				return err
			}
			skipped++
			continue
		}
		sent++
	}
	writeJSON(w, 200, map[string]int{"sent": sent, "skipped": skipped})
	return nil
}

// ---- saved stickers ----

func (s *Server) listStickers(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT media_key FROM stickers WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200`, userID(r))
	if err != nil {
		return err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	writeJSON(w, 200, append([]string{}, keys...))
	return nil
}

// saveSticker keeps a sticker: one the caller uploaded, or one received in a chat.
func (s *Server) saveSticker(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Key string `json:"key"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !validKey(in.Key) {
		return bad("unknown sticker")
	}
	if r.Method == http.MethodDelete {
		if _, err := s.DB.Exec(r.Context(), `DELETE FROM stickers WHERE user_id=$1 AND media_key=$2`, me, in.Key); err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	}
	ok := ownsKey(me, in.Key)
	if !ok {
		if err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM messages m JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$2
			WHERE m.media_key=$1 AND m.kind='sticker')`, in.Key, me).Scan(&ok); err != nil {
			return err
		}
	}
	if !ok {
		return notFound()
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO stickers(user_id,media_key) VALUES($1,$2) ON CONFLICT DO NOTHING`, me, in.Key); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// sendSticker sends one of the caller's saved stickers (which may have been made by someone else).
func (s *Server) sendSticker(w http.ResponseWriter, r *http.Request) error {
	room, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Key      string `json:"key"`
		ClientID string `json:"client_id"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	var saved bool
	if err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM stickers WHERE user_id=$1 AND media_key=$2)`, me, in.Key).Scan(&saved); err != nil {
		return err
	}
	if !saved {
		return notFound()
	}
	if !s.allow("msg:"+me.String(), 120, time.Minute) {
		return tooMany()
	}
	cid := in.ClientID
	if cid == "" {
		cid = uuid.NewString()
	}
	m, err := s.sendMessage(r.Context(), me, messageIn{RoomID: room, Kind: "sticker", MediaKey: &in.Key, ClientID: &cid, forwarded: true, broadcast: true})
	if err != nil {
		return err
	}
	writeJSON(w, 201, m)
	return nil
}

// ---- GIF search ----

// searchGIFs proxies GIPHY so the API key stays on the server and GIPHY never sees who is searching.
func (s *Server) searchGIFs(w http.ResponseWriter, r *http.Request) error {
	if s.GIFKey == "" {
		return &httpErr{503, "GIF search is not set up"}
	}
	if !s.allow("gif:"+userID(r).String(), 90, time.Minute) {
		return tooMany()
	}
	q := clip(r.URL.Query().Get("q"), 60)
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	offset = min(max(offset, 0), 400)
	v := url.Values{"api_key": {s.GIFKey}, "limit": {"24"}, "offset": {strconv.Itoa(offset)}, "rating": {"pg-13"}, "bundle": {"messaging_non_clips"}}
	endpoint := "https://api.giphy.com/v1/gifs/trending"
	if q != "" {
		endpoint = "https://api.giphy.com/v1/gifs/search"
		v.Set("q", q)
	}
	type gif struct {
		ID      string `json:"id"`
		URL     string `json:"url"`
		Preview string `json:"preview"`
		W       int    `json:"w"`
		H       int    `json:"h"`
	}
	cacheKey := "gif:" + q + ":" + strconv.Itoa(offset)
	out := []gif{}
	if s.cacheGet(cacheKey, &out) {
		writeJSON(w, 200, out)
		return nil
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+v.Encode(), nil)
	if err != nil {
		return err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return &httpErr{502, "GIF search is unavailable"} // the error text would contain the key: do not log it
	}
	defer res.Body.Close()
	var body struct {
		Data []struct {
			ID     string `json:"id"`
			Images map[string]struct {
				URL    string `json:"url"`
				Webp   string `json:"webp"`
				Width  string `json:"width"`
				Height string `json:"height"`
			} `json:"images"`
		} `json:"data"`
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(&body) != nil {
		return &httpErr{502, "GIF search is unavailable"}
	}
	for _, g := range body.Data {
		big, small := g.Images["fixed_width"], g.Images["fixed_width_small"]
		u, p := big.Webp, small.Webp
		if u == "" {
			u = big.URL
		}
		if p == "" {
			p = u
		}
		wd, _ := strconv.Atoi(big.Width)
		ht, _ := strconv.Atoi(big.Height)
		if u != "" {
			out = append(out, gif{ID: g.ID, URL: u, Preview: p, W: wd, H: ht})
		}
	}
	s.cacheSet(cacheKey, out, 10*time.Minute)
	writeJSON(w, 200, out)
	return nil
}
