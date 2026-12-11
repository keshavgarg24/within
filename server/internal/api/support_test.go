package api_test

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"
)

func TestSupportLandsInTheConsoleAndAnswersReachOnlyTheAsker(t *testing.T) {
	e := newEnv(t)
	e.srv.MailDomain = "within.example.com"
	asker, other, boss := e.register("asker"), e.register("other"), e.register("boss")
	e.makeAdmin(boss)

	var made struct{ ID int64 }
	asker.mustCall("POST", "/v1/support", map[string]string{"subject": "Map stuck", "message": "My dot does not move"}, 201, &made)
	id := strconv.FormatInt(made.ID, 10)
	if !e.sentTo("asker@example.com", "We got your message") {
		t.Fatal("no confirmation to the person who asked")
	}
	other.mustCall("POST", "/v1/support/"+id, map[string]string{"message": "let me in"}, 404, nil)
	other.mustCall("GET", "/v1/admin/support", nil, 403, nil)
	var mine []map[string]any
	other.mustCall("GET", "/v1/support", nil, 200, &mine)
	if len(mine) != 0 {
		t.Fatalf("someone else sees the request: %v", mine)
	}

	var list []struct {
		ID     int64
		Unread bool
		Email  string
	}
	boss.mustCall("GET", "/v1/admin/support?status=open", nil, 200, &list)
	if len(list) != 1 || !list[0].Unread || list[0].Email != "asker@example.com" {
		t.Fatalf("console: %+v", list)
	}
	boss.mustCall("POST", "/v1/admin/support/"+id+"/reply", map[string]any{"message": "Fixed in the new version", "resolve": true}, 204, nil)
	if !e.sentTo("asker@example.com", "Resolved: Map stuck") || e.sentTo("other@example.com", "Map stuck") {
		t.Fatal("the answer went to the wrong place")
	}
	m, _ := e.mail.Last("asker@example.com")
	if !strings.Contains(m.From, "info@within.example.com") || m.ReplyTo != "" || !strings.Contains(m.Text, "Fixed in the new version") {
		t.Fatalf("answer: from %q reply-to %q", m.From, m.ReplyTo)
	}
	var seen []struct {
		Status   string
		Messages []struct {
			FromTeam bool `json:"from_team"`
		}
	}
	asker.mustCall("GET", "/v1/support", nil, 200, &seen)
	if len(seen) != 1 || seen[0].Status != "resolved" || len(seen[0].Messages) != 2 || !seen[0].Messages[1].FromTeam {
		t.Fatalf("in the app: %+v", seen)
	}
	// writing again reopens it
	asker.mustCall("POST", "/v1/support/"+id, map[string]string{"message": "still stuck"}, 204, nil)
	boss.mustCall("GET", "/v1/admin/support?status=open", nil, 200, &list)
	if len(list) != 1 {
		t.Fatalf("not reopened: %+v", list)
	}
}

func TestTheWebsiteFormOpensARequestWithoutMailingStrangers(t *testing.T) {
	e := newEnv(t)
	post := func(v url.Values) {
		res, err := http.PostForm(e.ts.URL+"/support", v)
		if err != nil || res.StatusCode != 200 {
			t.Fatalf("post: %v %v", res, err)
		}
		res.Body.Close()
	}
	post(url.Values{"email": {"locked@example.com"}, "subject": {"Cannot sign in"}, "message": {"No code arrives"}})
	post(url.Values{"email": {"bot@example.com"}, "subject": {"spam"}, "message": {"spam"}, "website": {"http://spam"}})
	var n int
	if err := e.db.QueryRow(context.Background(), `SELECT count(*) FROM support_tickets`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("tickets %d %v", n, err)
	}
	if err := e.db.QueryRow(context.Background(), `SELECT count(*) FROM email_outbox`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("the public form queued %d emails", n)
	}
}

func TestAWrittenEmailIsSentAsWritten(t *testing.T) {
	e := newEnv(t)
	e.srv.MailDomain = "within.example.com"
	boss, reader := e.register("boss"), e.register("reader")
	e.makeAdmin(boss)
	boss.mustCall("PUT", "/v1/admin/config", map[string]string{"mail_name_hello": "Within Family"}, 204, nil)
	custom := map[string]any{"subject": "Hello {name}", "heading": "News {{.Code}}", "body": "First part.\n\nSecond <b>part</b>.", "from": "hello", "unsubscribe": true}

	reader.mustCall("POST", "/v1/admin/mail/send", map[string]any{"custom": custom, "all": true}, 403, nil)
	var preview struct{ Subject, HTML string }
	boss.mustCall("POST", "/v1/admin/mail/preview", map[string]any{"custom": custom}, 200, &preview)
	if !strings.Contains(preview.HTML, "News {{.Code}}") || strings.Contains(preview.HTML, "<b>part</b>") {
		t.Fatal("the words must be taken literally and escaped")
	}
	boss.mustCall("POST", "/v1/admin/mail/send", map[string]any{"custom": custom, "emails": []string{"reader@example.com"}}, 200, nil)
	if !e.sentTo("reader@example.com", "Hello Reader") {
		t.Fatal("not delivered")
	}
	m := e.mail.Sent[0]
	for _, x := range e.mail.Sent {
		if x.Subject == "Hello Reader" {
			m = x
		}
	}
	if !strings.Contains(m.From, `"Within Family" <hello@within.example.com>`) || m.Unsubscribe == "" {
		t.Fatalf("from %q unsubscribe %q", m.From, m.Unsubscribe)
	}
	var sent struct{ Recipients int }
	boss.mustCall("POST", "/v1/admin/mail/send", map[string]any{"custom": custom, "emails": []string{"outsider@example.com", "reader@example.com"}}, 200, &sent)
	if sent.Recipients != 2 || !e.sentTo("outsider@example.com", "Hello outsider") {
		t.Fatalf("an address without an account was dropped: %+v", sent)
	}
	boss.mustCall("POST", "/v1/admin/mail/send", map[string]any{"update": map[string]any{"version": "0.6.0", "notes": "Chat: now encrypted", "url": "https://example.com/app"}, "all": true}, 200, nil)
	if !e.sentTo("reader@example.com", "Within 0.6.0 is ready") {
		t.Fatal("update note not delivered")
	}
	boss.mustCall("POST", "/v1/admin/mail/send", map[string]any{"custom": map[string]any{"subject": "x", "heading": "x", "body": "x", "button_text": "go", "button_url": "javascript:alert(1)"}, "all": true}, 400, nil)
}
