package api_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"
	"within/server/internal/api"

	"github.com/google/uuid"
)

var codeRe = regexp.MustCompile(`Code: (\d{6})`)

// mailCode delivers queued mail and returns the newest 6-digit code sent to an address.
func (e *env) mailCode(to, subject string) string {
	e.t.Helper()
	e.srv.ProcessMail(context.Background())
	for i := len(e.mail.Sent) - 1; i >= 0; i-- {
		m := e.mail.Sent[i]
		if m.To == to && strings.Contains(m.Subject, subject) {
			if c := codeRe.FindStringSubmatch(m.Text); c != nil {
				return c[1]
			}
		}
	}
	e.t.Fatalf("no %q email with a code for %s", subject, to)
	return ""
}

func (e *env) sentTo(to, subject string) bool {
	e.srv.ProcessMail(context.Background())
	for _, m := range e.mail.Sent {
		if m.To == to && strings.Contains(m.Subject, subject) {
			return true
		}
	}
	return false
}

func (e *env) makeAdmin(u *user) {
	e.t.Helper()
	if _, err := e.db.Exec(context.Background(), `UPDATE users SET is_admin=true WHERE id=$1`, u.id); err != nil {
		e.t.Fatal(err)
	}
	e.srv.ForgetUserSessionsForTest(context.Background(), u.id)
}

func (e *env) sql(q string, args ...any) {
	e.t.Helper()
	if _, err := e.db.Exec(context.Background(), q, args...); err != nil {
		e.t.Fatal(err)
	}
}

func TestEmailVerificationAndPasswordReset(t *testing.T) {
	e := newEnv(t)
	v := e.register("vera")
	if !e.sentTo("vera@example.com", "Welcome") {
		t.Fatal("no welcome email")
	}
	code := e.mailCode("vera@example.com", "is your Within code")
	if c := v.call("POST", "/v1/auth/verify", map[string]any{"code": "000000"}, nil); c != 400 {
		t.Fatalf("wrong code: %d", c)
	}
	var me struct {
		EmailVerified bool `json:"email_verified"`
	}
	v.mustCall("POST", "/v1/auth/verify", map[string]any{"code": code}, 200, &me)
	if !me.EmailVerified {
		t.Fatal("not verified")
	}
	if c := v.call("POST", "/v1/auth/verify", map[string]any{"code": code}, nil); c != 400 {
		t.Fatalf("a code works once: %d", c)
	}

	before := len(e.mail.Sent)
	e.mustPublic("POST", "/v1/auth/forgot", map[string]any{"email": "nobody@example.com"}, 202)
	e.srv.ProcessMail(context.Background())
	if len(e.mail.Sent) != before {
		t.Fatal("mail sent to an unknown address")
	}
	e.mustPublic("POST", "/v1/auth/forgot", map[string]any{"email": "VERA@example.com"}, 202)
	reset := e.mailCode("vera@example.com", "resets your Within password")
	if c := e.call("POST", "/v1/auth/reset", "", map[string]any{"email": "vera@example.com", "code": reset, "new_password": "short"}, nil); c != 400 {
		t.Fatalf("short password: %d", c)
	}
	e.mustPublic("POST", "/v1/auth/reset", map[string]any{"email": "vera@example.com", "code": reset, "new_password": "brand-new-pass"}, 204)
	if c := v.call("GET", "/v1/me", nil, nil); c != 401 {
		t.Fatalf("old session should be signed out: %d", c)
	}
	e.mustPublic("POST", "/v1/auth/login", map[string]any{"email": "vera@example.com", "password": "brand-new-pass"}, 200)
	if !e.sentTo("vera@example.com", "password was changed") {
		t.Fatal("no security notice")
	}
}

func (e *env) mustPublic(method, path string, body any, want int) {
	e.t.Helper()
	if c := e.call(method, path, "", body, nil); c != want {
		e.t.Fatalf("%s %s = %d, want %d", method, path, c, want)
	}
}

func TestDeleteAccountGraceRestoreAndPurge(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("dela"), e.register("delb")
	_, code := a.circle("Fam")
	b.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now())}}, 200, nil)

	var due struct {
		At time.Time `json:"deletion_due_at"`
	}
	a.mustCall("DELETE", "/v1/me", map[string]string{"password": "password123"}, 202, &due)
	if d := time.Until(due.At); d < 6*24*time.Hour || d > 8*24*time.Hour {
		t.Fatalf("due in %v", d)
	}
	if c := a.call("GET", "/v1/circles", nil, nil); c != 423 {
		t.Fatalf("pending account may only restore: %d", c)
	}
	var me struct {
		DeletionDueAt *time.Time `json:"deletion_due_at"`
	}
	a.mustCall("GET", "/v1/me", nil, 200, &me)
	if me.DeletionDueAt == nil {
		t.Fatal("the app cannot tell the account is pending")
	}
	var members []memberView
	b.mustCall("GET", "/v1/circles", nil, 200, new([]map[string]any))
	var cs []struct{ ID string }
	b.mustCall("GET", "/v1/circles", nil, 200, &cs)
	b.mustCall("GET", "/v1/circles/"+cs[0].ID+"/members", nil, 200, &members)
	for _, m := range members {
		if m.User.ID == a.id && m.Location != nil {
			t.Fatal("a pending account is still visible on the map")
		}
	}
	a.mustCall("POST", "/v1/me/restore", nil, 200, nil)
	a.mustCall("GET", "/v1/circles", nil, 200, nil)
	if !e.sentTo("dela@example.com", "scheduled") && !e.sentTo("dela@example.com", "will be deleted") {
		t.Fatal("no deletion email")
	}
	if !e.sentTo("dela@example.com", "account is back") {
		t.Fatal("no restore email")
	}

	// seven days later the nightly job removes everything
	a.mustCall("DELETE", "/v1/me", map[string]string{"password": "password123"}, 202, nil)
	e.sql(`UPDATE users SET deletion_due_at=now()-interval '1 minute' WHERE id=$1`, a.id)
	e.srv.RunJobsNow(context.Background())
	var n int
	e.db.QueryRow(context.Background(), `SELECT count(*) FROM users WHERE id=$1`, a.id).Scan(&n)
	if n != 0 {
		t.Fatal("account was not purged")
	}
	e.mustPublic("POST", "/v1/auth/login", map[string]any{"email": "dela@example.com", "password": "password123"}, 401)
	if !e.sentTo("dela@example.com", "was deleted") {
		t.Fatal("no goodbye email")
	}
}

