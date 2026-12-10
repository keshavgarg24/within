package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/push"
)

const (
	maxCallSpeakers  = 32
	maxCallListeners = 256
	ringFor          = 45 * time.Second
	silentFor        = 45 * time.Second // a participant that stops checking in is gone
)

// CallEngine is the media server. It knows nothing about users or permissions: this package decides who may do what
// and the engine only moves audio.
type CallEngine interface {
	Do(ctx context.Context, op string, call, peer uuid.UUID, data any) (json.RawMessage, error)
}

// SFU talks to the mediasoup process on this machine.
type SFU struct {
	URL, Secret string
	Client      *http.Client
}

func NewSFU(url, secret string) *SFU {
	return &SFU{URL: url, Secret: secret, Client: &http.Client{Timeout: 8 * time.Second}}
}

func (f *SFU) Do(ctx context.Context, op string, call, peer uuid.UUID, data any) (json.RawMessage, error) {
	body, err := json.Marshal(map[string]any{"op": op, "call": call, "peer": peer, "data": data})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, f.URL+"/rpc", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+f.Secret)
	res, err := f.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	out, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode == http.StatusNotFound {
		return nil, errCallGone
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("sfu: %s: status %d", op, res.StatusCode)
	}
	return out, nil
}

var errCallGone = errors.New("sfu: not found")

type callPerson struct {
	ID       uuid.UUID `json:"id"`
	Name     string    `json:"name"`
	State    string    `json:"state"`
	CanSpeak bool      `json:"can_speak"`
	Hand     bool      `json:"hand"`
	Muted    bool      `json:"muted"`
}

type callDTO struct {
	ID         uuid.UUID    `json:"id"`
	RoomID     uuid.UUID    `json:"room_id"`
	Mode       string       `json:"mode"`
	CreatedBy  uuid.UUID    `json:"created_by"`
	CreatedAt  time.Time    `json:"created_at"`
	AnsweredAt *time.Time   `json:"answered_at"`
	EndedAt    *time.Time   `json:"ended_at"`
	People     []callPerson `json:"people"`
}

func (s *Server) loadCall(ctx context.Context, id uuid.UUID) (callDTO, error) {
	d := callDTO{People: []callPerson{}}
	err := s.DB.QueryRow(ctx, `SELECT id,room_id,mode,created_by,created_at,answered_at,ended_at FROM calls WHERE id=$1`, id).
		Scan(&d.ID, &d.RoomID, &d.Mode, &d.CreatedBy, &d.CreatedAt, &d.AnsweredAt, &d.EndedAt)
	if err == pgx.ErrNoRows {
		return d, notFound()
	}
	if err != nil {
		return d, err
	}
	rows, err := s.DB.Query(ctx, `SELECT u.id,u.display_name,p.state,p.can_speak,p.hand,p.muted FROM call_participants p
		JOIN users u ON u.id=p.user_id WHERE p.call_id=$1 ORDER BY p.joined_at NULLS LAST, u.display_name`, id)
	if err != nil {
		return d, err
	}
	defer rows.Close()
	for rows.Next() {
		var p callPerson
		if err := rows.Scan(&p.ID, &p.Name, &p.State, &p.CanSpeak, &p.Hand, &p.Muted); err != nil {
			return d, err
		}
		d.People = append(d.People, p)
	}
	return d, rows.Err()
}

// memberCall loads a call the caller is entitled to: they are in its chat.
func (s *Server) memberCall(r *http.Request) (callDTO, error) {
	id, err := pathUUID(r, "id")
	if err != nil {
		return callDTO{}, err
	}
	d, err := s.loadCall(r.Context(), id)
	if err != nil {
		return d, err
	}
	if ok, err := s.isRoomMember(r.Context(), d.RoomID, userID(r)); err != nil {
		return d, err
	} else if !ok {
		return d, notFound()
	}
	return d, nil
}

func (s *Server) callUpdated(ctx context.Context, id, actor uuid.UUID) {
	d, err := s.loadCall(ctx, id)
	if err != nil {
		return
	}
	members, _ := s.roomMembers(ctx, d.RoomID)
	s.deliver(members, &frame{T: "call_update", U: &actor, D: d}, nil, false)
}

func (s *Server) voipDevices(ctx context.Context, users []uuid.UUID) []push.Device {
	rows, err := s.DB.Query(ctx, `SELECT platform, token FROM voip_devices WHERE user_id = ANY($1::uuid[])`, ids(users))
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []push.Device
	for rows.Next() {
		var d push.Device
		if rows.Scan(&d.Platform, &d.Token) == nil {
			out = append(out, d)
		}
	}
	return out
}

