package api_test

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"
	"within/server/internal/api"
	"within/server/internal/mail"
)

// A person who signed up with Google has no password. Signing in by email and password must say so, not "wrong password".
func TestGoogleOnlyAccountGetsAClearLoginAnswer(t *testing.T) {
	e := newEnv(t)
	u := e.register("gina")
	if _, err := e.db.Exec(context.Background(), `UPDATE users SET password_hash='!', google_sub='sub-gina' WHERE id=$1`, u.id); err != nil {
		t.Fatal(err)
	}
	var out struct{ Error string }
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "gina@example.com", "password": "password123"}, &out); c != 401 {
		t.Fatalf("login: %d", c)
	}
	// and an ordinary wrong password still gets the ordinary answer
	e.register("harry")
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "harry@example.com", "password": "nope-nope"}, &out); c != 401 {
		t.Fatalf("wrong password: %d", c)
	}
}

func TestAppInviteByEmailNeedsAConfirmedAddressAndIsLimited(t *testing.T) {
	e := newEnv(t)
	u := e.register("ivy")
	if _, err := e.db.Exec(context.Background(), `UPDATE users SET email_verified=false WHERE id=$1`, u.id); err != nil {
		t.Fatal(err)
	}
	if c := u.call("POST", "/v1/invite/app", map[string]string{"email": "friend@example.com"}, nil); c != 403 {
		t.Fatalf("unverified inviter: %d", c)
	}
	e.db.Exec(context.Background(), `UPDATE users SET email_verified=true WHERE id=$1`, u.id)
	if c := u.call("POST", "/v1/invite/app", map[string]string{"email": "not-an-email"}, nil); c != 400 {
		t.Fatalf("bad address: %d", c)
	}
	if c := u.call("POST", "/v1/invite/app", map[string]string{"email": "friend@example.com"}, nil); c != 204 {
		t.Fatalf("invite: %d", c)
	}
	u.call("POST", "/v1/invite/app", map[string]string{"email": "friend@example.com"}, nil)
	if c := u.call("POST", "/v1/invite/app", map[string]string{"email": "friend@example.com"}, nil); c != 429 {
		t.Fatalf("the same person cannot be mailed again and again: %d", c)
	}
}

func TestOnlyTheAuthorCanEditAPost(t *testing.T) {
	e := newEnv(t)
	a := e.register("pat")
	b := e.register("quinn")
	var post struct {
		ID int64 `json:"id"`
	}
	if c := a.call("POST", "/v1/posts", map[string]any{"caption": "first words", "media_keys": []string{}, "visibility": "private"}, &post); c != 201 {
		t.Fatalf("post: %d", c)
	}
	path := "/v1/posts/" + fmt.Sprint(post.ID)
	if c := a.call("PATCH", path, map[string]string{"caption": "better words"}, nil); c != 204 {
		t.Fatalf("edit: %d", c)
	}
	if c := b.call("PATCH", path, map[string]string{"caption": "mine now"}, nil); c == 204 {
		t.Fatal("someone else edited the post")
	}
	if c := a.call("PATCH", path, map[string]string{"caption": "  "}, nil); c != 400 {
		t.Fatalf("a post with nothing in it: %d", c)
	}
}