func TestLimitsAndRequests(t *testing.T) {
	e := newEnv(t)
	owner, j1, j2, boss := e.register("lowner"), e.register("lj1"), e.register("lj2"), e.register("lboss")
	e.makeAdmin(boss)
	cid, code := owner.circle("Small")
	_ = cid
	e.sql(`INSERT INTO user_limits(user_id,max_members) VALUES($1,2)`, owner.id)
	j1.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	if c := j2.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil); c != 400 {
		t.Fatalf("a full circle accepted someone: %d", c)
	}
	var lims []struct {
		Kind  string `json:"kind"`
		Limit int    `json:"limit"`
		Used  int    `json:"used"`
	}
	owner.mustCall("GET", "/v1/me/limits", nil, 200, &lims)
	if lims[1].Kind != "members" || lims[1].Limit != 2 || lims[1].Used != 2 {
		t.Fatalf("limits %+v", lims)
	}
	if c := owner.call("POST", "/v1/me/limit-requests", map[string]any{"kind": "members", "requested": 2, "reason": "need more room for family"}, nil); c != 400 {
		t.Fatalf("asked for what they already have: %d", c)
	}
	if c := owner.call("POST", "/v1/me/limit-requests", map[string]any{"kind": "members", "requested": 5, "reason": "short"}, nil); c != 400 {
		t.Fatalf("no reason: %d", c)
	}
	var req struct{ ID string }
	owner.mustCall("POST", "/v1/me/limit-requests", map[string]any{"kind": "members", "requested": 5, "reason": "My whole family is on Within now"}, 201, &req)
	if c := owner.call("POST", "/v1/me/limit-requests", map[string]any{"kind": "members", "requested": 6, "reason": "My whole family is on Within now"}, nil); c != 409 {
		t.Fatalf("second open request: %d", c)
	}
	if c := owner.call("GET", "/v1/admin/stats", nil, nil); c != 403 {
		t.Fatalf("non-admin reached the console: %d", c)
	}
	var pending []map[string]any
	boss.mustCall("GET", "/v1/admin/limit-requests", nil, 200, &pending)
	if len(pending) != 1 {
		t.Fatalf("admin sees %v", pending)
	}
	boss.mustCall("POST", "/v1/admin/limit-requests/"+req.ID+"/decide", map[string]any{"approve": true, "granted": 4, "note": "Welcome"}, 204, nil)
	j2.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	owner.mustCall("GET", "/v1/me/limits", nil, 200, &lims)
	if lims[1].Limit != 4 {
		t.Fatalf("granted limit not applied: %+v", lims)
	}
	if !e.sentTo("lowner@example.com", "request was approved") {
		t.Fatal("no decision email")
	}
	e.srv.Wait()
	if !e.push.has("now 4") {
		t.Fatal("no decision push")
	}
}

func TestCircleRulesApprovalBanTransfer(t *testing.T) {
	e := newEnv(t)
	a, b, c, d := e.register("rua"), e.register("rub"), e.register("ruc"), e.register("rud")
	cid, code := a.circle("Rules")
	a.mustCall("PATCH", "/v1/circles/"+cid, map[string]any{"join_approval": true, "description": "us"}, 204, nil)
	var pending struct{ Status string }
	b.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 202, &pending)
	var reqs []struct{ User struct{ ID uuid.UUID } }
	a.mustCall("GET", "/v1/circles/"+cid+"/requests", nil, 200, &reqs)
	if len(reqs) != 1 || reqs[0].User.ID != b.id {
		t.Fatalf("requests %+v", reqs)
	}
	if c.call("GET", "/v1/circles/"+cid+"/requests", nil, nil) != 403 {
		t.Fatal("a stranger read the requests")
	}
	a.mustCall("POST", "/v1/circles/"+cid+"/requests/"+b.id.String(), map[string]any{"approve": true}, 204, nil)
	var cs []struct{ ID string }
	b.mustCall("GET", "/v1/circles", nil, 200, &cs)
	if len(cs) != 1 {
		t.Fatal("approved member is not in the circle")
	}
	// ban: removed and cannot return
	a.mustCall("PATCH", "/v1/circles/"+cid, map[string]any{"join_approval": false}, 204, nil)
	c.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	a.mustCall("DELETE", "/v1/circles/"+cid+"/members/"+c.id.String()+"?ban=1", nil, 204, nil)
	if got := c.call("POST", "/v1/circles/join", map[string]string{"code": code}, nil); got != 403 {
		t.Fatalf("banned person rejoined: %d", got)
	}
	// only the owner changes roles and hands over ownership
	if b.call("PUT", "/v1/circles/"+cid+"/members/"+b.id.String()+"/role", map[string]any{"role": "admin"}, nil) != 403 {
		t.Fatal("a member promoted themselves")
	}
	a.mustCall("PUT", "/v1/circles/"+cid+"/members/"+b.id.String()+"/role", map[string]any{"role": "admin"}, 204, nil)
	if b.call("DELETE", "/v1/circles/"+cid+"/members/"+a.id.String(), nil, nil) != 403 {
		t.Fatal("an admin removed the owner")
	}
	if b.call("POST", "/v1/circles/"+cid+"/transfer", map[string]any{"user_id": b.id}, nil) != 403 {
		t.Fatal("a non-owner transferred ownership")
	}
	a.mustCall("POST", "/v1/circles/"+cid+"/transfer", map[string]any{"user_id": b.id}, 204, nil)
	var own []struct {
		OwnerID uuid.UUID `json:"owner_id"`
	}
	b.mustCall("GET", "/v1/circles", nil, 200, &own)
	if own[0].OwnerID != b.id {
		t.Fatalf("owner is %v", own[0].OwnerID)
	}
	// invite code expiry
	var rot struct {
		Code string `json:"invite_code"`
	}
	b.mustCall("POST", "/v1/circles/"+cid+"/invite/rotate", map[string]any{"ttl_hours": 1}, 200, &rot)
	e.sql(`UPDATE circles SET invite_expires_at=now()-interval '1 minute' WHERE id=$1`, cid)
	if d.call("POST", "/v1/circles/join", map[string]string{"code": rot.Code}, nil) != 404 {
		t.Fatal("an expired code worked")
	}
}