func (s *Server) ring(d callDTO, users []uuid.UUID, messageType, callerName, roomName string) {
	if len(users) == 0 || s.Push == nil {
		return
	}
	title := callerName
	if roomName != "" {
		title += " · " + roomName
	}
	// The app uses the same event id when the live socket reports this call, so the phone rings only once.
	eventID := d.ID.String()
	if messageType != "incomingCall" {
		eventID = uuid.NewString()
	}
	ev := push.CallEvent{EventID: eventID, ServerCallID: d.ID.String(), StartedAt: d.CreatedAt.UTC().Format(time.RFC3339),
		Caller:   push.CallCaller{ID: d.CreatedBy.String(), DisplayName: title},
		Metadata: map[string]string{"roomId": d.RoomID.String(), "mode": d.Mode}}
	s.bg.Add(1)
	go func() {
		defer s.bg.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		s.Push.SendCall(ctx, s.voipDevices(ctx, users), messageType, ev)
	}()
}

// startCall begins a call in a chat, or returns the one already running there.
//
//	call       rings everyone (1:1 and small groups); all can talk
//	voiceroom  a group's open room: nobody is rung, people drop in
//	broadcast  one to many: admins talk, everyone else listens until given the floor
func (s *Server) startCall(w http.ResponseWriter, r *http.Request) error {
	if s.Calls == nil {
		return &httpErr{503, "calling is not set up on this server"}
	}
	var in struct {
		RoomID uuid.UUID `json:"room_id"`
		Mode   string    `json:"mode"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Mode == "" {
		in.Mode = "call"
	}
	if in.Mode != "call" && in.Mode != "voiceroom" && in.Mode != "broadcast" {
		return bad("mode is call, voiceroom or broadcast")
	}
	me := userID(r)
	ctx := r.Context()
	room, err := s.roomInfo(ctx, in.RoomID)
	if err != nil {
		return err
	}
	if !room.has(me) {
		return forbidden()
	}
	if room.Kind == "dm" && in.Mode != "call" {
		return bad("a direct chat has ordinary calls only")
	}
	if in.Mode == "call" && len(room.Members) > maxCallSpeakers {
		return bad("this group is too big for a ringing call: start a voice room instead")
	}
	if in.Mode == "broadcast" && !room.isAdmin(me) {
		return &httpErr{403, "only admins can go live"}
	}
	var existing uuid.UUID
	if err := s.DB.QueryRow(ctx, `SELECT id FROM calls WHERE room_id=$1 AND ended_at IS NULL`, in.RoomID).Scan(&existing); err == nil {
		d, err := s.loadCall(ctx, existing)
		if err != nil {
			return err
		}
		writeJSON(w, 200, d)
		return nil
	} else if err != pgx.ErrNoRows {
		return err
	}
	if !s.allow("call:"+me.String(), 30, 10*time.Minute) {
		return tooMany()
	}
	others := room.others(me)
	var rung []uuid.UUID
	for _, u := range others {
		blocked, err := s.blockedBetween(ctx, me, u)
		if err != nil {
			return err
		}
		ok := !blocked && s.allows(ctx, u, me, "call_me")
		if room.Kind == "dm" && !ok {
			return &httpErr{403, "this person is not accepting calls from you"}
		}
		if ok && s.chatPrefs(ctx, u)["silence_unknown_callers"] == true {
			if known, _ := s.connected(ctx, me, u); !known {
				ok = false
			}
		}
		if ok {
			rung = append(rung, u)
		}
	}
	id := uuid.New()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `INSERT INTO calls(id,room_id,mode,created_by) VALUES($1,$2,$3,$4) ON CONFLICT (room_id) WHERE ended_at IS NULL DO NOTHING`,
		id, in.RoomID, in.Mode, me)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return conflict("a call just started here, try again")
	}
	if in.Mode == "call" {
		for _, u := range rung {
			if _, err := tx.Exec(ctx, `INSERT INTO call_participants(call_id,user_id,state) VALUES($1,$2,'ringing')`, id, u); err != nil {
				return err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	d, err := s.loadCall(ctx, id)
	if err != nil {
		return err
	}
	name := s.displayName(ctx, me)
	roomName := ""
	if room.Kind != "dm" {
		roomName = room.Name
	}
	if in.Mode == "call" {
		s.ring(d, rung, "incomingCall", name, roomName)
		s.deliver(rung, &frame{T: "call_ring", U: &me, D: d}, nil, false)
	} else {
		text := "started a voice room"
		if in.Mode == "broadcast" {
			text = "is live now"
		}
		s.deliver(s.unmuted(ctx, in.RoomID, rung), nil, &push.Notification{Title: roomName, Body: name + " " + text, Thread: "room:" + in.RoomID.String(),
			Data: map[string]string{"type": "msg", "room_id": in.RoomID.String(), "call_id": id.String()}}, false)
	}
	s.tellRoom(ctx, in.RoomID, me)
	writeJSON(w, 201, d)
	return nil
}

func (s *Server) getCall(w http.ResponseWriter, r *http.Request) error {
	d, err := s.memberCall(r)
	if err != nil {
		return err
	}
	writeJSON(w, 200, d)
	return nil
}

// joinCall adds the caller to a call and returns what their device needs to connect to the media server.
func (s *Server) joinCall(w http.ResponseWriter, r *http.Request) error {
	if s.Calls == nil {
		return &httpErr{503, "calling is not set up on this server"}
	}
	d, err := s.memberCall(r)
	if err != nil {
		return err
	}
	if d.EndedAt != nil {
		return &httpErr{410, "this call has ended"}
	}
	me := userID(r)
	ctx := r.Context()
	room, err := s.roomInfo(ctx, d.RoomID)
	if err != nil {
		return err
	}
	if room.Kind == "dm" {
		for _, o := range room.others(me) {
			if b, _ := s.blockedBetween(ctx, me, o); b {
				return forbidden()
			}
		}
	}
	joined, already, canSpeak := 0, false, d.Mode != "broadcast" || room.isAdmin(me) || d.CreatedBy == me
	host := room.Kind == "group" && room.isAdmin(me) || d.CreatedBy == me
	for _, p := range d.People {
		if p.ID == me {
			already = p.State == "joined"
			// someone who was silenced stays silenced when they come back
			// In a one-to-many call a grant of the floor lasts only while the person stays in it.
			if !host {
				if d.Mode == "broadcast" {
					canSpeak = p.State == "joined" && p.CanSpeak
				} else {
					canSpeak = p.CanSpeak
				}
			}
		}
		if p.State == "joined" {
			joined++
		}
	}
	limit := maxCallSpeakers
	if d.Mode == "broadcast" {
		limit = maxCallListeners
	}
	if !already && joined >= limit {
		return &httpErr{409, "this call is full"}
	}
	media, err := s.Calls.Do(ctx, "join", d.ID, me, map[string]any{"speaker": canSpeak})
	if err != nil {
		slog.Error("call join", "err", err)
		return &httpErr{502, "the call server is unavailable"}
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO call_participants(call_id,user_id,state,can_speak,joined_at,seen_at) VALUES($1,$2,'joined',$3,now(),now())
		ON CONFLICT (call_id,user_id) DO UPDATE SET state='joined', can_speak=$3, joined_at=COALESCE(call_participants.joined_at, now()), seen_at=now()`,
		d.ID, me, canSpeak); err != nil {
		return err
	}
	if me != d.CreatedBy {
		if _, err := s.DB.Exec(ctx, `UPDATE calls SET answered_at=COALESCE(answered_at,now()) WHERE id=$1`, d.ID); err != nil {
			return err
		}
	}
	s.callUpdated(ctx, d.ID, me)
	fresh, err := s.loadCall(ctx, d.ID)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"call": fresh, "media": media, "can_speak": canSpeak})
	return nil
}