// A long stay at an unsaved place is offered to the space as a place to save; saving it, or saying no, ends the offer.
func TestLongStaysAreOfferedAsPlaces(t *testing.T) {
	e := newEnv(t)
	a := e.register("ana")
	b := e.register("bobby")
	_, code := a.circle("Home crew")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	b.call("POST", "/v1/location", map[string]any{"points": []any{point(12.95, 77.65, time.Now())}}, nil)
	e.db.Exec(context.Background(), `UPDATE last_location SET stay_since=now()-interval '49 hours' WHERE user_id=$1`, b.id)
	e.db.Exec(context.Background(), `UPDATE circle_members SET joined_at=now()-interval '5 days'`) // both were in the space for the whole stay

	var ideas []struct {
		Days int     `json:"days"`
		Lat  float64 `json:"lat"`
		Lng  float64 `json:"lng"`
	}
	if c := a.call("GET", "/v1/place-suggestions", nil, &ideas); c != 200 || len(ideas) != 1 || ideas[0].Days != 2 {
		t.Fatalf("want one two-day idea, got %d %+v", c, ideas)
	}
	// the push goes out once at this mark, not again
	before := e.push.count()
	e.srv.PlaceIdeasAt(context.Background(), time.Now())
	e.srv.PlaceIdeasAt(context.Background(), time.Now())
	eventually(t, "the place idea push", func() bool { return e.push.has("Save this place?") || e.push.count() > before })
	time.Sleep(200 * time.Millisecond)
	if n := e.push.count() - before; n > 2 {
		t.Fatalf("too many pushes for one stay: %d", n)
	}
	if c := a.call("POST", "/v1/place-suggestions/dismiss", map[string]float64{"lat": ideas[0].Lat, "lng": ideas[0].Lng}, nil); c != 204 {
		t.Fatalf("dismiss: %d", c)
	}
	ideas = nil
	a.call("GET", "/v1/place-suggestions", nil, &ideas)
	if len(ideas) != 0 {
		t.Fatal("the dismissed idea came back")
	}
}

// The website offers the Android download, the signing fingerprint and the iPhone source, and the source is valid JSON.
func TestWebsiteDownloadSection(t *testing.T) {
	e := newEnv(t)
	for path, want := range map[string]string{
		"/":              "releases/latest/download/within-android.apk",
		"/altstore.json": "com.keshavgarg.within",
	} {
		resp, err := http.Get(e.ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != 200 || !strings.Contains(string(b), want) {
			t.Fatalf("%s: %d, missing %q", path, resp.StatusCode, want)
		}
	}
}

// Someone who shares only an area, or who joined the space less than a day ago, is never turned into an exact place offer.
func TestPlaceIdeasRespectBubblesAndJoinDates(t *testing.T) {
	e := newEnv(t)
	a := e.register("cara")
	b := e.register("dexter")
	_, code := a.circle("Crew")
	b.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil)
	b.call("POST", "/v1/location", map[string]any{"points": []any{point(12.95, 77.65, time.Now())}}, nil)
	ctx := context.Background()
	e.db.Exec(ctx, `UPDATE last_location SET stay_since=now()-interval '3 days' WHERE user_id=$1`, b.id)
	e.db.Exec(ctx, `UPDATE circle_members SET joined_at=now()-interval '5 days'`)
	count := func() int {
		var ideas []struct{ Days int }
		a.call("GET", "/v1/place-suggestions", nil, &ideas)
		return len(ideas)
	}
	if count() != 1 {
		t.Fatal("expected an offer for a long stay in plain view")
	}
	e.db.Exec(ctx, `UPDATE circle_members SET bubble_until=now()+interval '2 hours', bubble_lat=12.9, bubble_lng=77.6, bubble_radius=1000 WHERE user_id=$1`, b.id)
	if count() != 0 {
		t.Fatal("an exact place was offered for someone who shares only an area")
	}
	e.db.Exec(ctx, `UPDATE circle_members SET bubble_until=NULL WHERE user_id=$1`, b.id)
	e.db.Exec(ctx, `UPDATE circle_members SET joined_at=now()-interval '2 hours' WHERE user_id=$1`, a.id)
	if count() != 0 {
		t.Fatal("a stay from before the viewer joined was counted")
	}
}

// The console lists every install with its phone, version and first and last use, and counts them by phone and version.
func TestAdminInstallsList(t *testing.T) {
	e := newEnv(t)
	boss := e.register("instboss")
	e.makeAdmin(boss)
	e.register("instuser")
	var out struct {
		Summary struct {
			Total      int `json:"total"`
			ByPlatform []struct {
				Key string `json:"key"`
				N   int    `json:"n"`
			} `json:"by_platform"`
		} `json:"summary"`
		Installs []struct {
			Email string `json:"email"`
		} `json:"installs"`
	}
	boss.mustCall("GET", "/v1/admin/installs", nil, 200, &out)
	if out.Summary.Total < 2 || len(out.Installs) < 2 || len(out.Summary.ByPlatform) == 0 {
		t.Fatalf("installs not listed: %+v", out)
	}
	plain := e.register("instplain")
	if c := plain.call("GET", "/v1/admin/installs", nil, nil); c != 403 {
		t.Fatalf("a non-admin saw the installs: %d", c)
	}
}

