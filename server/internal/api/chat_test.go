package api_test

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

type testMsg struct {
	ID        int64             `json:"id"`
	RoomID    string            `json:"room_id"`
	Body      string            `json:"body"`
	Kind      string            `json:"kind"`
	Deleted   bool              `json:"deleted"`
	Forwarded bool              `json:"forwarded"`
	Rev       int64             `json:"rev"`
	Mentions  []string          `json:"mentions"`
	Meta      map[string]any    `json:"meta"`
	Votes     []map[string]any  `json:"votes"`
	Reactions []json.RawMessage `json:"reactions"`
}

type testSync struct {
	Rooms []struct {
		ID      string         `json:"id"`
		Kind    string         `json:"kind"`
		Unread  int            `json:"unread"`
		Mine    map[string]any `json:"mine"`
		CallID  *string        `json:"call_id"`
		Members []struct {
			ID        string `json:"id"`
			Read      int64  `json:"read"`
			Delivered int64  `json:"delivered"`
		} `json:"members"`
	} `json:"rooms"`
	Messages []testMsg        `json:"messages"`
	Cursors  map[string]int64 `json:"cursors"`
	Removed  []string         `json:"removed"`
}

func (u *user) sync(rooms map[string]int64) testSync {
	u.e.t.Helper()
	var out testSync
	u.mustCall("POST", "/v1/chat/sync", map[string]any{"rooms": rooms}, 200, &out)
	return out
}

func (u *user) send(room string, body map[string]any) testMsg {
	u.e.t.Helper()
	var m testMsg
	u.mustCall("POST", "/v1/rooms/"+room+"/messages", body, 201, &m)
	return m
}