func (s *Server) participant(ctx context.Context, call, user uuid.UUID) (canSpeak bool, err error) {
	err = s.DB.QueryRow(ctx, `SELECT p.can_speak FROM call_participants p JOIN calls c ON c.id=p.call_id
		WHERE p.call_id=$1 AND p.user_id=$2 AND p.state='joined' AND c.ended_at IS NULL`, call, user).Scan(&canSpeak)
	if err == pgx.ErrNoRows {
		err = &httpErr{410, "you are not in this call"}
	}
	return
}

// callRTC passes a WebRTC negotiation step to the media server, always as the signed-in person.
func (s *Server) callRTC(w http.ResponseWriter, r *http.Request) error {
	if s.Calls == nil {
		return &httpErr{503, "calling is not set up on this server"}
	}
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Op   string          `json:"op"`
		Data json.RawMessage `json:"data"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	canSpeak, err := s.participant(r.Context(), id, me)
	if err != nil {
		return err
	}
	switch in.Op {
	case "connect", "consume", "resume", "restartIce":
	case "produce":
		if !canSpeak {
			return &httpErr{403, "you are listening in this call"}
		}
	default:
		return bad("unknown operation")
	}
	if !s.allow("rtc:"+me.String(), 600, time.Minute) {
		return tooMany()
	}
	out, err := s.Calls.Do(r.Context(), in.Op, id, me, in.Data)
	if errors.Is(err, errCallGone) {
		return &httpErr{410, "join the call again"}
	}
	if err != nil {
		slog.Warn("call rtc", "op", in.Op, "err", err)
		return &httpErr{502, "the call server is unavailable"}
	}
	if in.Op == "produce" { // tell the others there is someone new to listen to
		members := []uuid.UUID{}
		if d, err := s.loadCall(r.Context(), id); err == nil {
			for _, p := range d.People {
				if p.State == "joined" && p.ID != me {
					members = append(members, p.ID)
				}
			}
		}
		s.deliver(members, &frame{T: "call_producer", U: &me, D: map[string]any{"call_id": id}}, nil, false)
	}
	writeJSON(w, 200, out)
	return nil
}

// callState is a participant's heartbeat: it records mute and raised hand and returns the call as it now stands, with
// the audio streams to listen to. A device that missed a live update repairs itself here.
func (s *Server) callState(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Muted *bool `json:"muted"`
		Hand  *bool `json:"hand"`
	}
	if err := decodeOptional(r, &in); err != nil {
		return err
	}
	me := userID(r)
	ctx := r.Context()
	if _, err := s.participant(ctx, id, me); err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `UPDATE call_participants SET seen_at=now(), muted=COALESCE($3,muted), hand=COALESCE($4,hand) WHERE call_id=$1 AND user_id=$2`,
		id, me, in.Muted, in.Hand); err != nil {
		return err
	}
	if in.Muted != nil || in.Hand != nil {
		s.callUpdated(ctx, id, me)
	}
	d, err := s.loadCall(ctx, id)
	if err != nil {
		return err
	}
	var producers json.RawMessage = []byte("[]")
	if s.Calls != nil {
		out, err := s.Calls.Do(ctx, "producers", id, me, nil)
		if errors.Is(err, errCallGone) {
			return &httpErr{410, "join the call again"} // the media server restarted
		}
		if err == nil {
			producers = out
		}
	}
	writeJSON(w, 200, map[string]any{"call": d, "producers": producers})
	return nil
}

// setSpeaker gives or takes away the floor in a one-to-many call (admins), or mutes someone in a group call.
func (s *Server) setSpeaker(w http.ResponseWriter, r *http.Request) error {
	d, err := s.memberCall(r)
	if err != nil {
		return err
	}
	target, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	var in struct {
		Allow bool `json:"allow"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	kind, role, err := s.roomRole(r, d.RoomID)
	if err != nil {
		return err
	}
	if kind == "dm" || (role != "admin" && d.CreatedBy != me) {
		return forbidden()
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE call_participants SET can_speak=$3, hand=false WHERE call_id=$1 AND user_id=$2 AND state='joined'`, d.ID, target, in.Allow)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	if s.Calls != nil && !in.Allow {
		if _, err := s.Calls.Do(r.Context(), "silence", d.ID, target, nil); err != nil && !errors.Is(err, errCallGone) {
			slog.Warn("call silence", "err", err)
		}
	}
	s.callUpdated(r.Context(), d.ID, me)
	w.WriteHeader(204)
	return nil
}

func (s *Server) leaveCall(w http.ResponseWriter, r *http.Request) error {
	d, err := s.memberCall(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if err := s.dropFromCall(r.Context(), d.ID, me, "left"); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) declineCall(w http.ResponseWriter, r *http.Request) error {
	d, err := s.memberCall(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if err := s.dropFromCall(r.Context(), d.ID, me, "declined"); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) dropFromCall(ctx context.Context, call, user uuid.UUID, state string) error {
	tag, err := s.DB.Exec(ctx, `UPDATE call_participants SET state=$3, hand=false WHERE call_id=$1 AND user_id=$2 AND state IN ('ringing','joined')`, call, user, state)
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	if s.Calls != nil {
		if _, err := s.Calls.Do(ctx, "leave", call, user, nil); err != nil && !errors.Is(err, errCallGone) {
			slog.Warn("call leave", "err", err)
		}
	}
	s.callUpdated(ctx, call, user)
	return s.endIfOver(ctx, call)
}

// leaveRoomCall takes someone who was removed from a chat out of its running call.
func (s *Server) leaveRoomCall(ctx context.Context, room, user uuid.UUID) {
	var id uuid.UUID
	if s.DB.QueryRow(ctx, `SELECT id FROM calls WHERE room_id=$1 AND ended_at IS NULL`, room).Scan(&id) == nil {
		if err := s.dropFromCall(ctx, id, user, "left"); err != nil {
			slog.Warn("leave room call", "err", err)
		}
	}
}

// revokeFloor takes the microphone back from someone who stopped being an admin during a live broadcast.
func (s *Server) revokeFloor(ctx context.Context, room, user uuid.UUID) {
	var id uuid.UUID
	err := s.DB.QueryRow(ctx, `UPDATE call_participants p SET can_speak=false FROM calls c WHERE c.id=p.call_id AND c.room_id=$1 AND c.ended_at IS NULL
		AND c.mode='broadcast' AND c.created_by<>$2 AND p.user_id=$2 RETURNING c.id`, room, user).Scan(&id)
	if err != nil {
		return
	}
	if s.Calls != nil {
		if _, err := s.Calls.Do(ctx, "silence", id, user, nil); err != nil && !errors.Is(err, errCallGone) {
			slog.Warn("call silence", "err", err)
		}
	}
	s.callUpdated(ctx, id, user)
}

// endIfOver closes a call that nobody can still take part in.
func (s *Server) endIfOver(ctx context.Context, call uuid.UUID) error {
	d, err := s.loadCall(ctx, call)
	if err != nil || d.EndedAt != nil {
		return err
	}
	joined, ringing := 0, 0
	var waiting []uuid.UUID
	for _, p := range d.People {
		switch p.State {
		case "joined":
			joined++
		case "ringing":
			ringing++
			waiting = append(waiting, p.ID)
		}
	}
	over := joined == 0 && ringing == 0
	if d.Mode == "call" {
		// A ringing call is over once fewer than two people could still be talking, or the caller gave up before anyone answered.
		callerGone := slices.ContainsFunc(d.People, func(p callPerson) bool { return p.ID == d.CreatedBy && p.State != "joined" })
		over = joined+ringing < 2 || (d.AnsweredAt == nil && callerGone)
	}
	if !over {
		return nil
	}
	return s.endCall(ctx, d, waiting)
}

func (s *Server) endCall(ctx context.Context, d callDTO, waiting []uuid.UUID) error {
	tag, err := s.DB.Exec(ctx, `UPDATE calls SET ended_at=now() WHERE id=$1 AND ended_at IS NULL`, d.ID)
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	if _, err := s.DB.Exec(ctx, `UPDATE call_participants SET state=CASE state WHEN 'ringing' THEN 'missed' ELSE 'left' END
		WHERE call_id=$1 AND state IN ('ringing','joined')`, d.ID); err != nil {
		return err
	}
	if s.Calls != nil {
		if _, err := s.Calls.Do(ctx, "close", d.ID, uuid.Nil, nil); err != nil && !errors.Is(err, errCallGone) {
			slog.Warn("call close", "err", err)
		}
	}
	members, err := s.roomMembers(ctx, d.RoomID)
	if err != nil {
		return err
	}
	seconds := 0
	if d.AnsweredAt != nil {
		seconds = int(time.Since(*d.AnsweredAt).Seconds())
	}
	meta, err := json.Marshal(map[string]any{"call": map[string]any{"mode": d.Mode, "seconds": seconds, "answered": d.AnsweredAt != nil}})
	if err != nil {
		return err
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	rev, err := bump(ctx, tx, d.RoomID)
	if err != nil {
		return err
	}
	var mid int64
	if err := tx.QueryRow(ctx, `INSERT INTO messages(room_id,sender_id,kind,meta,rev) VALUES($1,$2,'call',$3,$4) RETURNING id`,
		d.RoomID, d.CreatedBy, string(meta), rev).Scan(&mid); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if m, err := s.loadMessage(ctx, uuid.Nil, mid); err == nil {
		s.deliver(members, &frame{T: "msg", U: &d.CreatedBy, D: m}, nil, false)
	}
	s.deliver(members, &frame{T: "call_ended", D: map[string]any{"call_id": d.ID, "room_id": d.RoomID}}, nil, false)
	if len(waiting) > 0 {
		name := s.displayName(ctx, d.CreatedBy)
		s.ring(d, waiting, "callEnded", name, "")
		s.deliver(waiting, nil, &push.Notification{Title: name, Body: "Missed call", Thread: "room:" + d.RoomID.String(),
			Data: map[string]string{"type": "msg", "room_id": d.RoomID.String()}}, false)
	}
	s.tellRoom(ctx, d.RoomID, d.CreatedBy)
	return nil
}

// ReapCalls drops people whose phone stopped checking in or never answered, and closes empty calls.
func (s *Server) ReapCalls(ctx context.Context) {
	rows, err := s.DB.Query(ctx, `SELECT p.call_id, p.user_id, p.state FROM call_participants p JOIN calls c ON c.id=p.call_id
		WHERE c.ended_at IS NULL AND ((p.state='joined' AND p.seen_at < now() - $1::interval) OR (p.state='ringing' AND c.created_at < now() - $2::interval))`,
		silentFor.String(), ringFor.String())
	if err != nil {
		return
	}
	type gone struct {
		call, user uuid.UUID
		state      string
	}
	var list []gone
	for rows.Next() {
		var g gone
		if rows.Scan(&g.call, &g.user, &g.state) == nil {
			list = append(list, g)
		}
	}
	rows.Close()
	for _, g := range list {
		next := "left"
		if g.state == "ringing" {
			next = "missed"
			var name string
			var room uuid.UUID
			if s.DB.QueryRow(ctx, `SELECT u.display_name, c.room_id FROM calls c JOIN users u ON u.id=c.created_by WHERE c.id=$1`, g.call).Scan(&name, &room) == nil {
				s.deliver([]uuid.UUID{g.user}, nil, &push.Notification{Title: name, Body: "Missed call", Thread: "room:" + room.String(),
					Data: map[string]string{"type": "msg", "room_id": room.String()}}, false)
			}
		}
		if err := s.dropFromCall(ctx, g.call, g.user, next); err != nil {
			slog.Warn("reap call", "err", err)
		}
	}
	// a call whose creator never connected and that has nobody left
	orphans, err := s.DB.Query(ctx, `SELECT c.id FROM calls c WHERE c.ended_at IS NULL AND c.created_at < now() - $1::interval
		AND NOT EXISTS(SELECT 1 FROM call_participants p WHERE p.call_id=c.id AND p.state IN ('joined','ringing'))`, ringFor.String())
	if err != nil {
		return
	}
	idsGone, err := pgx.CollectRows(orphans, pgx.RowTo[uuid.UUID])
	if err != nil {
		return
	}
	for _, id := range idsGone {
		if d, err := s.loadCall(ctx, id); err == nil {
			if err := s.endCall(ctx, d, nil); err != nil {
				slog.Warn("end call", "err", err)
			}
		}
	}
}

func (s *Server) callReaperLoop(ctx context.Context) {
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.ReapCalls(ctx)
		}
	}
}

func (s *Server) callHistory(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT c.id,c.room_id,c.mode,c.created_by,c.created_at,c.answered_at,c.ended_at,
		COALESCE(p.state, CASE WHEN c.created_by=$1 THEN 'left' ELSE 'missed' END) AS my_state,
		EXTRACT(EPOCH FROM (c.ended_at - c.answered_at))::int AS seconds
		FROM calls c JOIN room_members rm ON rm.room_id=c.room_id AND rm.user_id=$1
		LEFT JOIN call_participants p ON p.call_id=c.id AND p.user_id=$1
		WHERE c.created_at > rm.joined_at - interval '1 minute' ORDER BY c.created_at DESC LIMIT 100`, userID(r))
}

func (s *Server) registerVoIP(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Platform string `json:"platform"`
		Token    string `json:"token"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if (in.Platform != "ios" && in.Platform != "android") || len(in.Token) < 10 || len(in.Token) > 4096 {
		return bad("platform and token are required")
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO voip_devices(token,user_id,session_id,platform) VALUES($1,$2,$3,$4)
		ON CONFLICT (token) DO UPDATE SET user_id=$2, session_id=$3, platform=$4, updated_at=now()`,
		in.Token, userID(r), r.Context().Value(keySession), in.Platform); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) removeVoIP(w http.ResponseWriter, r *http.Request) error {
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM voip_devices WHERE user_id=$1 AND session_id=$2`, userID(r), r.Context().Value(keySession)); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}