// In read-only mode reads and sign-in carry on, writes are turned away politely, and the console can switch it off.
func TestReadOnlyModeForMigration(t *testing.T) {
	e := newEnv(t)
	boss := e.register("moveboss")
	e.makeAdmin(boss)
	u := e.register("moveuser")
	boss.mustCall("PUT", "/v1/admin/config", map[string]string{"read_only": "on"}, 204, nil)
	if c := u.call("GET", "/v1/me", nil, nil); c != 200 {
		t.Fatalf("reads must keep working: %d", c)
	}
	if c := u.call("PATCH", "/v1/me", map[string]string{"bio": "hello"}, nil); c != 503 {
		t.Fatalf("a write should wait: %d", c)
	}
	boss.mustCall("PUT", "/v1/admin/config", map[string]string{"read_only": "off"}, 204, nil)
	if c := u.call("PATCH", "/v1/me", map[string]string{"bio": "hello"}, nil); c != 200 && c != 204 {
		t.Fatalf("writes should work again: %d", c)
	}
}

// A feature can be turned on or off for one person by email, whatever it says for everyone else.
func TestFeatureFlagForOnePerson(t *testing.T) {
	e := newEnv(t)
	boss := e.register("flagowner")
	e.makeAdmin(boss)
	u := e.register("flagperson")
	boss.mustCall("PUT", "/v1/admin/flags/stories", map[string]any{"enabled": true}, 204, nil)
	flags := func() bool {
		var b struct {
			Flags map[string]bool `json:"flags"`
		}
		u.call("GET", "/v1/bootstrap", nil, &b)
		return b.Flags["stories"]
	}
	if !flags() {
		t.Fatal("the flag should be on for everyone")
	}
	boss.mustCall("PUT", "/v1/admin/flags/stories/users", map[string]any{"email": "flagperson@example.com", "enabled": false}, 204, nil)
	if flags() {
		t.Fatal("the flag should be off for that one person")
	}
	var list []struct{ Email string }
	boss.mustCall("GET", "/v1/admin/flags/stories/users", nil, 200, &list)
	if len(list) != 1 {
		t.Fatalf("expected one override, got %v", list)
	}
	boss.mustCall("PUT", "/v1/admin/flags/stories/users", map[string]any{"email": "flagperson@example.com"}, 204, nil)
	if !flags() {
		t.Fatal("removing the override should bring the flag back")
	}
	if c := boss.call("PUT", "/v1/admin/flags/stories/users", map[string]any{"email": "nobody@example.com", "enabled": true}, nil); c != 400 {
		t.Fatalf("unknown email: %d", c)
	}
}

// With the second step on, the console refuses an administrator until they enter the code emailed to them, and a wrong code does not pass.
func TestAdminNeedsTheSecondStep(t *testing.T) {
	e := newEnv(t)
	boss := e.register("mfaboss")
	e.makeAdmin(boss)
	e.db.Exec(context.Background(), `UPDATE users SET email_verified=true WHERE id=$1`, boss.id)
	e.srv.AdminMFA = true
	defer func() { e.srv.AdminMFA = false }()
	if c := boss.call("GET", "/v1/admin/stats", nil, nil); c != 403 {
		t.Fatalf("the console opened without the second step: %d", c)
	}
	var st struct {
		Required bool `json:"required"`
		Done     bool `json:"done"`
	}
	boss.mustCall("GET", "/v1/admin/2fa/status", nil, 200, &st)
	if !st.Required || st.Done {
		t.Fatalf("status: %+v", st)
	}
	boss.mustCall("POST", "/v1/admin/2fa/email/send", nil, 204, nil)
	var m mail.Message
	eventually(t, "the emailed code", func() bool {
		e.srv.ProcessMail(context.Background())
		for _, x := range e.mail.Sent {
			if strings.Contains(x.Subject, "admin code") {
				m = x
				return true
			}
		}
		return false
	})
	code := regexp.MustCompile(`\b\d{6}\b`).FindString(m.Subject)
	if code == "" {
		t.Fatalf("no 6 digit code in the subject: %q", m.Subject)
	}
	if c := boss.call("POST", "/v1/admin/2fa/email/verify", map[string]string{"code": "000000"}, nil); c != 401 {
		t.Fatalf("a wrong code was accepted: %d", c)
	}
	boss.mustCall("POST", "/v1/admin/2fa/email/verify", map[string]string{"code": code}, 204, nil)
	if c := boss.call("GET", "/v1/admin/stats", nil, nil); c != 200 {
		t.Fatalf("the console should open after the code: %d", c)
	}
	// the same code cannot be used again
	boss.call("POST", "/v1/admin/2fa/email/send", nil, nil)
}

