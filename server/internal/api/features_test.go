package api_test

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"within/server/internal/api"
	"within/server/internal/hub"
	"within/server/internal/media"
	"within/server/internal/push"
)

// ---------- helpers ----------

func (e *env) dialWS(token string) *websocket.Conn {
	e.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	url := "ws" + strings.TrimPrefix(e.ts.URL, "http") + "/v1/ws"
	c, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + token}}})
	if err != nil {
		e.t.Fatal(err)
	}
	e.t.Cleanup(func() { c.CloseNow() })
	return c
}

func wsSend(t *testing.T, c *websocket.Conn, v any) {
	t.Helper()
	b, _ := json.Marshal(v)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := c.Write(ctx, websocket.MessageText, b); err != nil {
		t.Fatal(err)
	}
}

// waitFrame reads frames until one of type typ arrives.
func waitFrame(t *testing.T, c *websocket.Conn, typ string) map[string]any {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		_, data, err := c.Read(ctx)
		if err != nil {
			t.Fatalf("waiting for %q frame: %v", typ, err)
		}
		var f map[string]any
		json.Unmarshal(data, &f)
		if f["t"] == typ {
			return f
		}
	}
}

func (u *user) mustCall(method, path string, body any, want int, out any) {
	u.e.t.Helper()
	if got := u.call(method, path, body, out); got != want {
		u.e.t.Fatalf("%s %s = %d, want %d", method, path, got, want)
	}
}

func befriend(t *testing.T, a, b *user) {
	t.Helper()
	a.mustCall("POST", "/v1/friends", map[string]any{"user_id": b.id}, 201, nil)
	b.mustCall("POST", "/v1/friends/"+a.id.String()+"/accept", nil, 200, nil)
}

// ---------- Google sign-in ----------

type fakeGoogle struct {
	key *rsa.PrivateKey
	ts  *httptest.Server
}

func newFakeGoogle(t *testing.T) *fakeGoogle {
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	f := &fakeGoogle{key: key}
	f.ts = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kid": "k1", "kty": "RSA", "alg": "RS256",
			"n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
			"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}}})
	}))
	t.Cleanup(f.ts.Close)
	return f
}

func (f *fakeGoogle) token(t *testing.T, key *rsa.PrivateKey, claims jwt.MapClaims) string {
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = "k1"
	s, err := tok.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func (f *fakeGoogle) claims(email string) jwt.MapClaims {
	return jwt.MapClaims{"iss": "https://accounts.google.com", "aud": "client-ios", "sub": "g-" + email, "email": email,
		"email_verified": true, "name": "Gina Google", "exp": time.Now().Add(time.Hour).Unix()}
}

func TestGoogleSignInSignupLoginTakeoverAndRejections(t *testing.T) {
	e := newEnv(t)
	fg := newFakeGoogle(t)

	// not configured -> 503
	if c := e.call("POST", "/v1/auth/google", "", map[string]string{"id_token": "x"}, nil); c != 503 {
		t.Fatalf("unconfigured: %d", c)
	}
	g := api.NewGoogle([]string{"client-ios", "client-web"})
	g.JWKSURL = fg.ts.URL
	e.srv.Google = g

	type resp struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		User         struct {
			ID       uuid.UUID
			Username string
			Email    string
		} `json:"user"`
	}
	var r1, r2 resp
	if c := e.call("POST", "/v1/auth/google", "", map[string]string{"id_token": fg.token(t, fg.key, fg.claims("gina@gmail.com"))}, &r1); c != 201 {
		t.Fatalf("signup: %d", c)
	}
	if r1.User.Email != "gina@gmail.com" || len(r1.User.Username) < 3 {
		t.Fatalf("bad user %+v", r1.User)
	}
	if c := e.call("POST", "/v1/auth/google", "", map[string]string{"id_token": fg.token(t, fg.key, fg.claims("gina@gmail.com"))}, &r2); c != 200 || r2.User.ID != r1.User.ID {
		t.Fatalf("second login: %d same=%v", c, r2.User.ID == r1.User.ID)
	}
	if c := e.call("GET", "/v1/me", r1.AccessToken, nil, nil); c != 200 {
		t.Fatalf("google session unusable: %d", c)
	}
	// A Google-only account has no usable password.
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "gina@gmail.com", "password": "!"}, nil); c != 401 {
		t.Fatalf("password login on google account: %d", c)
	}

	// Pre-registration attack: someone registers victim@gmail.com with a password; the real owner signs in with Google.
	attacker := e.register("victim") // registers victim@example.com
	var r3 resp
	if c := e.call("POST", "/v1/auth/google", "", map[string]string{"id_token": fg.token(t, fg.key, fg.claims("victim@example.com"))}, &r3); c != 200 {
		t.Fatalf("takeover login: %d", c)
	}
	if r3.User.ID != attacker.id {
		t.Fatal("expected the existing account to be claimed by the verified Google owner")
	}
	if c := e.call("POST", "/v1/auth/refresh", "", map[string]string{"refresh_token": attacker.ref}, nil); c != 401 {
		t.Fatalf("attacker's refresh token survived: %d", c)
	}
	if c := e.call("GET", "/v1/me", attacker.access, nil, nil); c != 401 {
		t.Fatalf("attacker's access token survived: %d", c)
	}
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "victim@example.com", "password": "password123"}, nil); c != 401 {
		t.Fatalf("attacker's password still works: %d", c)
	}

	// rejections
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	cases := map[string]string{}
	bad := fg.claims("x@gmail.com")
	bad["aud"] = "someone-elses-client"
	cases["wrong audience"] = fg.token(t, fg.key, bad)
	bad = fg.claims("x@gmail.com")
	bad["email_verified"] = false
	cases["unverified email"] = fg.token(t, fg.key, bad)
	bad = fg.claims("x@gmail.com")
	bad["exp"] = time.Now().Add(-time.Hour).Unix()
	cases["expired"] = fg.token(t, fg.key, bad)
	bad = fg.claims("x@gmail.com")
	bad["iss"] = "https://evil.example"
	cases["wrong issuer"] = fg.token(t, fg.key, bad)
	cases["forged signature"] = fg.token(t, other, fg.claims("x@gmail.com"))
	cases["garbage"] = "not.a.jwt"
	for name, tok := range cases {
		if c := e.call("POST", "/v1/auth/google", "", map[string]string{"id_token": tok}, nil); c != 401 {
			t.Errorf("%s accepted: %d", name, c)
		}
	}
	// alg=none must never verify
	none := jwt.NewWithClaims(jwt.SigningMethodNone, fg.claims("x@gmail.com"))
	none.Header["kid"] = "k1"
	s, _ := none.SignedString(jwt.UnsafeAllowNoneSignatureType)
	if c := e.call("POST", "/v1/auth/google", "", map[string]string{"id_token": s}, nil); c != 401 {
		t.Errorf("alg none accepted: %d", c)
	}
}