func TestBlockingAndReports(t *testing.T) {
	e := newEnv(t)
	a, b := e.register("bla"), e.register("blb")
	_, code := a.circle("Blk")
	b.mustCall("POST", "/v1/circles/join", map[string]string{"code": code}, 200, nil)
	var room struct{ ID string }
	b.mustCall("POST", "/v1/rooms", map[string]any{"kind": "dm", "user_ids": []uuid.UUID{a.id}}, 201, &room)
	a.mustCall("POST", "/v1/blocks", map[string]any{"user_id": b.id}, 204, nil)
	if c := b.call("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"body": "hi", "client_id": "x1"}, nil); c != 403 {
		t.Fatalf("blocked person could message: %d", c)
	}
	var found []map[string]any
	b.mustCall("GET", "/v1/users/search?q=bla", nil, 200, &found)
	if len(found) != 0 {
		t.Fatalf("blocker is searchable: %v", found)
	}
	if c := b.call("GET", "/v1/users/"+a.id.String()+"/profile", nil, nil); c != 404 {
		t.Fatalf("blocker's profile visible: %d", c)
	}
	var blocked []map[string]any
	a.mustCall("GET", "/v1/blocks", nil, 200, &blocked)
	if len(blocked) != 1 {
		t.Fatalf("block list %v", blocked)
	}
	a.mustCall("DELETE", "/v1/blocks/"+b.id.String(), nil, 204, nil)
	b.mustCall("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"body": "hi", "client_id": "x2"}, 201, nil)
	a.mustCall("POST", "/v1/reports", map[string]any{"kind": "user", "target_user": b.id, "reason": "spam"}, 201, nil)
	if c := a.call("POST", "/v1/reports", map[string]any{"kind": "user", "reason": ""}, nil); c != 400 {
		t.Fatalf("empty report: %d", c)
	}
}

func TestNotificationPrefsAndQuietHours(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("POST", "/v1/circles/"+cid+"/places", map[string]any{"name": "Gym", "lat": 28.6, "lng": 77.2, "radius": 100}, 201, nil)
	arrive := func(i int) {
		a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.605, 77.2, time.Now().Add(-time.Duration(20-i*2)*time.Minute))}}, 200, nil)
		a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now().Add(-time.Duration(19-i*2)*time.Minute))}}, 200, nil)
	}
	var s struct {
		Notifications []struct {
			Category string `json:"category"`
			Push     bool   `json:"push"`
		} `json:"notifications"`
	}
	b.mustCall("GET", "/v1/me/settings", nil, 200, &s)
	if len(s.Notifications) < 8 || !s.Notifications[2].Push {
		t.Fatalf("catalog %+v", s.Notifications)
	}
	b.mustCall("PUT", "/v1/me/notification-prefs", map[string]any{"category": "places", "push": false}, 204, nil)
	arrive(0)
	e.srv.Wait()
	if e.push.has("Gym") {
		t.Fatal("pushed a category the person switched off")
	}
	var filtered int
	e.db.QueryRow(context.Background(), `SELECT count(*) FROM push_log WHERE user_id=$1 AND status='filtered'`, b.id).Scan(&filtered)
	if filtered == 0 {
		t.Fatal("the filtered push was not logged")
	}
	b.mustCall("PUT", "/v1/me/notification-prefs", map[string]any{"category": "places", "push": true}, 204, nil)
	// quiet hours: a window around now silences ordinary pushes but never an SOS
	now := time.Now().UTC()
	mins := int16(now.Hour()*60 + now.Minute())
	b.mustCall("PATCH", "/v1/me/settings", map[string]any{"quiet_start": (mins + 1380) % 1440, "quiet_end": (mins + 60) % 1440}, 200, nil)
	before := e.push.count()
	arrive(1)
	e.srv.Wait()
	if e.push.count() != before {
		t.Fatal("a quiet-hours push was delivered")
	}
	a.mustCall("POST", "/v1/circles/"+cid+"/sos", map[string]any{}, 204, nil)
	e.srv.Wait()
	if e.push.count() != before+1 {
		t.Fatal("SOS must break through quiet hours")
	}
	if c := b.call("PUT", "/v1/me/notification-prefs", map[string]any{"category": "safety", "push": false}, nil); c != 400 && c != 204 {
		t.Fatalf("unexpected status %d", c)
	}
}

