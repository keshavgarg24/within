package api_test

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestCampaignsNowLaterAndWho(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	e.makeAdmin(a)
	e.sql(`UPDATE devices SET platform='android' WHERE user_id=$1`, a.id)
	b.mustCall("POST", "/v1/admin/broadcast", map[string]any{"title": "x", "body": "y", "push": true, "all": true}, 403, nil)

	var res struct {
		Recipients int
		Scheduled  bool
	}
	a.mustCall("POST", "/v1/admin/broadcast", map[string]any{"title": "x", "body": "y", "push": true}, 400, nil)
	a.mustCall("POST", "/v1/admin/broadcast", map[string]any{"title": "x", "body": "y", "push": true, "all": true, "link": "https://evil.example"}, 400, nil)
	a.mustCall("POST", "/v1/admin/broadcast", map[string]any{"title": "New", "body": "Hello", "push": true, "all": true, "platform": "ios", "link": "/feed"}, 200, &res)
	if res.Recipients != 1 || res.Scheduled {
		t.Fatalf("only the iPhone user: %+v", res)
	}
	e.srv.Wait()
	var list []struct {
		Title                   string
		Delivered, Failed, Held int
		Recipients              int
	}
	a.mustCall("GET", "/v1/admin/campaigns", nil, 200, &list)
	if len(list) != 1 || list[0].Delivered != 1 {
		t.Fatalf("delivery was not counted: %+v", list)
	}

	a.mustCall("POST", "/v1/admin/broadcast", map[string]any{"title": "Later", "body": "Soon", "push": true, "all": true,
		"send_at": time.Now().Add(time.Hour).Format(time.RFC3339)}, 200, &res)
	if !res.Scheduled {
		t.Fatal("not scheduled")
	}
	count := func() (n int) {
		e.db.QueryRow(context.Background(), `SELECT count(*) FROM notifications WHERE user_id=$1 AND data->>'title'='Later'`, b.id).Scan(&n)
		return
	}
	e.srv.SendDueCampaigns(context.Background())
	if count() != 0 {
		t.Fatal("sent early")
	}
	e.db.Exec(context.Background(), `UPDATE campaigns SET send_at=now() WHERE title='Later'`)
	e.srv.SendDueCampaigns(context.Background())
	e.srv.SendDueCampaigns(context.Background())
	if count() != 1 {
		t.Fatalf("a scheduled campaign must arrive exactly once, got %d", count())
	}
}

func TestAutomationsAreRareAndCanBeSwitchedOff(t *testing.T) {
	e := newEnv(t)
	u := e.register("lonely")
	e.db.Exec(context.Background(), `UPDATE users SET created_at=now()-interval '3 days 1 hour' WHERE id=$1`, u.id)
	e.srv.SetAutomationHours(0, 23)
	sent := func() (n int) {
		e.db.QueryRow(context.Background(), `SELECT count(*) FROM sent_markers WHERE user_id=$1 AND kind LIKE 'auto:%'`, u.id).Scan(&n)
		return
	}
	e.db.Exec(context.Background(), `UPDATE automations SET enabled=false`)
	if err := e.srv.RunAutomations(context.Background()); err != nil {
		t.Fatal(err)
	}
	if sent() != 0 {
		t.Fatal("a switched-off automation ran")
	}
	e.db.Exec(context.Background(), `UPDATE automations SET enabled=true`)
	for range 3 {
		if err := e.srv.RunAutomations(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if sent() != 1 {
		t.Fatalf("one nudge every three days, got %d", sent())
	}
}

func TestWebsiteSettingsAndValidation(t *testing.T) {
	e := newEnv(t)
	a, _, _ := family(t, e)
	e.makeAdmin(a)
	a.mustCall("PUT", "/v1/admin/config", map[string]string{"min_version_ios": "soon"}, 400, nil)
	a.mustCall("PUT", "/v1/admin/config", map[string]string{"app_icon": "pirate"}, 400, nil)
	a.mustCall("PUT", "/v1/admin/config", map[string]string{"download_note": "<script>alert(1)</script>", "support_email": "help@example.com", "app_icon": "diwali"}, 204, nil)
	get := func(path string) (int, string) {
		res, err := http.Get(e.ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	code, home := get("/")
	if code != 200 || !strings.Contains(home, `href="/support"`) || strings.Contains(home, "<script>alert") {
		t.Fatalf("home page %d", code)
	}
	for _, p := range []string{"/support", "/privacy", "/terms", "/site/logo.svg", "/site/icon.png", "/site/appicon-diwali.png", "/robots.txt", "/admin"} {
		if code, _ := get(p); code != 200 {
			t.Fatalf("%s = %d", p, code)
		}
	}
	for _, p := range []string{"/site/home.html", "/site/..%2f..%2fadmin.go", "/nothing"} {
		if code, _ := get(p); code != 404 {
			t.Fatalf("%s = %d, want 404", p, code)
		}
	}
}

func TestAdminSeesOnlyReportedPosts(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	e.makeAdmin(a)
	var secret, flagged struct{ ID int64 }
	b.mustCall("POST", "/v1/posts", map[string]any{"caption": "my diary", "visibility": "private"}, 201, &secret)
	b.mustCall("POST", "/v1/posts", map[string]any{"caption": "rude words"}, 201, &flagged)
	var rows []struct{ Caption string }
	a.mustCall("GET", "/v1/admin/posts", nil, 200, &rows)
	if len(rows) != 0 {
		t.Fatalf("unreported posts are visible: %+v", rows)
	}
	a.mustCall("POST", "/v1/reports", map[string]any{"kind": "post", "target_user": b.id, "target_ref": fmt.Sprint(flagged.ID), "reason": "abusive"}, 201, nil)
	a.mustCall("GET", "/v1/admin/posts", nil, 200, &rows)
	if len(rows) != 1 || rows[0].Caption != "rude words" {
		t.Fatalf("reported posts: %+v", rows)
	}
}