// ---------- multi-instance fan-out through Redis ----------

func TestLiveLocationCrossesInstances(t *testing.T) {
	e := newEnv(t)
	secret := []byte("0123456789abcdef0123456789abcdef")
	srvB := api.New(e.db, e.rdb, secret, hub.New(), &push.Router{}, media.Fake{})
	ctx, stop := context.WithCancel(context.Background())
	srvB.Start(ctx)
	tsB := httptest.NewServer(srvB.Handler())
	t.Cleanup(func() { tsB.Close(); stop() })

	a, b := e.register("iaa"), e.register("ibb")
	_, code := a.circle("Scale")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)

	dctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(dctx, "ws"+strings.TrimPrefix(tsB.URL, "http")+"/v1/ws",
		&websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + b.access}}})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	time.Sleep(100 * time.Millisecond)
	// Ann posts on instance A; Ben is connected to instance B.
	a.call("POST", "/v1/location", map[string]any{"points": []any{point(12.5, 77.5, time.Now())}}, nil)
	f := waitFrame(t, conn, "loc")
	if f["u"] != a.id.String() {
		t.Fatalf("wrong frame %v", f)
	}
}

// ---------- presence: foreground suppresses push, background sends it ----------

func TestForegroundSuppressesPushButBackgroundDoesNot(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("paa"), e.register("pbb")
	_, code := a.circle("Presence")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	var room struct{ ID string }
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{b.id.String()}}, 201, &room)
	e.srv.Wait()

	conn := e.dialWS(b.access)
	wsSend(t, conn, map[string]any{"t": "fg", "d": true})
	time.Sleep(150 * time.Millisecond)
	before := e.push.count()
	a.mustCall("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"body": "foreground msg"}, 201, nil)
	f := waitFrame(t, conn, "msg") // in-app delivery works
	if f["d"].(map[string]any)["body"] != "foreground msg" {
		t.Fatalf("bad frame %v", f)
	}
	e.srv.Wait()
	if e.push.count() != before {
		t.Fatal("push sent although the app is in the foreground")
	}
	wsSend(t, conn, map[string]any{"t": "fg", "d": false})
	time.Sleep(150 * time.Millisecond)
	a.mustCall("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"body": "background msg"}, 201, nil)
	e.srv.Wait()
	if !e.push.has("background msg") {
		t.Fatal("no push for a backgrounded app")
	}
}

// ---------- friends, notifications, DMs without a shared circle ----------

func TestFriendsNotificationsAndDM(t *testing.T) {
	e := newEnv(t)
	a, b, c := e.register("faa"), e.register("fbb"), e.register("fcc")

	var found []struct{ Username string }
	a.mustCall("GET", "/v1/users/search?q=fbb", nil, 200, &found)
	if len(found) != 1 || found[0].Username != "fbb" {
		t.Fatalf("search: %+v", found)
	}
	b.mustCall("PATCH", "/v1/me", map[string]any{"discoverable": false}, 200, nil)
	a.mustCall("GET", "/v1/users/search?q=fbb", nil, 200, &found)
	if len(found) != 0 {
		t.Fatal("non-discoverable user appears in search")
	}
	a.mustCall("POST", "/v1/friends", map[string]any{"user_id": b.id}, 404, nil) // cannot be requested either
	b.mustCall("PATCH", "/v1/me", map[string]any{"discoverable": true}, 200, nil)
	a.mustCall("GET", "/v1/users/search?q=_", nil, 400, nil)

	conn := e.dialWS(b.access)
	time.Sleep(100 * time.Millisecond)
	a.mustCall("POST", "/v1/friends", map[string]any{"username": "fbb"}, 201, nil)
	n := waitFrame(t, conn, "notif") // live in-app notification
	if n["d"].(map[string]any)["kind"] != "friend_request" {
		t.Fatalf("bad notif %v", n)
	}
	var inbox struct {
		Items  []struct{ Kind string }
		Unread int
	}
	b.mustCall("GET", "/v1/notifications", nil, 200, &inbox)
	if inbox.Unread != 1 || inbox.Items[0].Kind != "friend_request" {
		t.Fatalf("inbox %+v", inbox)
	}
	b.mustCall("POST", "/v1/notifications/read", map[string]any{}, 204, nil)
	b.mustCall("GET", "/v1/notifications", nil, 200, &inbox)
	if inbox.Unread != 0 {
		t.Fatal("notifications not marked read")
	}
	// the requester cannot accept their own request; the target can
	a.mustCall("POST", "/v1/friends/"+b.id.String()+"/accept", nil, 400, nil)
	b.mustCall("POST", "/v1/friends/"+a.id.String()+"/accept", nil, 200, nil)
	var friends []struct{ Status, Direction string }
	a.mustCall("GET", "/v1/friends", nil, 200, &friends)
	if len(friends) != 1 || friends[0].Status != "accepted" {
		t.Fatalf("friends %+v", friends)
	}
	// friends can DM without sharing a circle; strangers cannot
	var room struct{ ID string }
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{b.id.String()}}, 201, &room)
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{c.id.String()}}, 403, nil)
	// requesting someone who already asked you accepts
	c.mustCall("POST", "/v1/friends", map[string]any{"user_id": a.id}, 201, nil)
	a.mustCall("POST", "/v1/friends", map[string]any{"user_id": c.id}, 200, nil)
	// unfriend ends DM creation
	a.mustCall("DELETE", "/v1/friends/"+b.id.String(), nil, 204, nil)
	a.mustCall("GET", "/v1/users/"+b.id.String(), nil, 404, nil)
}

