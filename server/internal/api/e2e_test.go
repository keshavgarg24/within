package api_test

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"strconv"
	"strings"
	"testing"
	"time"
)

func publishKeys(u *user, device string, want int, tamper bool) {
	u.e.t.Helper()
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	msg := make([]byte, 32)
	rand.Read(msg)
	key := base64.StdEncoding.EncodeToString(msg)
	sig := ed25519.Sign(priv, []byte("within-msgkey|"+device+"|1|"+key))
	if tamper {
		sig[0] ^= 1
	}
	u.mustCall("PUT", "/v1/e2e/keys", map[string]any{"device_id": device, "sign_pub": base64.StdEncoding.EncodeToString(pub), "key_id": 1, "pub": key, "sig": base64.StdEncoding.EncodeToString(sig)}, want, nil)
}

func sealed(devices ...string) map[string]any {
	w := map[string]any{}
	for _, d := range devices {
		w[d] = "wrapped"
	}
	return map[string]any{"enc": map[string]any{"v": 1, "c": "ciphertext", "w": w}}
}

func TestEncryptedMessagesMustReachEveryPhoneAndStayUnreadable(t *testing.T) {
	e := newEnv(t)
	a, b, eve := e.register("alice"), e.register("bob"), e.register("eve")
	befriend(t, a, b)
	room := a.dm(b)
	devA, devB := strings.Repeat("a", 32), strings.Repeat("b", 32)

	publishKeys(a, devA, 400, true) // a key not signed by its identity is refused
	publishKeys(a, devA, 204, false)
	publishKeys(b, devB, 204, false)

	var keys map[string][]map[string]any
	a.mustCall("GET", "/v1/rooms/"+room+"/keys", nil, 200, &keys)
	if len(keys) != 2 || len(keys[b.id.String()]) != 1 {
		t.Fatalf("keys = %v", keys)
	}
	eve.mustCall("GET", "/v1/rooms/"+room+"/keys", nil, 403, nil)

	path := "/v1/rooms/" + room + "/messages"
	a.mustCall("POST", path, map[string]any{"kind": "text", "meta": sealed(devA)}, 409, nil)                       // bob's phone left out
	a.mustCall("POST", path, map[string]any{"kind": "text", "body": "leak", "meta": sealed(devA, devB)}, 400, nil) // readable text beside the ciphertext
	m := a.send(room, map[string]any{"kind": "text", "meta": sealed(devA, devB)})
	if m.Body != "" || m.Meta["enc"] == nil {
		t.Fatalf("stored = %+v", m)
	}
	eventually(t, "a push that says nothing about the content", func() bool {
		e.push.mu.Lock()
		defer e.push.mu.Unlock()
		for _, p := range e.push.sent {
			if p.Body == "New message" && p.Category == "private" {
				return true
			}
		}
		return false
	})
	// an edit of an encrypted message may not turn it into readable text
	a.mustCall("PATCH", "/v1/messages/"+strconv.FormatInt(m.ID, 10), map[string]any{"body": "now readable"}, 400, nil)
	a.mustCall("PATCH", "/v1/messages/"+strconv.FormatInt(m.ID, 10), map[string]any{"enc": sealed(devA, devB)["enc"]}, 204, nil)
}

func TestLiveLocationInAChat(t *testing.T) {
	e := newEnv(t)
	a, b, eve := e.register("alice"), e.register("bob"), e.register("eve")
	befriend(t, a, b)
	room := a.dm(b)
	path := "/v1/rooms/" + room
	a.mustCall("POST", path+"/messages", map[string]any{"kind": "location", "meta": map[string]any{"lat": 1.0, "lng": 2.0, "live": map[string]any{"minutes": 90000}}}, 400, nil)
	a.send(room, map[string]any{"kind": "location", "meta": map[string]any{"lat": 12.9, "lng": 77.6, "live": map[string]any{"minutes": 15}}})
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(12.91, 77.61, time.Now())}}, 200, nil)

	var live []struct {
		Lat *float64 `json:"lat"`
	}
	b.mustCall("GET", path+"/live", nil, 200, &live)
	if len(live) != 1 || live[0].Lat == nil || *live[0].Lat != 12.91 {
		t.Fatalf("live = %+v", live)
	}
	eve.mustCall("GET", path+"/live", nil, 403, nil)
	a.mustCall("DELETE", path+"/live", nil, 204, nil)
	b.mustCall("GET", path+"/live", nil, 200, &live)
	if len(live) != 0 {
		t.Fatalf("still live after stopping: %+v", live)
	}

	// deleting the message ends the share
	m := a.send(room, map[string]any{"kind": "location", "meta": map[string]any{"lat": 12.9, "lng": 77.6, "live": map[string]any{"minutes": 60}}})
	a.mustCall("DELETE", "/v1/messages/"+strconv.FormatInt(m.ID, 10), nil, 204, nil)
	b.mustCall("GET", path+"/live", nil, 200, &live)
	if len(live) != 0 {
		t.Fatalf("still live after the message was deleted: %+v", live)
	}
	// and a block hides it
	a.send(room, map[string]any{"kind": "location", "meta": map[string]any{"lat": 12.9, "lng": 77.6, "live": map[string]any{"minutes": 60}}})
	if _, err := e.db.Exec(context.Background(), `INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2)`, a.id, b.id); err != nil {
		t.Fatal(err)
	}
	b.mustCall("GET", path+"/live", nil, 200, &live)
	if len(live) != 0 {
		t.Fatalf("a blocked person still sees the position: %+v", live)
	}
}

func TestEncryptedPollKeepsItsOneAnswerRule(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("alice"), e.register("bob")
	befriend(t, a, b)
	room := a.dm(b)
	meta := sealed(strings.Repeat("a", 32))
	meta["poll_count"] = 3
	m := a.send(room, map[string]any{"kind": "poll", "meta": meta})
	vote := "/v1/messages/" + strconv.FormatInt(m.ID, 10) + "/vote"
	b.mustCall("PUT", vote, map[string]any{"options": []int{0, 1}}, 400, nil)
	b.mustCall("PUT", vote, map[string]any{"options": []int{2}}, 204, nil)
}