func (u *user) dm(other *user) string {
	u.e.t.Helper()
	var r struct{ ID string }
	u.mustCall("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []uuid.UUID{other.id}}, 201, &r)
	return r.ID
}

func TestChatSyncCatchesUpOnEveryKindOfChange(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	room := a.dm(b)
	first := a.send(room, map[string]any{"body": "one", "client_id": "c1"})
	if again := a.send(room, map[string]any{"body": "one", "client_id": "c1"}); again.ID != first.ID {
		t.Fatalf("retry made a second message: %d %d", first.ID, again.ID)
	}
	second := a.send(room, map[string]any{"body": "two", "client_id": "c2", "reply_to": first.ID})
	s := b.sync(nil)
	cursor := s.Cursors[room]
	if cursor == 0 || len(s.Messages) < 2 {
		t.Fatalf("first sync %+v", s)
	}
	if got := b.sync(map[string]int64{room: cursor}); len(got.Messages) != 0 {
		t.Fatalf("nothing changed, got %d messages", len(got.Messages))
	}
	a.mustCall("DELETE", fmt.Sprintf("/v1/messages/%d", first.ID), nil, 204, nil)
	b.mustCall("PUT", fmt.Sprintf("/v1/messages/%d/reaction", second.ID), map[string]string{"emoji": "👨‍👩‍👧‍👦"}, 204, nil)
	got := b.sync(map[string]int64{room: cursor})
	byID := map[int64]testMsg{}
	for _, m := range got.Messages {
		byID[m.ID] = m
	}
	if !byID[first.ID].Deleted || byID[first.ID].Body != "" {
		t.Fatalf("delete did not sync: %+v", byID[first.ID])
	}
	if len(byID[second.ID].Reactions) != 1 {
		t.Fatalf("reaction did not sync: %+v", byID[second.ID])
	}
	if _, quoted := byID[second.ID].Meta["reply"]; quoted {
		t.Fatal("a reply still quotes the deleted text")
	}
	// leaving the cursor of a chat you are not in reports it as removed
	if r := b.sync(map[string]int64{uuid.NewString(): 3}); len(r.Removed) != 1 {
		t.Fatalf("removed %v", r.Removed)
	}
}

func TestReceiptsFollowPrivacyRules(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	room := a.dm(b)
	m := a.send(room, map[string]any{"body": "hello"})
	b.mustCall("POST", "/v1/chat/delivered", map[string]any{"rooms": map[string]int64{room: m.ID}}, 204, nil)
	b.mustCall("POST", "/v1/rooms/"+room+"/read", map[string]any{"message_id": m.ID}, 204, nil)
	seen := func() (read, delivered int64) {
		for _, r := range a.sync(nil).Rooms {
			if r.ID == room {
				for _, mem := range r.Members {
					if mem.ID == b.id.String() {
						return mem.Read, mem.Delivered
					}
				}
			}
		}
		t.Fatal("room missing")
		return
	}
	if read, del := seen(); read != m.ID || del != m.ID {
		t.Fatalf("receipts %d %d", read, del)
	}
	b.mustCall("PUT", "/v1/privacy/rules/read_receipts", map[string]any{"audience": "nobody"}, 204, nil)
	if read, del := seen(); read != 0 || del != m.ID {
		t.Fatalf("read receipt leaked: %d %d", read, del)
	}
	// a per-person exception wins over the rule
	b.mustCall("PUT", "/v1/privacy/people/"+a.id.String(), map[string]any{"overrides": map[string]bool{"read_receipts": true}}, 204, nil)
	if read, _ := seen(); read != m.ID {
		t.Fatalf("exception ignored: %d", read)
	}
	b.mustCall("PUT", "/v1/privacy/rules/message_me", map[string]any{"audience": "except", "people": []uuid.UUID{a.id}}, 204, nil)
	a.mustCall("POST", "/v1/rooms/"+room+"/messages", map[string]any{"body": "let me in"}, 403, nil)
}

func TestGroupRulesMentionsPollsAndForwarding(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	var g struct{ ID string }
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "group", "name": "Cousins", "user_ids": []uuid.UUID{b.id}}, 201, &g)

	a.mustCall("PATCH", "/v1/rooms/"+g.ID, map[string]any{"send_policy": "admins"}, 204, nil)
	b.mustCall("POST", "/v1/rooms/"+g.ID+"/messages", map[string]any{"body": "me"}, 403, nil)
	a.mustCall("PATCH", "/v1/rooms/"+g.ID, map[string]any{"send_policy": "all", "slow_seconds": 60}, 204, nil)
	first := b.send(g.ID, map[string]any{"body": "one", "client_id": "s1"})
	b.mustCall("POST", "/v1/rooms/"+g.ID+"/messages", map[string]any{"body": "two"}, 429, nil)
	b.send(g.ID, map[string]any{"body": "one", "client_id": "s1"}) // a retry is never slowed
	a.mustCall("PATCH", "/v1/rooms/"+g.ID, map[string]any{"slow_seconds": 0}, 204, nil)

	var topic struct{ ID string }
	a.mustCall("POST", "/v1/rooms/"+g.ID+"/topics", map[string]any{"name": "News", "admin_only": true}, 201, &topic)
	b.mustCall("POST", "/v1/rooms/"+g.ID+"/messages", map[string]any{"body": "x", "topic_id": topic.ID}, 403, nil)

	m := a.send(g.ID, map[string]any{"body": "@all dinner?", "mention_all": true})
	if len(m.Mentions) != 1 || m.Mentions[0] != b.id.String() {
		t.Fatalf("mentions %v", m.Mentions)
	}
	poll := a.send(g.ID, map[string]any{"kind": "poll", "meta": map[string]any{"poll": map[string]any{"question": "When?", "options": []string{"Fri", "Sat"}}}})
	vote := fmt.Sprintf("/v1/messages/%d/vote", poll.ID)
	b.mustCall("PUT", vote, map[string]any{"options": []int{0, 1}}, 400, nil)
	b.mustCall("PUT", vote, map[string]any{"options": []int{1}}, 204, nil)
	var list []testMsg
	a.mustCall("GET", "/v1/rooms/"+g.ID+"/messages", nil, 200, &list)
	if list[0].ID != poll.ID || len(list[0].Votes) != 1 {
		t.Fatalf("votes %+v", list[0])
	}

	dm := a.dm(b)
	b.mustCall("PUT", "/v1/privacy/rules/forward_my_messages", map[string]any{"audience": "nobody"}, 204, nil)
	a.mustCall("POST", "/v1/messages/forward", map[string]any{"message_ids": []int64{first.ID}, "room_ids": []string{dm}}, 403, nil)
	a.mustCall("POST", "/v1/messages/forward", map[string]any{"message_ids": []int64{m.ID}, "room_ids": []string{dm}}, 204, nil)
	a.mustCall("GET", "/v1/rooms/"+dm+"/messages", nil, 200, &list)
	if len(list) != 1 || !list[0].Forwarded {
		t.Fatalf("forward %+v", list)
	}

	// invite links
	var inv struct{ Code string }
	b.mustCall("POST", "/v1/rooms/"+g.ID+"/invite", nil, 403, nil)
	a.mustCall("POST", "/v1/rooms/"+g.ID+"/invite", nil, 200, &inv)
	stranger := e.register("stranger")
	stranger.mustCall("POST", "/v1/group-invites/"+inv.Code, nil, 200, nil)
	stranger.mustCall("GET", "/v1/rooms/"+g.ID, nil, 200, nil)
}