// ---------- posts: visibility, likes, comments, media access ----------

func TestPostsFeedVisibilityLikesComments(t *testing.T) {
	e := newEnv(t)
	a, b, stranger := e.register("pa1"), e.register("pb1"), e.register("pstr")
	befriend(t, a, b)

	var up struct{ Key string }
	a.mustCall("POST", "/v1/media/upload", map[string]any{"content_type": "image/jpeg", "size": 100, "purpose": "post"}, 200, &up)
	var post struct {
		ID        int64
		Likes     int
		MediaKeys []string `json:"media_keys"`
	}
	a.mustCall("POST", "/v1/posts", map[string]any{"caption": "hello world", "media_keys": []string{up.Key}}, 201, &post)
	// posting someone else's / wrong-purpose media is refused
	b.mustCall("POST", "/v1/posts", map[string]any{"caption": "x", "media_keys": []string{up.Key}}, 400, nil)
	var snapKey struct{ Key string }
	a.mustCall("POST", "/v1/media/upload", map[string]any{"content_type": "image/jpeg", "size": 100, "purpose": "chat"}, 200, &snapKey)
	a.mustCall("POST", "/v1/posts", map[string]any{"media_keys": []string{snapKey.Key}}, 400, nil)
	a.mustCall("POST", "/v1/posts", map[string]any{}, 400, nil)
	a.mustCall("POST", "/v1/posts", map[string]any{"caption": "x", "visibility": "circle"}, 400, nil)

	var feed []struct {
		ID        int64
		Caption   string
		LikedByMe bool `json:"liked_by_me"`
	}
	b.mustCall("GET", "/v1/feed", nil, 200, &feed)
	if len(feed) != 1 || feed[0].Caption != "hello world" {
		t.Fatalf("friend feed: %+v", feed)
	}
	stranger.mustCall("GET", "/v1/feed", nil, 200, &feed)
	if len(feed) != 0 {
		t.Fatal("stranger sees friend's post in feed")
	}
	pid := fmt.Sprint(post.ID)
	stranger.mustCall("PUT", "/v1/posts/"+pid+"/like", nil, 404, nil)
	stranger.mustCall("POST", "/v1/posts/"+pid+"/comments", map[string]any{"body": "hi"}, 404, nil)
	stranger.mustCall("POST", "/v1/media/sign", map[string]any{"key": up.Key}, 404, nil)
	b.mustCall("POST", "/v1/media/sign", map[string]any{"key": up.Key}, 200, nil)

	e.srv.Wait()
	before := e.push.count()
	b.mustCall("PUT", "/v1/posts/"+pid+"/like", nil, 204, nil)
	b.mustCall("PUT", "/v1/posts/"+pid+"/like", nil, 204, nil) // idempotent
	var cm struct{ ID int64 }
	b.mustCall("POST", "/v1/posts/"+pid+"/comments", map[string]any{"body": "nice one"}, 201, &cm)
	e.srv.Wait()
	if e.push.count()-before != 2 { // one like + one comment, not two likes
		t.Fatalf("expected 2 pushes, got %d", e.push.count()-before)
	}
	a.mustCall("GET", "/v1/users/"+a.id.String()+"/posts", nil, 200, &feed)
	var meta []struct {
		Likes, Comments int
		LikedByMe       bool `json:"liked_by_me"`
	}
	b.mustCall("GET", "/v1/users/"+a.id.String()+"/posts", nil, 200, &meta)
	if meta[0].Likes != 1 || meta[0].Comments != 1 || !meta[0].LikedByMe {
		t.Fatalf("counts %+v", meta[0])
	}
	// only the author or the comment's owner may delete the comment
	stranger.mustCall("DELETE", fmt.Sprintf("/v1/comments/%d", cm.ID), nil, 404, nil)
	a.mustCall("DELETE", fmt.Sprintf("/v1/comments/%d", cm.ID), nil, 204, nil)
	b.mustCall("DELETE", "/v1/posts/"+pid, nil, 403, nil)
	// private posts are for the author only
	a.mustCall("POST", "/v1/posts", map[string]any{"caption": "diary", "visibility": "private"}, 201, nil)
	b.mustCall("GET", "/v1/feed", nil, 200, &feed)
	for _, p := range feed {
		if p.Caption == "diary" {
			t.Fatal("private post leaked")
		}
	}
	a.mustCall("DELETE", "/v1/posts/"+pid, nil, 204, nil)
}