func TestDeviceStateTellsTheCircle(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	_ = b
	a.mustCall("PUT", "/v1/me/device-state", map[string]any{"location_perm": "always", "app_version": "0.3.0", "timezone": "Asia/Kolkata"}, 204, nil)
	a.mustCall("PUT", "/v1/me/device-state", map[string]any{"location_perm": "denied"}, 204, nil)
	e.srv.Wait()
	if !e.push.has("turned off location") {
		t.Fatal("circle was not told the location was turned off")
	}
	before := e.push.count()
	a.mustCall("PUT", "/v1/me/device-state", map[string]any{"location_perm": "denied"}, 204, nil)
	e.srv.Wait()
	if e.push.count() != before {
		t.Fatal("repeated state spammed the circle")
	}
	if c := a.call("PUT", "/v1/me/device-state", map[string]any{"location_perm": "bogus"}, nil); c != 400 {
		t.Fatalf("bad permission accepted: %d", c)
	}
	a.mustCall("PUT", "/v1/me/device-state", map[string]any{"location_perm": "always"}, 204, nil)
	e.srv.Wait()
	if !e.push.has("sharing their location again") {
		t.Fatal("no recovery push")
	}
}

func TestPublicShareLink(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now())}}, 200, nil)
	var link struct {
		ID  string `json:"id"`
		URL string `json:"url"`
	}
	a.mustCall("POST", "/v1/me/share-links", map[string]any{"minutes": 60, "label": "Dad", "show_battery": false}, 201, &link)
	token := link.URL[strings.LastIndex(link.URL, "/")+1:]
	var pub struct {
		Name     string `json:"name"`
		Battery  int    `json:"battery"`
		Location *struct {
			Lat float64 `json:"lat"`
		} `json:"location"`
	}
	if c := e.call("GET", "/public/share/"+token, "", nil, &pub); c != 200 || pub.Name != "Asha" || pub.Location == nil || pub.Battery != -1 {
		t.Fatalf("public data %d %+v", c, pub)
	}
	resp, err := http.Get(e.ts.URL + "/s/" + token)
	if err != nil || resp.StatusCode != 200 || !strings.Contains(resp.Header.Get("Content-Security-Policy"), "default-src") || resp.Header.Get("Referrer-Policy") != "strict-origin" { // the site, never the secret path
		t.Fatalf("share page: %v %v", err, resp)
	}
	if c := e.call("GET", "/public/share/"+token[:len(token)-3]+"xyz", "", nil, nil); c != 404 {
		t.Fatalf("guessed token: %d", c)
	}
	var list []map[string]any
	a.mustCall("GET", "/v1/me/share-links", nil, 200, &list)
	if len(list) != 1 || list[0]["url"] != nil {
		t.Fatalf("the list must not expose the token: %v", list)
	}
	a.mustCall("DELETE", "/v1/me/share-links/"+link.ID, nil, 204, nil)
	if c := e.call("GET", "/public/share/"+token, "", nil, nil); c != 404 {
		t.Fatalf("revoked link still works: %d", c)
	}
}

func TestSiriTokenIsNarrow(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	b.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now())}}, 200, nil)
	var tok struct {
		Token string `json:"token"`
	}
	a.mustCall("POST", "/v1/me/siri-token", nil, 200, &tok)
	var ans struct {
		Text string `json:"text"`
	}
	if c := e.call("GET", "/v1/siri/where/"+b.id.String(), tok.Token, nil, &ans); c != 200 || !strings.Contains(ans.Text, "Bina") {
		t.Fatalf("siri where: %d %q", c, ans.Text)
	}
	for _, p := range []string{"/v1/me", "/v1/circles", "/v1/rooms"} {
		if c := e.call("GET", p, tok.Token, nil, nil); c != 403 {
			t.Fatalf("siri token reached %s: %d", p, c)
		}
	}
	if c := e.call("POST", "/v1/siri/checkin", tok.Token, map[string]any{}, &ans); c != 200 || !strings.Contains(ans.Text, "safe") {
		t.Fatalf("siri check-in: %d %q", c, ans.Text)
	}
	a.mustCall("DELETE", "/v1/me/siri-token", nil, 204, nil)
	if c := e.call("GET", "/v1/siri/where/"+b.id.String(), tok.Token, nil, nil); c != 401 {
		t.Fatalf("revoked siri token works: %d", c)
	}
	stranger := e.register("mallory")
	var st struct{ Token string }
	stranger.mustCall("POST", "/v1/me/siri-token", nil, 200, &st)
	if e.call("GET", "/v1/siri/where/"+b.id.String(), st.Token, nil, &ans); strings.Contains(ans.Text, "near") || strings.Contains(ans.Text, "at ") {
		t.Fatalf("siri leaked a stranger's location: %q", ans.Text)
	}
}

func TestDriveStartAndEndAreAnnounced(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	base := time.Now().Add(-12 * time.Minute)
	var pts []any
	for i := 0; i < 20; i++ {
		p := point(28.6+float64(i)*150/111320, 77.2, base.Add(time.Duration(i*10)*time.Second))
		p["speed"] = 15
		pts = append(pts, p)
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": pts}, 200, nil)
	e.srv.Wait()
	if !e.push.has("started a car trip") {
		t.Fatal("no drive-start push")
	}
	stop := point(28.6+19*150/111320.0, 77.2, base.Add(10*time.Minute))
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{stop}}, 200, nil)
	e.srv.Wait()
	if !e.push.has("finished a") {
		t.Fatal("no drive-end push")
	}
}