func TestScheduledBroadcastAndPerChatPrivacy(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	room := a.dm(b)
	a.mustCall("POST", "/v1/rooms/"+room+"/scheduled", map[string]any{"send_at": time.Now().Add(-time.Minute), "message": map[string]any{"body": "x"}}, 400, nil)
	a.mustCall("POST", "/v1/rooms/"+room+"/scheduled", map[string]any{"send_at": time.Now().Add(time.Hour), "message": map[string]any{"body": "happy birthday"}}, 201, nil)
	e.srv.SendDueMessages(context.Background())
	var list []testMsg
	b.mustCall("GET", "/v1/rooms/"+room+"/messages", nil, 200, &list)
	if len(list) != 0 {
		t.Fatal("sent early")
	}
	e.db.Exec(context.Background(), `UPDATE scheduled_messages SET send_at=now()`)
	e.srv.SendDueMessages(context.Background())
	e.srv.SendDueMessages(context.Background())
	b.mustCall("GET", "/v1/rooms/"+room+"/messages", nil, 200, &list)
	if len(list) != 1 || list[0].Body != "happy birthday" {
		t.Fatalf("scheduled %+v", list)
	}

	var bl struct{ ID string }
	a.mustCall("POST", "/v1/broadcasts", map[string]any{"name": "All", "members": []uuid.UUID{b.id}}, 201, &bl)
	var res struct{ Sent, Skipped int }
	a.mustCall("POST", "/v1/broadcasts/"+bl.ID+"/send", map[string]any{"body": "party at 8"}, 200, &res)
	if res.Sent != 1 {
		t.Fatalf("broadcast %+v", res)
	}
	b.mustCall("POST", "/v1/broadcasts/"+bl.ID+"/send", map[string]any{"body": "not mine"}, 404, nil)

	b.mustCall("PUT", "/v1/rooms/"+room+"/prefs", map[string]any{"locked": true, "hidden": true, "archived": true, "preview": "name"}, 204, nil)
	for _, r := range b.sync(nil).Rooms {
		if r.ID == room && (r.Mine["locked"] != true || r.Mine["hidden"] != true || r.Mine["archived"] != true || r.Mine["preview"] != "name") {
			t.Fatalf("prefs %+v", r.Mine)
		}
	}
	// "delete for me" removes it only from the caller
	b.mustCall("DELETE", fmt.Sprintf("/v1/messages/%d?for=me", list[0].ID), nil, 204, nil)
	b.mustCall("GET", "/v1/rooms/"+room+"/messages", nil, 200, &list)
	if len(list) != 1 {
		t.Fatalf("b should see only the broadcast: %+v", list)
	}
	a.mustCall("GET", "/v1/rooms/"+room+"/messages", nil, 200, &list)
	if len(list) != 2 {
		t.Fatalf("a keeps both: %+v", list)
	}
}

type fakeCalls struct {
	mu  sync.Mutex
	ops []string
}

func (f *fakeCalls) Do(_ context.Context, op string, _, _ uuid.UUID, _ any) (json.RawMessage, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.ops = append(f.ops, op)
	if op == "producers" {
		return json.RawMessage(`[]`), nil
	}
	return json.RawMessage(`{"ok":true}`), nil
}