// ---------- stories ----------

func TestStoriesVisibilityViewsAndExpiry(t *testing.T) {
	e := newEnv(t)
	a, b, stranger := e.register("saa"), e.register("sbb"), e.register("sstr")
	befriend(t, a, b)
	var up struct{ Key string }
	a.mustCall("POST", "/v1/media/upload", map[string]any{"content_type": "image/jpeg", "size": 100, "purpose": "story"}, 200, &up)
	var st struct{ ID int64 }
	a.mustCall("POST", "/v1/stories", map[string]any{"media_key": up.Key, "caption": "day out"}, 201, &st)

	type grp struct {
		User    struct{ Username string }
		Stories []struct {
			ID     int64
			Viewed bool
		}
		HasUnseen bool `json:"has_unseen"`
	}
	var groups []grp
	b.mustCall("GET", "/v1/stories", nil, 200, &groups)
	if len(groups) != 1 || !groups[0].HasUnseen || groups[0].User.Username != "saa" {
		t.Fatalf("groups %+v", groups)
	}
	stranger.mustCall("GET", "/v1/stories", nil, 200, &groups)
	if len(groups) != 0 {
		t.Fatal("stranger sees stories")
	}
	sid := fmt.Sprint(st.ID)
	stranger.mustCall("POST", "/v1/stories/"+sid+"/view", nil, 404, nil)
	stranger.mustCall("POST", "/v1/media/sign", map[string]any{"key": up.Key}, 404, nil)
	b.mustCall("POST", "/v1/media/sign", map[string]any{"key": up.Key}, 200, nil)
	b.mustCall("POST", "/v1/stories/"+sid+"/view", nil, 204, nil)
	b.mustCall("GET", "/v1/stories", nil, 200, &groups)
	if groups[0].HasUnseen {
		t.Fatal("story still unseen after viewing")
	}
	var viewers []struct{ Username string }
	b.mustCall("GET", "/v1/stories/"+sid+"/views", nil, 403, nil)
	a.mustCall("GET", "/v1/stories/"+sid+"/views", nil, 200, &viewers)
	if len(viewers) != 1 || viewers[0].Username != "sbb" {
		t.Fatalf("viewers %+v", viewers)
	}
	// expiry: force the story into the past
	e.db.Exec(context.Background(), `UPDATE stories SET expires_at=now()-interval '1 minute' WHERE id=$1`, st.ID)
	b.mustCall("GET", "/v1/stories", nil, 200, &groups)
	if len(groups) != 0 {
		t.Fatal("expired story still listed")
	}
	b.mustCall("POST", "/v1/media/sign", map[string]any{"key": up.Key}, 404, nil)
}

