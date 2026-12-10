package api_test

import (
	"context"
	"testing"
	"time"
)

func TestFlagsSeasonsAndAdminGrants(t *testing.T) {
	e := newEnv(t)
	boss, u := e.register("flagboss"), e.register("flaguser")
	e.makeAdmin(boss)

	// public config works before sign-in and only exposes public flags
	var cfg struct {
		Flags  map[string]bool `json:"flags"`
		Season *struct {
			Key string `json:"key"`
		} `json:"season"`
	}
	e.call("GET", "/v1/config", "", nil, &cfg)
	if _, leaked := cfg.Flags["stories"]; leaked {
		t.Fatal("a private flag was visible before sign-in")
	}
	if !cfg.Flags["festival_themes"] {
		t.Fatal("public flag missing")
	}

	// turning a flag off reaches the app through bootstrap
	boss.mustCall("PUT", "/v1/admin/flags/stories", map[string]any{"enabled": false}, 204, nil)
	var boot struct {
		Flags map[string]bool `json:"flags"`
	}
	u.mustCall("GET", "/v1/bootstrap", nil, 200, &boot)
	if boot.Flags["stories"] {
		t.Fatal("stories should be off")
	}
	if !boot.Flags["feed"] {
		t.Fatal("feed should still be on")
	}
	// a non-admin cannot change flags
	if c := u.call("PUT", "/v1/admin/flags/stories", map[string]any{"enabled": true}, nil); c != 403 {
		t.Fatalf("flag change by a normal user: %d", c)
	}

	// a festival that covers today is picked up; one that does not is ignored
	today := time.Now().UTC().Format("2006-01-02")
	boss.mustCall("POST", "/v1/admin/seasons", map[string]any{"key": "testfest", "name": "Test", "starts_on": today, "ends_on": today, "yearly": false,
		"colors": []string{"#111111", "#222222", "#333333"}, "tagline": "Hello", "enabled": true}, 204, nil)
	e.call("GET", "/v1/config", "", nil, &cfg)
	if cfg.Season == nil || cfg.Season.Key != "testfest" {
		t.Fatalf("season not active: %+v", cfg.Season)
	}
	boss.mustCall("DELETE", "/v1/admin/seasons/testfest", nil, 204, nil)
	e.call("GET", "/v1/config", "", nil, &cfg)
	if cfg.Season != nil && cfg.Season.Key == "testfest" {
		t.Fatal("deleted season still active")
	}

	// adding an admin by email: waits for sign-up, then applies once the address is verified
	boss.mustCall("POST", "/v1/admin/admins", map[string]any{"email": "later@example.com"}, 200, nil)
	later := e.register("later")
	later.mustCall("POST", "/v1/auth/verify", map[string]any{"code": e.mailCode("later@example.com", "verification code")}, 200, nil) // verifying applies the grant
	var isAdmin bool
	if err := e.db.QueryRow(context.Background(), `SELECT is_admin FROM users WHERE id=$1`, later.id).Scan(&isAdmin); err != nil || !isAdmin {
		t.Fatalf("the pending admin grant did not apply: %v %v", isAdmin, err)
	}
	// taking admin away through the user page must stick: the sync job must not hand it back
	boss.mustCall("POST", "/v1/admin/admins", map[string]any{"email": "later@example.com"}, 200, nil)
	boss.mustCall("POST", "/v1/admin/users/"+later.id.String()+"/admin", map[string]any{"admin": false}, 204, nil)
	if err := e.srv.SyncAdminsForTest(context.Background()); err != nil {
		t.Fatal(err)
	}
	e.db.QueryRow(context.Background(), `SELECT is_admin FROM users WHERE id=$1`, later.id).Scan(&isAdmin)
	if isAdmin {
		t.Fatal("the sync job re-granted admin rights that were taken away")
	}
	boss.mustCall("POST", "/v1/admin/admins", map[string]any{"email": "later@example.com"}, 200, nil) // a fresh invitation applies
	if err := e.srv.SyncAdminsForTest(context.Background()); err != nil {
		t.Fatal(err)
	}
	e.db.QueryRow(context.Background(), `SELECT is_admin FROM users WHERE id=$1`, later.id).Scan(&isAdmin)
	if !isAdmin {
		t.Fatal("a new invitation did not apply")
	}
	boss.mustCall("DELETE", "/v1/admin/admins", map[string]any{"email": "later@example.com"}, 204, nil)
	e.db.QueryRow(context.Background(), `SELECT is_admin FROM users WHERE id=$1`, later.id).Scan(&isAdmin)
	if isAdmin {
		t.Fatal("admin rights were not removed")
	}
}