func TestCallLifecycleAndPermissions(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	outsider := e.register("outsider")
	room := a.dm(b)
	a.mustCall("POST", "/v1/calls", map[string]any{"room_id": room}, 503, nil)
	engine := &fakeCalls{}
	e.srv.Calls = engine

	var call struct {
		ID     string `json:"id"`
		People []struct{ ID, State string }
	}
	a.mustCall("POST", "/v1/calls", map[string]any{"room_id": room}, 201, &call)
	if len(call.People) != 1 || call.People[0].State != "ringing" {
		t.Fatalf("ringing %+v", call)
	}
	outsider.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 404, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/rtc", map[string]any{"op": "produce", "data": map[string]any{}}, 410, nil)
	a.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/rtc", map[string]any{"op": "produce", "data": map[string]any{}}, 200, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/rtc", map[string]any{"op": "close", "data": map[string]any{}}, 400, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/state", map[string]any{"muted": true}, 200, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/leave", nil, 204, nil)
	a.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 410, nil)
	var list []testMsg
	a.mustCall("GET", "/v1/rooms/"+room+"/messages", nil, 200, &list)
	if len(list) != 1 || list[0].Kind != "call" {
		t.Fatalf("call log %+v", list)
	}

	// one to many: only admins speak
	var g struct{ ID string }
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "group", "name": "Town hall", "user_ids": []uuid.UUID{b.id}}, 201, &g)
	b.mustCall("POST", "/v1/calls", map[string]any{"room_id": g.ID, "mode": "broadcast"}, 403, nil)
	a.mustCall("POST", "/v1/calls", map[string]any{"room_id": g.ID, "mode": "broadcast"}, 201, &call)
	a.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, nil)
	var joined struct {
		CanSpeak bool `json:"can_speak"`
	}
	b.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, &joined)
	if joined.CanSpeak {
		t.Fatal("a listener can speak")
	}
	b.mustCall("POST", "/v1/calls/"+call.ID+"/rtc", map[string]any{"op": "produce", "data": map[string]any{}}, 403, nil)
	a.mustCall("PUT", "/v1/calls/"+call.ID+"/speakers/"+b.id.String(), map[string]any{"allow": true}, 204, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/rtc", map[string]any{"op": "produce", "data": map[string]any{}}, 200, nil)

	// a phone that stops checking in is dropped and the empty call closes
	e.db.Exec(context.Background(), `UPDATE call_participants SET seen_at=now()-interval '5 minutes'`)
	e.srv.ReapCalls(context.Background())
	a.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 410, nil)
	if !strings.Contains(strings.Join(engine.ops, ","), "close") {
		t.Fatalf("media server was not told to close: %v", engine.ops)
	}

	b.mustCall("PUT", "/v1/privacy/rules/call_me", map[string]any{"audience": "nobody"}, 204, nil)
	a.mustCall("POST", "/v1/calls", map[string]any{"room_id": room}, 403, nil)
}

func TestQuotesRetriesAndMutingCannotBeAbused(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	var g struct{ ID string }
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "group", "name": "G", "user_ids": []uuid.UUID{b.id}}, 201, &g)
	dm := a.dm(b)

	secret := a.send(g.ID, map[string]any{"body": "self destructing", "expires_in": 60})
	reply := b.send(g.ID, map[string]any{"body": "re", "reply_to": secret.ID})
	if q := reply.Meta["reply"].(map[string]any); q["body"] != "" {
		t.Fatalf("a quote kept disappearing text: %v", q)
	}
	e.db.Exec(context.Background(), `UPDATE messages SET expires_at=now()-interval '1 second' WHERE id=$1`, secret.ID)
	b.mustCall("POST", "/v1/rooms/"+g.ID+"/messages", map[string]any{"body": "re", "reply_to": secret.ID}, 400, nil)

	b.send(g.ID, map[string]any{"body": "mine", "client_id": "reused"})
	b.mustCall("DELETE", "/v1/rooms/"+g.ID+"/members/"+b.id.String(), nil, 204, nil)
	b.mustCall("POST", "/v1/rooms/"+dm+"/messages", map[string]any{"body": "x", "client_id": "reused"}, 400, nil)

	e.srv.Calls = &fakeCalls{}
	a.mustCall("POST", "/v1/rooms/"+g.ID+"/members", map[string]any{"user_ids": []uuid.UUID{b.id}}, 200, nil)
	var call struct{ ID string }
	a.mustCall("POST", "/v1/calls", map[string]any{"room_id": g.ID, "mode": "voiceroom"}, 201, &call)
	a.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, nil)
	a.mustCall("PUT", "/v1/calls/"+call.ID+"/speakers/"+b.id.String(), map[string]any{"allow": false}, 204, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/leave", nil, 204, nil)
	var back struct {
		CanSpeak bool `json:"can_speak"`
	}
	b.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, &back)
	if back.CanSpeak {
		t.Fatal("rejoining gave a silenced person the floor again")
	}

	// a demoted admin loses the floor in a live broadcast, during it and on rejoining
	a.mustCall("POST", "/v1/calls/"+call.ID+"/leave", nil, 204, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/leave", nil, 204, nil)
	role := "/v1/rooms/" + g.ID + "/members/" + b.id.String()
	a.mustCall("PATCH", role, map[string]any{"role": "admin"}, 204, nil)
	a.mustCall("POST", "/v1/calls", map[string]any{"room_id": g.ID, "mode": "broadcast"}, 201, &call)
	a.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, nil)
	a.mustCall("PATCH", role, map[string]any{"role": "member"}, 204, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/rtc", map[string]any{"op": "produce", "data": map[string]any{}}, 403, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/leave", nil, 204, nil)
	b.mustCall("POST", "/v1/calls/"+call.ID+"/join", nil, 200, &back)
	if back.CanSpeak {
		t.Fatal("a demoted admin got the floor back")
	}
}