// ---------- family: lists, contacts, labels, circle kind ----------

func TestFamilyListsContactsLabelsAndMessageEdit(t *testing.T) {
	e := newEnv(t)
	mum, kid, outsider := e.register("mum"), e.register("kid"), e.register("outs")
	var circ struct {
		ID         string
		InviteCode string `json:"invite_code"`
		Kind       string
	}
	mum.mustCall("POST", "/v1/circles", map[string]any{"name": "Home", "kind": "family"}, 201, &circ)
	if circ.Kind != "family" {
		t.Fatal("kind not stored")
	}
	mum.mustCall("POST", "/v1/circles", map[string]any{"name": "x", "kind": "bogus"}, 400, nil)
	kid.mustCall("POST", "/v1/circles/join", map[string]any{"code": strings.ToLower(circ.InviteCode)}, 200, nil) // case-insensitive
	cid := circ.ID

	var l struct{ ID string }
	kid.mustCall("POST", "/v1/circles/"+cid+"/lists", map[string]any{"title": "Groceries", "kind": "shopping"}, 201, &l)
	outsider.mustCall("POST", "/v1/circles/"+cid+"/lists", map[string]any{"title": "x"}, 403, nil)
	outsider.mustCall("POST", "/v1/lists/"+l.ID+"/items", map[string]any{"text": "x"}, 404, nil)
	var it struct{ ID int64 }
	mum.mustCall("POST", "/v1/lists/"+l.ID+"/items", map[string]any{"text": "Milk", "assigned_to": kid.id}, 201, &it)
	mum.mustCall("POST", "/v1/lists/"+l.ID+"/items", map[string]any{"text": "Eggs", "assigned_to": outsider.id}, 400, nil)
	kid.mustCall("PATCH", fmt.Sprintf("/v1/items/%d", it.ID), map[string]any{"done": true}, 204, nil)
	var lists []struct {
		Title string
		Items []struct {
			Text   string
			Done   bool
			DoneBy *uuid.UUID `json:"done_by"`
		}
	}
	mum.mustCall("GET", "/v1/circles/"+cid+"/lists", nil, 200, &lists)
	if len(lists) != 1 || !lists[0].Items[0].Done || *lists[0].Items[0].DoneBy != kid.id {
		t.Fatalf("lists %+v", lists)
	}
	kid.mustCall("PATCH", fmt.Sprintf("/v1/items/%d", it.ID), map[string]any{"assigned_to": ""}, 204, nil)
	outsider.mustCall("PATCH", fmt.Sprintf("/v1/items/%d", it.ID), map[string]any{"done": false}, 404, nil)
	mum.mustCall("DELETE", "/v1/lists/"+l.ID, nil, 204, nil)

	// labels: self or admin only
	kid.mustCall("PUT", "/v1/circles/"+cid+"/members/"+kid.id.String()+"/label", map[string]any{"label": "Kid"}, 204, nil)
	kid.mustCall("PUT", "/v1/circles/"+cid+"/members/"+mum.id.String()+"/label", map[string]any{"label": "Boss"}, 403, nil)
	mum.mustCall("PUT", "/v1/circles/"+cid+"/members/"+kid.id.String()+"/label", map[string]any{"label": "Son"}, 204, nil)
	var members []struct{ Label string }
	mum.mustCall("GET", "/v1/circles/"+cid+"/members", nil, 200, &members)
	if members[1].Label != "Son" {
		t.Fatalf("members %+v", members)
	}
	kid.mustCall("PATCH", "/v1/circles/"+cid, map[string]any{"name": "Hijack"}, 403, nil)
	mum.mustCall("PATCH", "/v1/circles/"+cid, map[string]any{"name": "Our Home", "kind": "family"}, 204, nil)

	// emergency contacts are private and validated
	mum.mustCall("POST", "/v1/me/emergency-contacts", map[string]any{"name": "Dad", "phone": "+91 98765 43210"}, 201, nil)
	mum.mustCall("POST", "/v1/me/emergency-contacts", map[string]any{"name": "Bad", "phone": "<script>"}, 400, nil)
	var contacts []struct{ ID, Name string }
	kid.mustCall("GET", "/v1/me/emergency-contacts", nil, 200, &contacts)
	if len(contacts) != 0 {
		t.Fatal("contacts leaked across users")
	}
	mum.mustCall("GET", "/v1/me/emergency-contacts", nil, 200, &contacts)
	mum.mustCall("DELETE", "/v1/me/emergency-contacts/"+contacts[0].ID, nil, 204, nil)

	// message edit: sender only, text only
	var rooms []struct{ ID string }
	mum.mustCall("GET", "/v1/rooms", nil, 200, &rooms)
	var m struct{ ID int64 }
	mum.mustCall("POST", "/v1/rooms/"+rooms[0].ID+"/messages", map[string]any{"body": "typo"}, 201, &m)
	mid := fmt.Sprintf("/v1/messages/%d", m.ID)
	kid.mustCall("PATCH", mid, map[string]any{"body": "hacked"}, 403, nil)
	mum.mustCall("PATCH", mid, map[string]any{"body": "fixed"}, 204, nil)
	mum.mustCall("PATCH", mid, map[string]any{"body": ""}, 400, nil)
	e.db.Exec(context.Background(), `UPDATE messages SET created_at=now()-interval '1 hour' WHERE id=$1`, m.ID)
	mum.mustCall("PATCH", mid, map[string]any{"body": "too late"}, 400, nil)
}