func TestImpossibleJumpsAreDropped(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	t0 := time.Now().Add(-2 * time.Minute)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, t0)}}, 200, nil)
	var r struct {
		Accepted int `json:"accepted"`
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(30.0, 77.2, t0.Add(5*time.Second))}}, 200, &r)
	if r.Accepted != 0 {
		t.Fatal("a 150 km jump in 5 seconds was accepted")
	}
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6005, 77.2, t0.Add(10*time.Second))}}, 200, &r)
	if r.Accepted != 1 {
		t.Fatal("a normal point was rejected")
	}
}

func TestSearchAndRouteUseTheServerClients(t *testing.T) {
	e := newEnv(t)
	a, _, cid := family(t, e)
	photon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"features":[{"geometry":{"coordinates":[77.07,28.59]},"properties":{"name":"Karim's","city":"Delhi","osm_value":"restaurant"}}]}`))
	}))
	defer photon.Close()
	osrm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"routes":[{"distance":4200,"duration":600}]}`))
	}))
	defer osrm.Close()
	e.srv.Places.PhotonURL, e.srv.Places.OSRMURL = photon.URL, osrm.URL
	a.mustCall("POST", "/v1/circles/"+cid+"/places", map[string]any{"name": "Karim Home", "lat": 28.6, "lng": 77.2, "radius": 100}, 201, nil)
	var hits []struct {
		Name, Source string
	}
	a.mustCall("GET", "/v1/search/places?q=karim&near=28.59,77.04", nil, 200, &hits)
	if len(hits) != 2 || hits[0].Source != "saved" || hits[1].Name != "Karim's" {
		t.Fatalf("hits %+v", hits)
	}
	var rt struct {
		DistanceM float64 `json:"distance_m"`
		Source    string  `json:"source"`
	}
	a.mustCall("GET", "/v1/route?from=28.6,77.2&to=28.62,77.25", nil, 200, &rt)
	if rt.Source != "osrm" || rt.DistanceM != 4200 {
		t.Fatalf("route %+v", rt)
	}
	if c := a.call("GET", "/v1/search/places?q=k", nil, nil); c != 400 {
		t.Fatalf("one-letter search: %d", c)
	}
	if c := a.call("GET", "/v1/route?from=nope&to=1,2", nil, nil); c != 400 {
		t.Fatalf("bad coordinates: %d", c)
	}
}

func TestMeetupETAsAndArrival(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	e.srv.Places.OSRMURL = "http://127.0.0.1:1" // unreachable: the estimate fallback answers
	b.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6129, 77.2, time.Now().Add(-time.Minute))}}, 200, nil)
	var m struct{ ID string }
	a.mustCall("POST", "/v1/circles/"+cid+"/meetups", map[string]any{"name": "India Gate", "lat": 28.6129, "lng": 77.2295, "minutes": 60}, 201, &m)
	var list []struct {
		People []struct {
			UserID  uuid.UUID `json:"user_id"`
			Arrived bool      `json:"arrived"`
			EtaS    float64   `json:"eta_s"`
		} `json:"people"`
	}
	b.mustCall("GET", "/v1/circles/"+cid+"/meetups", nil, 200, &list)
	if len(list) != 1 || len(list[0].People) != 2 {
		t.Fatalf("meetups %+v", list)
	}
	for _, p := range list[0].People {
		if p.UserID == b.id && p.EtaS <= 0 {
			t.Fatal("no ETA for a member who is away")
		}
	}
	b.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6129, 77.2295, time.Now())}}, 200, nil)
	e.srv.Wait()
	if !e.push.has("arrived at India Gate") {
		t.Fatal("no arrival push")
	}
	b.mustCall("GET", "/v1/circles/"+cid+"/meetups", nil, 200, &list)
	arrived := false
	for _, p := range list[0].People {
		arrived = arrived || (p.UserID == b.id && p.Arrived)
	}
	if !arrived {
		t.Fatal("arrival not recorded")
	}
	if c := b.call("DELETE", "/v1/meetups/"+m.ID, nil, nil); c != 403 {
		t.Fatalf("a member ended someone else's meetup: %d", c)
	}
	a.mustCall("DELETE", "/v1/meetups/"+m.ID, nil, 204, nil)
}

func TestSafeWalkOverdueAlertsTheCircle(t *testing.T) {
	e := newEnv(t)
	a, _, cid := family(t, e)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now().Add(-time.Minute))}}, 200, nil)
	var j struct{ ID string }
	a.mustCall("POST", "/v1/circles/"+cid+"/journeys", map[string]any{"name": "Home", "lat": 28.7, "lng": 77.2, "kind": "safe_walk", "deadline_minutes": 5}, 201, &j)
	e.sql(`UPDATE journeys SET deadline_at=now()-interval '1 minute' WHERE id=$1`, j.ID)
	e.srv.RunJobsNow(context.Background())
	e.srv.Wait()
	if !e.push.has("has not arrived at Home") {
		t.Fatal("no overdue alert")
	}
	before := e.push.count()
	e.srv.RunJobsNow(context.Background())
	e.srv.Wait()
	if e.push.count() != before {
		t.Fatal("the overdue alert repeated")
	}
}

