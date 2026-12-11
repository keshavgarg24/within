package api_test

import (
	"context"

	"strings"
	"testing"
	"within/server/internal/api"
)

func wrong(code string) string {
	if code == "000000" {
		return "111111"
	}
	return "000000"
}

func TestSigningUpNeedsTheEmailedCode(t *testing.T) {
	e := newEnv(t)
	e.srv.VerifySignups, e.srv.MailDomain = true, "within.example.com"
	body := map[string]string{"email": "new@example.com", "password": "password123", "username": "newperson", "display_name": "New Person"}
	var pending struct {
		Verify      bool   `json:"verify"`
		SignupID    string `json:"signup_id"`
		AccessToken string `json:"access_token"`
	}
	if c := e.call("POST", "/v1/auth/register", "", body, &pending); c != 202 || !pending.Verify || pending.SignupID == "" || pending.AccessToken != "" {
		t.Fatalf("register: %d %+v", c, pending)
	}
	// no account yet: the password does not work
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "new@example.com", "password": "password123"}, nil); c != 401 {
		t.Fatalf("login before the code: %d", c)
	}
	code := e.mailCode("new@example.com", "is your Within code")
	if m, _ := e.mail.Last("new@example.com"); !strings.Contains(m.From, "noreply@within.example.com") {
		t.Fatalf("sent from %q", m.From)
	}
	verify := "/v1/auth/register/verify"
	if c := e.call("POST", verify, "", map[string]string{"signup_id": pending.SignupID, "code": wrong(code)}, nil); c != 400 {
		t.Fatalf("wrong code: %d", c)
	}
	var in struct {
		AccessToken string `json:"access_token"`
		User        struct {
			EmailVerified bool `json:"email_verified"`
		} `json:"user"`
	}
	if c := e.call("POST", verify, "", map[string]string{"signup_id": pending.SignupID, "code": code}, &in); c != 201 || in.AccessToken == "" || !in.User.EmailVerified {
		t.Fatalf("verify: %d %+v", c, in)
	}
	e.srv.ProcessMail(context.Background())
	if m, _ := e.mail.Last("new@example.com"); !strings.HasPrefix(m.Subject, "Welcome to Within") || !strings.Contains(m.From, "hello@within.example.com") {
		t.Fatalf("welcome: %q from %q", m.Subject, m.From)
	}
	if c := e.call("POST", verify, "", map[string]string{"signup_id": pending.SignupID, "code": code}, nil); c != 400 {
		t.Fatalf("code used twice: %d", c)
	}
}

func TestSigningInWithACodeAndUnprovedAccounts(t *testing.T) {
	e := newEnv(t)
	// an account made before codes were required, never confirmed, by someone who may not own the address
	old := e.register("victim")
	if _, err := e.db.Exec(context.Background(), `UPDATE users SET google_sub='strangers-google' WHERE id=$1`, old.id); err != nil {
		t.Fatal(err)
	}
	e.srv.VerifySignups = true
	login := map[string]string{"email": "victim@example.com", "password": "password123"}
	var refused struct{ Error string }
	if c := e.call("POST", "/v1/auth/login", "", login, &refused); c != 403 || refused.Error != "verify_email" {
		t.Fatalf("unconfirmed login: %d %q", c, refused.Error)
	}

	// asking for an address without an account looks the same and sends nothing
	if c := e.call("POST", "/v1/auth/code", "", map[string]string{"email": "nobody@example.com"}, nil); c != 202 {
		t.Fatalf("unknown address: %d", c)
	}
	if !e.sentTo("nobody@example.com", "no Within account") {
		t.Fatal("the owner of the inbox was not told how to join")
	}
	if m, _ := e.mail.Last("nobody@example.com"); strings.Contains(m.Text, "Code:") {
		t.Fatal("a code was sent for an account that does not exist")
	}

	if c := e.call("POST", "/v1/auth/code", "", map[string]string{"email": "victim@example.com"}, nil); c != 202 {
		t.Fatalf("ask: %d", c)
	}
	code := e.mailCode("victim@example.com", "sign-in code")
	// someone else asking again must not cancel the code already in the owner's hands
	e.call("POST", "/v1/auth/code", "", map[string]string{"email": "victim@example.com"}, nil)
	if c := e.call("POST", "/v1/auth/code/verify", "", map[string]string{"email": "victim@example.com", "code": code}, nil); c != 200 {
		t.Fatalf("sign in with code: %d", c)
	}
	// the owner of the inbox did not know the password, so the stranger who set it is shut out
	if c := e.call("POST", "/v1/auth/login", "", login, nil); c != 401 {
		t.Fatalf("old password still works: %d", c)
	}
	if c := old.call("GET", "/v1/me", nil, nil); c != 401 {
		t.Fatalf("old session still works: %d", c)
	}
	var linked bool
	if err := e.db.QueryRow(context.Background(), `SELECT google_sub IS NOT NULL FROM users WHERE id=$1`, old.id).Scan(&linked); err != nil || linked {
		t.Fatalf("the stranger's Google link survived: %v %v", linked, err)
	}
}