// ---------- security & robustness ----------

func TestOriginGuardMetricsAndReadiness(t *testing.T) {
	e := newEnv(t)
	e.srv.OriginSecret = "origin-secret-0123456789abcdef"
	get := func(path string, hdr map[string]string) int {
		req, _ := http.NewRequest("GET", e.ts.URL+path, nil)
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		return resp.StatusCode
	}
	// handler was built before the secret was set, so rebuild
	e.ts.Config.Handler = e.srv.Handler()
	if c := get("/v1/me", nil); c != 404 {
		t.Fatalf("request without origin secret: %d", c)
	}
	if c := get("/v1/me", map[string]string{"X-Origin-Secret": "wrong"}); c != 404 {
		t.Fatalf("wrong origin secret: %d", c)
	}
	if c := get("/v1/me", map[string]string{"X-Origin-Secret": e.srv.OriginSecret}); c != 401 { // reaches the app, which wants a token
		t.Fatalf("with secret: %d", c)
	}
	if c := get("/healthz", nil); c != 200 {
		t.Fatalf("healthz: %d", c)
	}
	if c := get("/readyz", nil); c != 200 {
		t.Fatalf("readyz: %d", c)
	}
	if c := get("/metrics", nil); c != 200 {
		t.Fatalf("metrics from loopback: %d", c)
	}
	if c := get("/metrics", map[string]string{"X-Forwarded-For": "1.2.3.4"}); c != 404 {
		t.Fatalf("metrics through proxy must be hidden: %d", c)
	}
}

func TestLoginRateLimitAndMalformedInput(t *testing.T) {
	e := newEnv(t)
	e.register("rlx")
	got429 := false
	for i := 0; i < 15; i++ {
		if e.call("POST", "/v1/auth/login", "", map[string]string{"email": "rlx@example.com", "password": "wrong-" + fmt.Sprint(i)}, nil) == 429 {
			got429 = true
		}
	}
	if !got429 {
		t.Fatal("brute-force login was never rate limited")
	}
	u := e.register("rbb")
	for _, tc := range []struct {
		method, path, body string
		want               int
	}{
		{"POST", "/v1/circles", "{not json", 400},
		{"POST", "/v1/circles", `{"name": 5}`, 400},
		{"POST", "/v1/location", strings.Repeat("a", 2<<20), 400},
		{"POST", "/v1/location", `{"points":[{"ts":"nonsense","lat":1,"lng":1}]}`, 400},
		{"GET", "/v1/users/not-a-uuid/history", "", 400},
		{"GET", "/v1/rooms/not-a-uuid/messages", "", 400},
		{"GET", "/v1/users/search?q=" + strings.Repeat("x", 100), "", 400},
		{"GET", "/v1/nope", "", 404},
		{"PUT", "/v1/auth/login", "", 405},
	} {
		req, _ := http.NewRequest(tc.method, e.ts.URL+tc.path, strings.NewReader(tc.body))
		req.Header.Set("Authorization", "Bearer "+u.access)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != tc.want {
			t.Errorf("%s %s -> %d, want %d", tc.method, tc.path[:min(len(tc.path), 40)], resp.StatusCode, tc.want)
		}
	}
	// search treats SQL wildcards literally
	var found []struct{ Username string }
	u.mustCall("GET", "/v1/users/search?q=%25%25", nil, 200, &found)
	if len(found) != 0 {
		t.Fatal("LIKE wildcard injection returned users")
	}
	// token for a deleted/unknown session is refused
	if c := e.call("GET", "/v1/me", "garbage", nil, nil); c != 401 {
		t.Fatalf("garbage token: %d", c)
	}
}