func TestMessagesCannotPointPhonesAtStrangers(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	room := a.dm(b)
	m := a.send(room, map[string]any{"body": "hi", "meta": map[string]any{"url": "https://evil.example/pixel.png"}})
	if _, ok := m.Meta["url"]; ok {
		t.Fatal("a text message kept a remote address")
	}
	a.mustCall("POST", "/v1/rooms/"+room+"/messages", map[string]any{"kind": "gif", "meta": map[string]any{"url": "https://evil.example/x.gif"}}, 400, nil)
	a.mustCall("POST", "/v1/rooms/"+room+"/messages", map[string]any{"kind": "sticker", "meta": map[string]any{"sticker": map[string]string{"pack": "noto", "id": "../../x"}}}, 400, nil)
	a.send(room, map[string]any{"kind": "sticker", "meta": map[string]any{"sticker": map[string]string{"pack": "noto", "id": "1f600"}}})
}

func TestAboutAndOnlineChoicesApplyOutsideChatToo(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	b.mustCall("PATCH", "/v1/me", map[string]any{"bio": "private words", "status": "busy"}, 200, nil)
	read := func() (string, string) {
		var members []struct {
			User struct{ ID, Bio, Status string }
		}
		a.mustCall("GET", "/v1/circles/"+cid+"/members", nil, 200, &members)
		for _, m := range members {
			if m.User.ID == b.id.String() {
				return m.User.Bio, m.User.Status
			}
		}
		t.Fatal("member missing")
		return "", ""
	}
	if bio, _ := read(); bio != "private words" {
		t.Fatalf("bio %q", bio)
	}
	b.mustCall("PUT", "/v1/privacy/rules/about", map[string]any{"audience": "nobody"}, 204, nil)
	if bio, status := read(); bio != "" || status != "" {
		t.Fatalf("about leaked in the member list: %q %q", bio, status)
	}
	var profile struct{ User map[string]any }
	a.mustCall("GET", "/v1/users/"+b.id.String()+"/profile", nil, 200, &profile)
	if _, ok := profile.User["bio"]; ok {
		t.Fatalf("about leaked in the profile: %v", profile.User)
	}
}

func TestVoicePlayedStaysPrivateAfterReload(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	room := a.dm(b)
	m := a.send(room, map[string]any{"kind": "voice", "media_key": "chat/" + a.id.String() + "/" + uuid.NewString()})
	b.mustCall("PUT", "/v1/privacy/rules/voice_played", map[string]any{"audience": "except", "people": []uuid.UUID{a.id}}, 204, nil)
	b.mustCall("POST", fmt.Sprintf("/v1/messages/%d/viewed", m.ID), nil, 204, nil)
	played := func(u *user) bool {
		var list []struct{ Viewed bool }
		u.mustCall("GET", "/v1/rooms/"+room+"/messages", nil, 200, &list)
		return list[0].Viewed
	}
	if played(a) {
		t.Fatal("the sender learned it was played")
	}
	if !played(b) {
		t.Fatal("the listener lost their own played mark")
	}
	b.mustCall("PUT", "/v1/privacy/rules/voice_played", map[string]any{"audience": "only", "people": []uuid.UUID{a.id}}, 204, nil)
	if !played(a) {
		t.Fatal("an allowed sender cannot see it was played")
	}
}