func TestUnsubscribeSwitchesMarketingOff(t *testing.T) {
	e := newEnv(t)
	a := e.register("una")
	e.srv.ProcessMail(context.Background())
	e.sql(`UPDATE email_outbox SET send_after=now() WHERE template='tips'`)
	n := e.mail.Count("una@example.com")
	e.srv.ProcessMail(context.Background())
	if e.mail.Count("una@example.com") != n+1 {
		t.Fatal("tips email was not sent")
	}
	var link string
	for _, m := range e.mail.Sent {
		if m.To == "una@example.com" && m.Unsubscribe != "" {
			link = m.Unsubscribe
		}
	}
	if link == "" {
		t.Fatal("marketing mail has no unsubscribe link")
	}
	resp, err := http.Post(link[strings.Index(link, "/unsubscribe"):], "", nil)
	_ = resp
	_ = err
	req, _ := http.NewRequest("POST", e.ts.URL+link[strings.Index(link, "/unsubscribe"):], nil)
	r2, err := http.DefaultClient.Do(req)
	if err != nil || r2.StatusCode != 200 {
		t.Fatalf("unsubscribe: %v %v", err, r2)
	}
	e.sql(`INSERT INTO email_outbox(user_id,to_email,template,category) VALUES($1,'una@example.com','tips','marketing')`, a.id)
	n = e.mail.Count("una@example.com")
	e.srv.ProcessMail(context.Background())
	if e.mail.Count("una@example.com") != n {
		t.Fatal("mail sent after unsubscribing")
	}
	bad := link[strings.Index(link, "/unsubscribe"):]
	bad = bad[:len(bad)-4] + "0000"
	if rr, _ := http.Get(e.ts.URL + bad); rr.StatusCode != 400 {
		t.Fatalf("forged unsubscribe link: %d", rr.StatusCode)
	}
}

func TestAdminSuspendAndBroadcast(t *testing.T) {
	e := newEnv(t)
	boss, u := e.register("boss"), e.register("usr")
	e.makeAdmin(boss)
	var list []map[string]any
	boss.mustCall("GET", "/v1/admin/users?q=usr", nil, 200, &list)
	if len(list) != 1 {
		t.Fatalf("users %v", list)
	}
	boss.mustCall("GET", "/v1/admin/users/"+u.id.String(), nil, 200, nil)
	u.mustCall("GET", "/v1/me", nil, 200, nil)
	boss.mustCall("POST", "/v1/admin/users/"+u.id.String()+"/suspend", map[string]any{"reason": "testing"}, 204, nil)
	if c := u.call("GET", "/v1/me", nil, nil); c != 401 {
		t.Fatalf("suspended person still signed in: %d", c)
	}
	e.mustPublic("POST", "/v1/auth/login", map[string]any{"email": "usr@example.com", "password": "password123"}, 403)
	if c := boss.call("POST", "/v1/admin/users/"+boss.id.String()+"/suspend", map[string]any{}, nil); c != 400 {
		t.Fatalf("an admin suspended themselves: %d", c)
	}
	boss.mustCall("POST", "/v1/admin/users/"+u.id.String()+"/unsuspend", nil, 204, nil)
	e.mustPublic("POST", "/v1/auth/login", map[string]any{"email": "usr@example.com", "password": "password123"}, 200)
	var sent struct{ Recipients int }
	boss.mustCall("POST", "/v1/admin/broadcast", map[string]any{"title": "Hello", "body": "News", "all": true, "push": true, "email": true}, 200, &sent)
	if sent.Recipients != 2 {
		t.Fatalf("recipients %d", sent.Recipients)
	}
	var audit []map[string]any
	boss.mustCall("GET", "/v1/admin/audit?kind=admin.", nil, 200, &audit)
	if len(audit) < 3 {
		t.Fatalf("admin actions were not audited: %d", len(audit))
	}
	var pages []byte
	resp, _ := http.Get(e.ts.URL + "/admin")
	if resp.StatusCode != 200 || resp.Header.Get("X-Frame-Options") != "DENY" {
		t.Fatalf("admin page: %v", resp)
	}
	_ = pages
}

func TestTimedPauseResumesAndNotifies(t *testing.T) {
	e := newEnv(t)
	a, _, cid := family(t, e)
	a.mustCall("PUT", "/v1/circles/"+cid+"/sharing", map[string]any{"sharing": false, "minutes": 60}, 204, nil)
	e.srv.Wait()
	if !e.push.has("paused location sharing for 1 hours") && !e.push.has("paused location sharing") {
		t.Fatal("circle not told about the pause")
	}
	e.sql(`UPDATE circle_members SET sharing_resume_at=now()-interval '1 minute' WHERE circle_id=$1 AND user_id=$2`, cid, a.id)
	e.srv.RunJobsNow(context.Background())
	var sharing bool
	e.db.QueryRow(context.Background(), `SELECT sharing FROM circle_members WHERE circle_id=$1 AND user_id=$2`, cid, a.id).Scan(&sharing)
	if !sharing {
		t.Fatal("sharing did not resume")
	}
}