func TestConcurrentIngestIsConsistent(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("caa"), e.register("cbb")
	_, code := a.circle("Race")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	base := time.Now().Add(-30 * time.Minute).Truncate(time.Second)
	var wg sync.WaitGroup
	for g := 0; g < 20; g++ {
		wg.Add(1)
		go func(g int) {
			defer wg.Done()
			var pts []any
			for i := 0; i < 25; i++ { // heavy overlap between goroutines
				pts = append(pts, point(12.9+float64(i)*0.0001, 77.6, base.Add(time.Duration((g+i)%40)*time.Second)))
			}
			if c := a.call("POST", "/v1/location", map[string]any{"points": pts}, nil); c != 200 {
				t.Errorf("ingest status %d", c)
			}
		}(g)
	}
	wg.Wait()
	var n int
	e.db.QueryRow(context.Background(), `SELECT count(*) FROM locations WHERE user_id=$1`, a.id).Scan(&n)
	if n != 40 {
		t.Fatalf("expected 40 unique points, got %d", n)
	}
	var last time.Time
	e.db.QueryRow(context.Background(), `SELECT ts FROM last_location WHERE user_id=$1`, a.id).Scan(&last)
	if !last.Equal(base.Add(39 * time.Second)) {
		t.Fatalf("last_location is %v, want newest %v", last, base.Add(39*time.Second))
	}
}

func TestSessionRevocationIsImmediate(t *testing.T) {
	e := newEnv(t)
	u := e.register("rev")
	u.mustCall("GET", "/v1/me", nil, 200, nil) // primes the session cache
	u.mustCall("POST", "/v1/auth/logout", nil, 204, nil)
	u.mustCall("GET", "/v1/me", nil, 401, nil)
}

// ---------- regressions from the security review ----------

func TestHistoryHidesPausedAndPreJoinPoints(t *testing.T) {
	e := newEnv(t)
	a, c, b := e.register("hsa"), e.register("hsc"), e.register("hsb")
	cid, code := a.circle("Hist")
	c.mustCall("POST", "/v1/circles/join", map[string]any{"code": code}, 200, nil)

	base := time.Now().Add(-10 * time.Minute)
	post := func(i int, lat float64) {
		a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(lat, 77.6, base.Add(time.Duration(i)*10*time.Second))}}, 200, nil)
	}
	post(0, 12.001) // shared with c, but BEFORE b joins
	time.Sleep(30 * time.Millisecond)
	b.mustCall("POST", "/v1/circles/join", map[string]any{"code": code}, 200, nil)
	time.Sleep(30 * time.Millisecond)
	post(1, 12.002) // visible to b
	a.mustCall("PUT", "/v1/circles/"+cid+"/sharing", map[string]any{"sharing": false}, 204, nil)
	post(2, 12.003) // recorded while paused: must never be visible to others
	a.mustCall("PUT", "/v1/circles/"+cid+"/sharing", map[string]any{"sharing": true}, 204, nil)
	post(3, 12.004) // visible again

	q := "/v1/users/" + a.id.String() + "/history?from=" + base.Add(-time.Hour).UTC().Format(time.RFC3339) + "&to=" + time.Now().Add(time.Minute).UTC().Format(time.RFC3339)
	lats := func(u *user) []float64 {
		var pts []struct{ Lat float64 }
		u.mustCall("GET", q, nil, 200, &pts)
		out := []float64{}
		for _, p := range pts {
			out = append(out, p.Lat)
		}
		return out
	}
	if got := lats(b); len(got) != 2 || got[0] != 12.002 || got[1] != 12.004 {
		t.Fatalf("b saw %v, want only the post-join, non-paused points", got)
	}
	if got := lats(c); len(got) != 3 { // c was in the circle for points 0, 1 and 3
		t.Fatalf("c saw %v, want 3 points", got)
	}
	if got := lats(a); len(got) != 4 {
		t.Fatalf("the user must see their own full history, got %v", got)
	}
}

func TestViewOnceClaimIsAtomicAndKeyUsedOnce(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("voa"), e.register("vob")
	_, code := a.circle("Race")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	var room struct{ ID string }
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []string{b.id.String()}}, 201, &room)
	var up struct{ Key string }
	a.mustCall("POST", "/v1/media/upload", map[string]any{"content_type": "image/jpeg", "size": 100, "purpose": "snap"}, 200, &up)
	a.mustCall("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"kind": "snap", "media_key": up.Key, "view_once": true}, 201, nil)
	// the same upload cannot be attached to a second message
	a.mustCall("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"kind": "snap", "media_key": up.Key}, 400, nil)

	var wg sync.WaitGroup
	var mu sync.Mutex
	ok := 0
	for i := 0; i < 15; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if b.call("POST", "/v1/media/sign", map[string]string{"key": up.Key}, nil) == 200 {
				mu.Lock()
				ok++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if ok != 1 {
		t.Fatalf("a view-once snap was opened %d times by concurrent requests, want exactly 1", ok)
	}
}

func TestHistoryIsPerCircle(t *testing.T) {
	e := newEnv(t)
	a, c, b := e.register("pca"), e.register("pcc"), e.register("pcb")
	cx, codeX := a.circle("X")
	cy, codeY := a.circle("Y")
	c.mustCall("POST", "/v1/circles/join", map[string]any{"code": codeX}, 200, nil)
	b.mustCall("POST", "/v1/circles/join", map[string]any{"code": codeY}, 200, nil)
	_ = cx
	time.Sleep(30 * time.Millisecond)

	base := time.Now().Add(-5 * time.Minute)
	post := func(i int, lat float64) {
		a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(lat, 77.6, base.Add(time.Duration(i)*10*time.Second))}}, 200, nil)
	}
	a.mustCall("PUT", "/v1/circles/"+cy+"/sharing", map[string]any{"sharing": false}, 204, nil)
	post(1, 13.001) // shared with X only
	a.mustCall("PUT", "/v1/circles/"+cy+"/sharing", map[string]any{"sharing": true}, 204, nil)
	post(2, 13.002) // shared with X and Y

	q := "/v1/users/" + a.id.String() + "/history?from=" + base.Add(-time.Hour).UTC().Format(time.RFC3339) + "&to=" + time.Now().Add(time.Minute).UTC().Format(time.RFC3339)
	lats := func(u *user) []float64 {
		var pts []struct{ Lat float64 }
		u.mustCall("GET", q, nil, 200, &pts)
		out := []float64{}
		for _, p := range pts {
			out = append(out, p.Lat)
		}
		return out
	}
	if got := lats(b); len(got) != 1 || got[0] != 13.002 {
		t.Fatalf("b (circle Y only) saw %v: points stored while Y was paused leaked after resuming", got)
	}
	if got := lats(c); len(got) != 2 {
		t.Fatalf("c (circle X) should see both points, saw %v", got)
	}
}