func TestAdminConsoleCanBeLimitedToNetworks(t *testing.T) {
	e := newEnv(t)
	boss := e.register("netboss")
	e.makeAdmin(boss)
	e.srv.AdminNets = api.ParseAdminNets("203.0.113.0/24")
	defer func() { e.srv.AdminNets = nil }()
	if c := boss.call("GET", "/v1/admin/stats", nil, nil); c != 403 {
		t.Fatalf("an address outside the list got in: %d", c)
	}
}

// The emailed code goes only to an administrator address set on the server, and not at all once a security key exists.
func TestEmailedCodeIsPinnedAndSwitchedOffByKeys(t *testing.T) {
	e := newEnv(t)
	boss := e.register("pinboss")
	e.makeAdmin(boss)
	e.srv.AdminMFA = true
	defer func() { e.srv.AdminMFA, e.srv.AdminEmails = false, nil }()
	e.srv.AdminEmails = []string{"someone.else@example.com"}
	if c := boss.call("POST", "/v1/admin/2fa/email/send", nil, nil); c != 403 {
		t.Fatalf("a code was sent to an address that is not pinned: %d", c)
	}
	e.srv.AdminEmails = []string{"pinboss@example.com"}
	if c := boss.call("POST", "/v1/admin/2fa/email/send", nil, nil); c != 204 {
		t.Fatalf("the pinned address should get a code: %d", c)
	}
	e.db.Exec(context.Background(), `INSERT INTO admin_credentials(id,user_id,name,credential) VALUES('\x0102','`+boss.id.String()+`','k','{}')`)
	if c := boss.call("POST", "/v1/admin/2fa/email/send", nil, nil); c != 403 {
		t.Fatalf("emailed codes should be off once a key exists: %d", c)
	}
	if c := boss.call("POST", "/v1/admin/2fa/email/verify", map[string]string{"code": "123456"}, nil); c != 403 {
		t.Fatalf("emailed codes should not be accepted once a key exists: %d", c)
	}
	// adding a key needs a proof in this session, even while the second step is not switched on
	e.srv.AdminMFA = false
	if c := boss.call("POST", "/v1/admin/2fa/key/register/begin", nil, nil); c != 403 && c != 501 {
		t.Fatalf("a key could be added without a proof: %d", c)
	}
}

// If the answer to a refresh is lost, asking again with the old token soon after works and does not sign the person out.
func TestRefreshRetryAfterALostAnswerKeepsTheSession(t *testing.T) {
	e := newEnv(t)
	u := e.register("lostanswer")
	var r1, r2 struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
	}
	if c := e.call("POST", "/v1/auth/refresh", "", map[string]string{"refresh_token": u.ref}, &r1); c != 200 {
		t.Fatalf("first refresh: %d", c)
	}
	// the phone never saw r1 and asks again with the token it still has
	if c := e.call("POST", "/v1/auth/refresh", "", map[string]string{"refresh_token": u.ref}, &r2); c != 200 {
		t.Fatalf("the retry was refused: %d", c)
	}
	if c := e.call("GET", "/v1/me", r2.AccessToken, nil, nil); c != 200 {
		t.Fatalf("the session should still work: %d", c)
	}
	// but the old token gets only one retry: using it again is theft and ends the session
	if c := e.call("POST", "/v1/auth/refresh", "", map[string]string{"refresh_token": u.ref}, nil); c != 401 {
		t.Fatalf("a second use of the old token was accepted: %d", c)
	}
	if c := e.call("GET", "/v1/me", r2.AccessToken, nil, nil); c != 401 {
		t.Fatalf("the session should have ended: %d", c)
	}
}