func TestGroupChatManagement(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	_ = cid
	c := e.register("gcc")
	var circles []struct {
		InviteCode string `json:"invite_code"`
	}
	a.mustCall("GET", "/v1/circles", nil, 200, &circles)
	c.mustCall("POST", "/v1/circles/join", map[string]string{"code": circles[0].InviteCode}, 200, nil)
	var room struct{ ID string }
	a.mustCall("POST", "/v1/rooms", map[string]any{"kind": "group", "name": "Trip", "user_ids": []uuid.UUID{b.id}}, 201, &room)
	if c := b.call("PATCH", "/v1/rooms/"+room.ID, map[string]any{"name": "Hijack"}, nil); c != 403 {
		t.Fatalf("a member renamed the group: %d", c)
	}
	a.mustCall("PATCH", "/v1/rooms/"+room.ID, map[string]any{"name": "Trip 2027"}, 204, nil)
	a.mustCall("POST", "/v1/rooms/"+room.ID+"/members", map[string]any{"user_ids": []uuid.UUID{c.id}}, 200, nil)
	b.mustCall("PUT", "/v1/rooms/"+room.ID+"/prefs", map[string]any{"mute_minutes": 60, "pinned": true}, 204, nil)
	a.mustCall("POST", "/v1/rooms/"+room.ID+"/messages", map[string]any{"body": "packing list", "client_id": "g1"}, 201, nil)
	e.srv.Wait()
	var rooms []struct {
		ID     string `json:"id"`
		Pinned bool   `json:"pinned"`
	}
	b.mustCall("GET", "/v1/rooms", nil, 200, &rooms)
	if rooms[0].ID != room.ID || !rooms[0].Pinned {
		t.Fatalf("pinned room not first: %+v", rooms)
	}
	var hits []map[string]any
	c.mustCall("GET", "/v1/rooms/"+room.ID+"/search?q=packing", nil, 200, &hits)
	if len(hits) != 1 {
		t.Fatalf("search %v", hits)
	}
	var detail struct {
		Members []struct{ Role string } `json:"members"`
	}
	c.mustCall("GET", "/v1/rooms/"+room.ID, nil, 200, &detail)
	if len(detail.Members) != 3 {
		t.Fatalf("members %v", detail.Members)
	}
	b.mustCall("DELETE", "/v1/rooms/"+room.ID+"/members/"+b.id.String(), nil, 204, nil)
	if c := b.call("GET", "/v1/rooms/"+room.ID, nil, nil); c != 404 {
		t.Fatalf("left the group but can still read it: %d", c)
	}
}

func TestExportAndBootstrap(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now())}}, 200, nil)
	var out map[string]any
	a.mustCall("GET", "/v1/me/export", nil, 200, &out)
	for _, k := range []string{"profile", "circles", "location_history", "sessions", "settings"} {
		if out[k] == nil {
			t.Fatalf("export lacks %s", k)
		}
	}
	var boot struct {
		Circles  []any `json:"circles"`
		Settings any   `json:"settings"`
	}
	a.mustCall("GET", "/v1/bootstrap", nil, 200, &boot)
	if len(boot.Circles) != 1 || boot.Settings == nil {
		t.Fatalf("bootstrap %+v", boot)
	}
}

func TestEmailChangeAndGoogleLinkRules(t *testing.T) {
	e := newEnv(t)
	a := e.register("chg")
	a.mustCall("POST", "/v1/me/email", map[string]any{"new_email": "new@example.com", "password": "wrong-pass1"}, 403, nil)
	a.mustCall("POST", "/v1/me/email", map[string]any{"new_email": "new@example.com", "password": "password123"}, 204, nil)
	code := e.mailCode("new@example.com", "confirms your new Within email")
	a.mustCall("POST", "/v1/me/email/confirm", map[string]any{"new_email": "new@example.com", "code": code}, 200, nil)
	if !e.sentTo("chg@example.com", "email was changed") {
		t.Fatal("old address was not told")
	}
	e.mustPublic("POST", "/v1/auth/login", map[string]any{"email": "new@example.com", "password": "password123"}, 200)
	if c := a.call("DELETE", "/v1/me/google", nil, nil); c != 400 && c != 200 {
		t.Fatalf("unlink without link: %d", c)
	}
	if c := a.call("POST", "/v1/me/google", map[string]any{"id_token": "x"}, nil); c != 503 {
		t.Fatalf("google not configured should say so: %d", c)
	}
}

func TestPetsAndEventsCanOnlyBeRemovedByTheirCreatorOrAnAdmin(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	var pet struct{ ID string }
	b.mustCall("POST", "/v1/circles/"+cid+"/pets", map[string]any{"name": "Coco"}, 201, &pet)
	c := e.register("pcx")
	var cs []struct {
		InviteCode string `json:"invite_code"`
	}
	a.mustCall("GET", "/v1/circles", nil, 200, &cs)
	c.mustCall("POST", "/v1/circles/join", map[string]string{"code": cs[0].InviteCode}, 200, nil)
	if got := c.call("DELETE", "/v1/pets/"+pet.ID, nil, nil); got != 403 {
		t.Fatalf("a member deleted someone else's pet: %d", got)
	}
	a.mustCall("DELETE", "/v1/pets/"+pet.ID, nil, 204, nil)
}

// Review fix: a Siri token (or an account pending deletion) must not open the live-location socket.
func TestSiriTokenCannotOpenTheLiveSocket(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	var tok struct{ Token string }
	a.mustCall("POST", "/v1/me/siri-token", nil, 200, &tok)
	req, _ := http.NewRequest("GET", e.ts.URL+"/v1/ws", nil)
	req.Header.Set("Authorization", "Bearer "+tok.Token)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Sec-WebSocket-Version", "13")
	req.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != 403 {
		t.Fatalf("siri token on the socket: %v %v", err, resp)
	}
	a.mustCall("DELETE", "/v1/me", map[string]string{"password": "password123"}, 202, nil)
	req.Header.Set("Authorization", "Bearer "+a.access)
	if resp, err := http.DefaultClient.Do(req); err != nil || resp.StatusCode != 403 {
		t.Fatalf("pending account on the socket: %v %v", err, resp)
	}
}