func TestPauseTakesEffectImmediatelyDespiteCache(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("pea"), e.register("peb")
	cid, code := a.circle("Cache")
	b.mustCall("POST", "/v1/circles/join", map[string]any{"code": code}, 200, nil)
	conn := e.dialWS(b.access)
	time.Sleep(100 * time.Millisecond)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(14.0, 77.6, time.Now())}}, 200, nil) // primes the mates cache
	waitFrame(t, conn, "loc")
	a.mustCall("PUT", "/v1/circles/"+cid+"/sharing", map[string]any{"sharing": false}, 204, nil)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(14.1, 77.6, time.Now().Add(time.Second))}}, 200, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 700*time.Millisecond)
	defer cancel()
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return // nothing arrived: correct
		}
		var f map[string]any
		json.Unmarshal(data, &f)
		if f["t"] == "loc" {
			t.Fatalf("live location was delivered after sharing was paused: %s", data)
		}
	}
}

// If Redis cannot be read, the sharing lookup must come straight from the database and must never be cached.
func TestSharingLookupFailsClosedWhenRedisIsDown(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("fca"), e.register("fcb")
	cid, code := a.circle("Closed")
	b.mustCall("POST", "/v1/circles/join", map[string]any{"code": code}, 200, nil)

	dead := redis.NewClient(&redis.Options{Addr: "127.0.0.1:1", DialTimeout: 50 * time.Millisecond, MaxRetries: -1})
	t.Cleanup(func() { dead.Close() })
	srv := api.New(e.db, dead, []byte("0123456789abcdef0123456789abcdef"), hub.New(), &push.Router{}, media.Fake{})

	mates, err := srv.SharingMatesForTest(context.Background(), a.id)
	if err != nil || len(mates) != 1 || mates[0] != b.id {
		t.Fatalf("mates=%v err=%v, want [b]", mates, err)
	}
	// Pause directly in the database (no cache invalidation happens): the next lookup must already reflect it.
	if _, err := e.db.Exec(context.Background(), `UPDATE circle_members SET sharing=false WHERE circle_id=$1 AND user_id=$2`, cid, a.id); err != nil {
		t.Fatal(err)
	}
	if mates, _ := srv.SharingMatesForTest(context.Background(), a.id); len(mates) != 0 {
		t.Fatalf("stale sharing list served while Redis was down: %v", mates)
	}
}

func TestEventFeedHidesPreJoinActivity(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("eva"), e.register("evb")
	cid, code := a.circle("Events")
	a.mustCall("POST", "/v1/circles/"+cid+"/checkin", map[string]any{"message": "before b joined"}, 204, nil)
	time.Sleep(40 * time.Millisecond)
	b.mustCall("POST", "/v1/circles/join", map[string]any{"code": code}, 200, nil)
	time.Sleep(40 * time.Millisecond)
	a.mustCall("POST", "/v1/circles/"+cid+"/checkin", map[string]any{"message": "after b joined"}, 204, nil)

	var evs []struct {
		Kind string
		Data map[string]any
	}
	b.mustCall("GET", "/v1/circles/"+cid+"/events", nil, 200, &evs)
	for _, ev := range evs {
		if ev.Data["message"] == "before b joined" {
			t.Fatal("a new member can read activity from before they joined")
		}
	}
	var own []struct{ Data map[string]any }
	a.mustCall("GET", "/v1/circles/"+cid+"/events", nil, 200, &own)
	if len(own) < 3 {
		t.Fatalf("the original member should still see their full activity, got %d", len(own))
	}
}
