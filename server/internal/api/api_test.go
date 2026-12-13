package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"within/server/internal/api"
	"within/server/internal/db"
	"within/server/internal/hub"
	"within/server/internal/mail"
	"within/server/internal/media"
	"within/server/internal/push"
)

func TestMain(m *testing.M) {
	slog.SetDefault(slog.New(slog.NewTextHandler(io.Discard, nil)))
	os.Exit(m.Run())
}

type captureSender struct {
	mu   sync.Mutex
	sent []push.Notification
}

func (c *captureSender) Send(_ context.Context, _ string, n push.Notification) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sent = append(c.sent, n)
	return nil
}
func (c *captureSender) count() int { c.mu.Lock(); defer c.mu.Unlock(); return len(c.sent) }
func (c *captureSender) has(body string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, n := range c.sent {
		if strings.Contains(n.Body, body) {
			return true
		}
	}
	return false
}

type env struct {
	db   *pgxpool.Pool
	rdb  *redis.Client
	t    *testing.T
	srv  *api.Server
	ts   *httptest.Server
	push *captureSender
	mail *mail.Fake
}

func newEnv(t *testing.T) *env {
	dsn := os.Getenv("WITHIN_TEST_DSN")
	if dsn == "" {
		t.Skip("WITHIN_TEST_DSN not set")
	}
	ctx := context.Background()
	pool, err := db.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DROP SCHEMA public CASCADE; CREATE SCHEMA public`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil { // idempotent
		t.Fatal(err)
	}
	rurl := os.Getenv("WITHIN_TEST_REDIS")
	if rurl == "" {
		t.Skip("WITHIN_TEST_REDIS not set")
	}
	ropt, err := redis.ParseURL(rurl)
	if err != nil {
		t.Fatal(err)
	}
	rdb := redis.NewClient(ropt)
	if err := rdb.FlushDB(ctx).Err(); err != nil {
		t.Fatal(err)
	}
	cs := &captureSender{}
	secret := []byte("0123456789abcdef0123456789abcdef")
	srv := api.New(pool, rdb, secret, hub.New(), &push.Router{IOS: cs}, media.Fake{})
	fm := &mail.Fake{}
	srv.Mail, srv.MailInterval = fm, 0
	bg, stop := context.WithCancel(ctx)
	srv.Start(bg)
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() { ts.Close(); stop(); rdb.Close(); pool.Close() })
	return &env{t: t, srv: srv, ts: ts, push: cs, db: pool, rdb: rdb, mail: fm}
}

type user struct {
	id          uuid.UUID
	access, ref string
	e           *env
}

func (e *env) call(method, path, token string, body any, out any) int {
	e.t.Helper()
	var rd *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	} else {
		rd = bytes.NewReader(nil)
	}
	req, _ := http.NewRequest(method, e.ts.URL+path, rd)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer resp.Body.Close()
	if out != nil {
		json.NewDecoder(resp.Body).Decode(out)
	}
	return resp.StatusCode
}

func (e *env) register(name string) *user {
	e.t.Helper()
	var r struct {
		AccessToken  string                 `json:"access_token"`
		RefreshToken string                 `json:"refresh_token"`
		User         struct{ ID uuid.UUID } `json:"user"`
	}
	code := e.call("POST", "/v1/auth/register", "", map[string]string{
		"email": name + "@example.com", "password": "password123", "username": name, "display_name": strings.Title(name)}, &r)
	if code != 201 {
		e.t.Fatalf("register %s: %d", name, code)
	}
	u := &user{id: r.User.ID, access: r.AccessToken, ref: r.RefreshToken, e: e}
	// give every user an iOS device so pushes are observable
	e.call("PUT", "/v1/me/device", u.access, map[string]string{"platform": "ios", "push_token": "token-" + name + "-0123456789abcdef"}, nil)
	return u
}

func (u *user) call(method, path string, body, out any) int {
	return u.e.call(method, path, u.access, body, out)
}

func (u *user) circle(name string) (id, code string) {
	var c struct {
		ID         string `json:"id"`
		InviteCode string `json:"invite_code"`
	}
	if u.call("POST", "/v1/circles", map[string]string{"name": name}, &c) != 201 {
		u.e.t.Fatal("create circle failed")
	}
	return c.ID, c.InviteCode
}

func point(lat, lng float64, ts time.Time) map[string]any {
	return map[string]any{"ts": ts.UTC().Format(time.RFC3339Nano), "lat": lat, "lng": lng, "accuracy": 10, "speed": 0, "battery": 80}
}

func eventually(t *testing.T, what string, f func() bool) {
	t.Helper()
	for i := 0; i < 100; i++ {
		if f() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// Review Focus #1: a rotated refresh token that is replayed must revoke the whole session.
func TestRefreshRotationAndReuseDetection(t *testing.T) {
	e := newEnv(t)
	u := e.register("alice")
	var r1 struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
	}
	if c := e.call("POST", "/v1/auth/refresh", "", map[string]string{"refresh_token": u.ref}, &r1); c != 200 || r1.RefreshToken == u.ref {
		t.Fatalf("rotate failed: %d", c)
	}
	// a retry soon after (the answer was lost) is welcome; the same token much later is theft and kills the session
	e.db.Exec(context.Background(), `UPDATE sessions SET last_used_at=now()-interval '1 hour'`)
	// replay the OLD token: must fail and kill the session
	if c := e.call("POST", "/v1/auth/refresh", "", map[string]string{"refresh_token": u.ref}, nil); c != 401 {
		t.Fatalf("reuse accepted: %d", c)
	}
	if c := e.call("POST", "/v1/auth/refresh", "", map[string]string{"refresh_token": r1.RefreshToken}, nil); c != 401 {
		t.Fatalf("session should be revoked after reuse, got %d", c)
	}
	if c := e.call("GET", "/v1/me", r1.AccessToken, nil, nil); c != 401 {
		t.Fatalf("access token of revoked session still works: %d", c)
	}
}

func TestRegisterLoginValidationAndDuplicate(t *testing.T) {
	e := newEnv(t)
	e.register("bob")
	if c := e.call("POST", "/v1/auth/register", "", map[string]string{"email": "bob@example.com", "password": "password123", "username": "bob2"}, nil); c != 409 {
		t.Fatalf("duplicate email: %d", c)
	}
	if c := e.call("POST", "/v1/auth/register", "", map[string]string{"email": "x@example.com", "password": "short", "username": "xx1"}, nil); c != 400 {
		t.Fatalf("short password: %d", c)
	}
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "bob@example.com", "password": "nope"}, nil); c != 401 {
		t.Fatalf("bad login: %d", c)
	}
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "BOB@example.com", "password": "password123"}, nil); c != 200 {
		t.Fatalf("login: %d", c)
	}
}

// Review Focus #2: outsiders cannot read a circle's members, places, history, or chat.
func TestOutsiderCannotReadCircleData(t *testing.T) {
	e := newEnv(t)
	a, mallory := e.register("amy"), e.register("mallory")
	cid, _ := a.circle("Family")
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(12.9, 77.6, time.Now())}}, nil)
	a.call("POST", "/v1/circles/"+cid+"/places", map[string]any{"name": "Home", "lat": 12.9, "lng": 77.6, "radius": 100}, nil)
	for _, path := range []string{
		"/v1/circles/" + cid + "/members", "/v1/circles/" + cid + "/places", "/v1/circles/" + cid + "/events",
		"/v1/users/" + a.id.String() + "/history", "/v1/users/" + a.id.String() + "/trips", "/v1/users/" + a.id.String(),
	} {
		if c := mallory.call("GET", path, nil, nil); c != 403 && c != 404 {
			t.Errorf("outsider got %d on %s", c, path)
		}
	}
	var rooms []struct{ ID string }
	a.call("GET", "/v1/rooms", nil, &rooms)
	if len(rooms) != 1 {
		t.Fatalf("expected circle room, got %d", len(rooms))
	}
	if c := mallory.call("GET", "/v1/rooms/"+rooms[0].ID+"/messages", nil, nil); c != 403 {
		t.Errorf("outsider read chat: %d", c)
	}
	if c := mallory.call("POST", "/v1/rooms/"+rooms[0].ID+"/messages", map[string]string{"body": "hi"}, nil); c != 403 {
		t.Errorf("outsider posted chat: %d", c)
	}
	if c := mallory.call("POST", "/v1/circles/"+cid+"/sos", map[string]string{}, nil); c != 403 {
		t.Errorf("outsider sent SOS: %d", c)
	}
	if c := mallory.call("POST", "/v1/circles/join", map[string]string{"code": "WRONGCODE"}, nil); c != 404 {
		t.Errorf("bad invite code: %d", c)
	}
}

// Review Focus #4: a member who paused sharing is invisible to the circle.
func TestPausedSharingHidesLocation(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("ann"), e.register("ben")
	cid, code := a.circle("Duo")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(12.9, 77.6, time.Now())}}, nil)

	type mem struct {
		User     struct{ ID string }    `json:"user"`
		Location *struct{ Lat float64 } `json:"location"`
	}
	find := func() *mem {
		var ms []mem
		b.call("GET", "/v1/circles/"+cid+"/members", nil, &ms)
		for i := range ms {
			if ms[i].User.ID == a.id.String() {
				return &ms[i]
			}
		}
		return nil
	}
	if m := find(); m == nil || m.Location == nil {
		t.Fatal("ben should see ann's location while sharing")
	}
	a.call("PUT", "/v1/circles/"+cid+"/sharing", map[string]bool{"sharing": false}, nil)
	if m := find(); m == nil || m.Location != nil {
		t.Fatal("location leaked while sharing is paused")
	}
	if c := b.call("GET", "/v1/users/"+a.id.String()+"/history", nil, nil); c != 404 {
		t.Fatalf("history leaked while paused: %d", c)
	}
}

// Review Focus #3: duplicate/out-of-order points don't corrupt history or re-fire alerts.
func TestGeofenceArriveLeaveDedupeAndOutOfOrder(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("kid"), e.register("parent")
	cid, code := a.circle("Home Circle")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	b.call("POST", "/v1/circles/"+cid+"/places", map[string]any{"name": "School", "lat": 12.9000, "lng": 77.6000, "radius": 100}, nil)

	now := time.Now().Add(-time.Hour)
	far, near := 12.9200, 12.9000                                                               // ~2.2 km away, then inside
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(far, 77.6, now)}}, nil) // first observation: silent
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(near, 77.6, now.Add(time.Minute))}}, nil)
	e.srv.Wait()
	eventually(t, "arrive push", func() bool { return e.push.has("arrived at School") })

	// same point again + an OLDER point must not produce another alert or move the last location
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(near, 77.6, now.Add(time.Minute)), point(far, 77.6, now.Add(30*time.Second))}}, nil)
	e.srv.Wait()
	var hist []map[string]any
	b.call("GET", "/v1/users/"+a.id.String()+"/history?from="+now.Add(-time.Hour).UTC().Format(time.RFC3339)+"&to="+time.Now().UTC().Format(time.RFC3339), nil, &hist)
	if len(hist) != 3 {
		t.Fatalf("history should hold 3 unique points, got %d", len(hist))
	}
	var evs []struct{ Kind string }
	b.call("GET", "/v1/circles/"+cid+"/events", nil, &evs)
	arrives := 0
	for _, ev := range evs {
		if ev.Kind == "arrive" {
			arrives++
		}
	}
	if arrives != 1 {
		t.Fatalf("expected exactly 1 arrive event, got %d", arrives)
	}
	// leaving fires one leave
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(far, 77.6, now.Add(10*time.Minute))}}, nil)
	e.srv.Wait()
	eventually(t, "leave push", func() bool { return e.push.has("left School") })
}

func TestInvalidLocationPointsAreDropped(t *testing.T) {
	e := newEnv(t)
	a := e.register("zed")
	var out struct{ Accepted int }
	a.call("POST", "/v1/location", map[string]any{"points": []any{
		map[string]any{"ts": time.Now().UTC().Format(time.RFC3339), "lat": 91, "lng": 0},
		map[string]any{"ts": time.Now().Add(time.Hour).UTC().Format(time.RFC3339), "lat": 1, "lng": 1},
		point(1, 1, time.Now()),
	}}, &out)
	if out.Accepted != 1 {
		t.Fatalf("accepted %d, want 1", out.Accepted)
	}
}

func TestChatDMFlowAndIdempotentSend(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("cat"), e.register("dan")
	_, code := a.circle("Pals")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	var room struct{ ID string }
	if c := a.call("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{b.id.String()}}, &room); c != 201 {
		t.Fatalf("create dm: %d", c)
	}
	var again struct{ ID string }
	b.call("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{a.id.String()}}, &again)
	if again.ID != room.ID {
		t.Fatal("DM not reused")
	}
	e.srv.Wait()
	pushesBefore := e.push.count()
	msg := map[string]any{"body": "hello", "client_id": "c1"}
	var m1, m2 struct{ ID int64 }
	a.call("POST", "/v1/rooms/"+room.ID+"/messages", msg, &m1)
	a.call("POST", "/v1/rooms/"+room.ID+"/messages", msg, &m2)
	if m1.ID == 0 || m1.ID != m2.ID {
		t.Fatalf("retry created a duplicate: %d vs %d", m1.ID, m2.ID)
	}
	e.srv.Wait()
	if got := e.push.count() - pushesBefore; got != 1 {
		t.Fatalf("expected exactly 1 push for the message, got %d", got)
	}
	var msgs []struct{ Body string }
	b.call("GET", "/v1/rooms/"+room.ID+"/messages", nil, &msgs)
	if len(msgs) != 1 || msgs[0].Body != "hello" {
		t.Fatalf("bad history %+v", msgs)
	}
	var rooms []struct{ Unread int }
	b.call("GET", "/v1/rooms", nil, &rooms)
	unread := 0
	for _, r := range rooms {
		unread += r.Unread
	}
	if unread != 1 {
		t.Fatalf("unread=%d", unread)
	}
	// DM with someone who shares no circle is refused
	c := e.register("eve")
	if code := a.call("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{c.id.String()}}, nil); code != 403 {
		t.Fatalf("dm with stranger: %d", code)
	}
}

func TestViewOnceSnapIsSingleUse(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("sue"), e.register("tom")
	_, code := a.circle("Snappers")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	var room struct{ ID string }
	a.call("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{b.id.String()}}, &room)
	var up struct{ Key string }
	if c := a.call("POST", "/v1/media/upload", map[string]any{"content_type": "image/jpeg", "size": 1000, "purpose": "snap"}, &up); c != 200 {
		t.Fatalf("upload: %d", c)
	}
	if c := a.call("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"kind": "snap", "media_key": up.Key, "view_once": true}, nil); c != 201 {
		t.Fatalf("snap: %d", c)
	}
	// a snap must not reference someone else's upload
	if c := b.call("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"kind": "snap", "media_key": up.Key}, nil); c != 400 {
		t.Fatalf("stole key: %d", c)
	}
	if c := b.call("POST", "/v1/media/sign", map[string]string{"key": up.Key}, nil); c != 200 {
		t.Fatalf("first view: %d", c)
	}
	if c := b.call("POST", "/v1/media/sign", map[string]string{"key": up.Key}, nil); c != 404 {
		t.Fatalf("second view should be refused, got %d", c)
	}
	if c := a.call("POST", "/v1/media/sign", map[string]string{"key": up.Key}, nil); c != 200 {
		t.Fatalf("sender can always view own upload: %d", c)
	}
	mallory := e.register("mal")
	if c := mallory.call("POST", "/v1/media/sign", map[string]string{"key": up.Key}, nil); c != 404 {
		t.Fatalf("stranger signed media: %d", c)
	}
	if c := a.call("POST", "/v1/media/upload", map[string]any{"content_type": "text/html", "size": 10, "purpose": "chat"}, nil); c != 400 {
		t.Fatalf("html upload allowed: %d", c)
	}
}

func TestSOSPushesCriticalToCircle(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("sos"), e.register("helper")
	cid, code := a.circle("Safety")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	e.srv.Wait()
	before := e.push.count()
	if c := a.call("POST", "/v1/circles/"+cid+"/sos", map[string]any{"lat": 12.9, "lng": 77.6}, nil); c != 204 {
		t.Fatalf("sos: %d", c)
	}
	e.srv.Wait()
	e.push.mu.Lock()
	defer e.push.mu.Unlock()
	if len(e.push.sent) != before+1 || !e.push.sent[len(e.push.sent)-1].Critical {
		t.Fatalf("expected one critical push, sent=%d before=%d", len(e.push.sent), before)
	}
}

func TestLeaveTransfersAdminAndDeleteAccountKeepsCircle(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("owner"), e.register("member")
	cid, code := a.circle("Keep")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	if c := a.call("DELETE", "/v1/me", map[string]string{"password": "wrong"}, nil); c != 403 {
		t.Fatalf("delete with wrong password: %d", c)
	}
	if c := a.call("DELETE", "/v1/me", map[string]string{"password": "password123"}, nil); c != 202 {
		t.Fatalf("delete should be scheduled: %d", c)
	}
	// the account stays for seven days; once that is over the purge hands the circle over
	if _, err := e.db.Exec(context.Background(), `UPDATE users SET deletion_due_at=now()-interval '1 minute' WHERE id=$1`, a.id); err != nil {
		t.Fatal(err)
	}
	if err := e.srv.PurgeUser(context.Background(), a.id); err != nil {
		t.Fatal(err)
	}
	var cs []struct{ ID, Role string }
	b.call("GET", "/v1/circles", nil, &cs)
	if len(cs) != 1 || cs[0].ID != cid || cs[0].Role != "admin" {
		t.Fatalf("circle should survive and member become admin: %+v", cs)
	}
}

// Review Focus #5: unauthenticated sockets are refused; a connected socket delivers live location.
func TestWebSocketAuthAndLiveLocation(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("wsa"), e.register("wsb")
	_, code := a.circle("Live")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)

	wsURL := "ws" + strings.TrimPrefix(e.ts.URL, "http") + "/v1/ws"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, resp, err := websocket.Dial(ctx, wsURL, nil); err == nil || resp == nil || resp.StatusCode != 401 {
		t.Fatalf("unauthenticated socket accepted (err=%v)", err)
	}
	conn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + b.access}}})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(12.91, 77.61, time.Now())}}, nil)
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("no live location frame: %v", err)
		}
		var f struct {
			T string
			U string
			D struct{ Lat float64 }
		}
		json.Unmarshal(data, &f)
		if f.T == "loc" {
			if f.U != a.id.String() || f.D.Lat != 12.91 {
				t.Fatalf("bad frame %s", data)
			}
			break
		}
	}
	// oversized frame closes the connection
	big := bytes.Repeat([]byte("x"), 70<<10)
	conn.Write(ctx, websocket.MessageText, big)
	if _, _, err := conn.Read(ctx); err == nil {
		t.Fatal("oversized frame did not close the socket")
	}
	_ = fmt.Sprint
}

func TestMediaKeyRules(t *testing.T) {
	e := newEnv(t)
	a := e.register("kay")
	var up struct{ Key string }
	if c := a.call("POST", "/v1/media/upload", map[string]any{"content_type": "image/png", "size": 5, "purpose": "avatar"}, &up); c != 200 || !strings.HasPrefix(up.Key, "avatar/"+a.id.String()+"/") {
		t.Fatalf("avatar upload %d key=%s", c, up.Key)
	}
	if c := a.call("PATCH", "/v1/me", map[string]any{"avatar_key": up.Key}, nil); c != 200 {
		t.Fatalf("set avatar: %d", c)
	}
	if c := a.call("PATCH", "/v1/me", map[string]any{"avatar_key": "avatar/" + uuid.NewString() + "/" + uuid.NewString()}, nil); c != 400 {
		t.Fatalf("avatar of someone else accepted: %d", c)
	}
	for _, bad := range []string{"../etc/passwd", "snap/../x", "u/x/y", "snap/" + a.id.String()} {
		if c := a.call("POST", "/v1/media/sign", map[string]string{"key": bad}, nil); c != 404 {
			t.Errorf("sign %q = %d", bad, c)
		}
	}
	if c := a.call("POST", "/v1/media/upload", map[string]any{"content_type": "image/png", "size": 5, "purpose": "x"}, nil); c != 400 {
		t.Fatalf("bad purpose: %d", c)
	}
}