// Review fix: a deletion started by an admin cannot be undone by the person.
func TestAdminDeletionCannotBeRestoredByThePerson(t *testing.T) {
	e := newEnv(t)
	boss, u := e.register("adminx"), e.register("victim")
	e.makeAdmin(boss)
	boss.mustCall("POST", "/v1/admin/users/"+u.id.String()+"/delete", map[string]any{"immediate": false}, 204, nil)
	e.mustPublic("POST", "/v1/auth/login", map[string]any{"email": "victim@example.com", "password": "password123"}, 200)
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	e.call("POST", "/v1/auth/login", "", map[string]any{"email": "victim@example.com", "password": "password123"}, &tok)
	if c := e.call("POST", "/v1/me/restore", tok.AccessToken, nil, nil); c != 403 {
		t.Fatalf("the person undid an admin deletion: %d", c)
	}
	boss.mustCall("POST", "/v1/admin/users/"+u.id.String()+"/restore", nil, 204, nil)
	if c := e.call("POST", "/v1/me/restore", tok.AccessToken, nil, nil); c != 200 {
		t.Fatalf("after the admin restored it: %d", c)
	}
}

// Review fix: restoring an account must not switch discoverability back on if the person had turned it off.
func TestRestoreKeepsTheDiscoverableChoice(t *testing.T) {
	e := newEnv(t)
	a := e.register("hidden1")
	a.mustCall("PATCH", "/v1/me", map[string]any{"discoverable": false}, 200, nil)
	a.mustCall("DELETE", "/v1/me", map[string]string{"password": "password123"}, 202, nil)
	a.mustCall("POST", "/v1/me/restore", nil, 200, nil)
	var me struct {
		Discoverable bool `json:"discoverable"`
	}
	a.mustCall("GET", "/v1/me", nil, 200, &me)
	if me.Discoverable {
		t.Fatal("restore made a hidden profile discoverable")
	}
}

// Review fix: a check-in carries coordinates only for circles where the person is actually sharing.
func TestCheckInDoesNotRevealAPausedPosition(t *testing.T) {
	e := newEnv(t)
	a, b, cid := family(t, e)
	a.mustCall("POST", "/v1/location", map[string]any{"points": []any{point(28.6, 77.2, time.Now())}}, 200, nil)
	a.mustCall("PUT", "/v1/circles/"+cid+"/sharing", map[string]any{"sharing": false}, 204, nil)
	a.mustCall("POST", "/v1/circles/"+cid+"/checkin", map[string]any{"lat": 28.6, "lng": 77.2, "message": "ok"}, 204, nil)
	var tok struct{ Token string }
	a.mustCall("POST", "/v1/me/siri-token", nil, 200, &tok)
	e.call("POST", "/v1/siri/checkin", tok.Token, map[string]any{}, nil)
	var events []struct {
		Kind string         `json:"kind"`
		Data map[string]any `json:"data"`
	}
	b.mustCall("GET", "/v1/circles/"+cid+"/events", nil, 200, &events)
	n := 0
	for _, ev := range events {
		if ev.Kind == "checkin" {
			n++
			if ev.Data["lat"] != nil || ev.Data["lng"] != nil {
				t.Fatalf("a paused person's check-in leaked coordinates: %v", ev.Data)
			}
		}
	}
	if n == 0 {
		t.Fatal("no check-in events to inspect")
	}
}

// Review fix: linking a Google account needs the account's password, and the owner is emailed.
func TestLinkingGoogleNeedsThePassword(t *testing.T) {
	e := newEnv(t)
	fg := newFakeGoogle(t)
	g := api.NewGoogle([]string{"client-ios"})
	g.JWKSURL = fg.ts.URL
	e.srv.Google = g
	a := e.register("linker")
	tok := fg.token(t, fg.key, fg.claims("someone-else@gmail.com"))
	if c := a.call("POST", "/v1/me/google", map[string]any{"id_token": tok}, nil); c != 403 {
		t.Fatalf("linked without the password: %d", c)
	}
	if c := a.call("POST", "/v1/me/google", map[string]any{"id_token": tok, "password": "wrong-pass1"}, nil); c != 403 {
		t.Fatalf("linked with a wrong password: %d", c)
	}
	var me struct {
		GoogleLinked bool `json:"google_linked"`
	}
	a.mustCall("POST", "/v1/me/google", map[string]any{"id_token": tok, "password": "password123"}, 200, &me)
	if !me.GoogleLinked {
		t.Fatal("not linked")
	}
	if !e.sentTo("linker@example.com", "Google account was linked") {
		t.Fatal("the owner was not told")
	}
}

// Review fix: an open socket is closed when its session is revoked or the account is locked.
func TestSocketsCloseWhenTheSessionEnds(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	boss := e.register("sockboss")
	e.makeAdmin(boss)
	closed := func(c interface {
		Read(ctx context.Context) (int, []byte, error)
	}) bool {
		return false
	}
	_ = closed
	ws := e.dialWS(a.access)
	defer ws.CloseNow()
	a.mustCall("POST", "/v1/auth/logout", nil, 204, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if _, _, err := ws.Read(ctx); err == nil || ctx.Err() != nil {
		t.Fatalf("the socket stayed open after sign-out: %v", err)
	}
	b := e.register("sockb")
	ws2 := e.dialWS(b.access)
	defer ws2.CloseNow()
	boss.mustCall("POST", "/v1/admin/users/"+b.id.String()+"/suspend", map[string]any{"reason": "x"}, 204, nil)
	ctx2, cancel2 := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel2()
	if _, _, err := ws2.Read(ctx2); err == nil || ctx2.Err() != nil {
		t.Fatalf("the socket stayed open after suspension: %v", err)
	}
}