func TestConfirmingAfterPasswordSignInKeepsThePassword(t *testing.T) {
	e := newEnv(t)
	e.register("honest")
	e.srv.VerifySignups = true
	login := map[string]string{"email": "honest@example.com", "password": "password123"}
	e.call("POST", "/v1/auth/login", "", login, nil)
	code := e.mailCode("honest@example.com", "sign-in code")
	if c := e.call("POST", "/v1/auth/code/verify", "", map[string]string{"email": "honest@example.com", "code": code, "password": "password123"}, nil); c != 200 {
		t.Fatalf("verify: %d", c)
	}
	if c := e.call("POST", "/v1/auth/login", "", login, nil); c != 200 {
		t.Fatalf("password gone: %d", c)
	}
}

func TestAFreshCodeWorksAfterTooManyWrongTries(t *testing.T) {
	e := newEnv(t)
	e.register("clumsy")
	ask := func() string {
		if c := e.call("POST", "/v1/auth/code", "", map[string]string{"email": "clumsy@example.com"}, nil); c != 202 {
			t.Fatalf("ask: %d", c)
		}
		return e.mailCode("clumsy@example.com", "sign-in code")
	}
	try := func(code string) int {
		return e.call("POST", "/v1/auth/code/verify", "", map[string]string{"email": "clumsy@example.com", "code": code}, nil)
	}
	first := ask()
	for range 5 {
		try(wrong(first))
	}
	if c := try(first); c != 429 {
		t.Fatalf("a code past its tries: %d", c)
	}
	e.mail.Sent = nil
	if c := try(ask()); c != 200 {
		t.Fatalf("the new code: %d", c)
	}
}

// Linking Google to an account whose address was already confirmed must not take away its password.
func TestGoogleDoesNotWipeAProvedAccountsPassword(t *testing.T) {
	e := newEnv(t)
	u := e.register("owner")
	e.sql(`UPDATE users SET email_verified=true WHERE id=$1`, u.id)
	fg := newFakeGoogle(t)
	g := api.NewGoogle([]string{"client-ios"})
	g.JWKSURL = fg.ts.URL
	e.srv.Google = g
	if c := e.call("POST", "/v1/auth/google", "", map[string]string{"id_token": fg.token(t, fg.key, fg.claims("owner@example.com"))}, nil); c != 200 {
		t.Fatalf("google: %d", c)
	}
	// a Google-only account may set its first password without an old one
	e.sql(`UPDATE users SET password_hash='!' WHERE id=$1`, u.id)
	if c := u.call("GET", "/v1/me", nil, nil); c != 200 {
		t.Fatalf("existing session was signed out: %d", c)
	}
	if c := u.call("POST", "/v1/auth/password", map[string]string{"new_password": "brand-new-pass1"}, nil); c == 204 {
		t.Fatal("a first password was set with nothing but a session")
	}
	e.call("POST", "/v1/auth/forgot", "", map[string]string{"email": "owner@example.com"}, nil)
	code := e.mailCode("owner@example.com", "resets your Within password")
	if c := u.call("POST", "/v1/auth/password", map[string]string{"new_password": "brand-new-pass1", "code": code}, nil); c != 204 {
		t.Fatalf("setting a first password with the emailed code: %d", c)
	}
	if c := e.call("POST", "/v1/auth/login", "", map[string]string{"email": "owner@example.com", "password": "brand-new-pass1"}, nil); c != 200 {
		t.Fatalf("the new password does not work: %d", c)
	}
}
