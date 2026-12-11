package mail

import (
	"io"
	"mime"
	"mime/multipart"
	netmail "net/mail"
	"strings"
	"testing"
)

func TestBuildAttachesNothingAndCannotInjectHeaders(t *testing.T) {
	r, err := Render("welcome", map[string]any{"Name": "Asha", "AppURL": "https://example.test"})
	if err != nil {
		t.Fatal(err)
	}
	raw, id, err := Build("Within <noreply@example.test>", Message{To: "a@example.test", ReplyTo: "hello@example.test", Subject: "Hi\r\nBcc: evil@example.test", HTML: r.HTML, Text: r.Text, Unsubscribe: "https://example.test/u"})
	if err != nil {
		t.Fatal(err)
	}
	m, err := netmail.ReadMessage(strings.NewReader(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	if m.Header.Get("Bcc") != "" || m.Header.Get("Message-Id") != id || m.Header.Get("List-Unsubscribe") == "" || !strings.Contains(m.Header.Get("Reply-To"), "hello@example.test") {
		t.Fatalf("headers: %v", m.Header)
	}
	kind, params, err := mime.ParseMediaType(m.Header.Get("Content-Type"))
	if err != nil || kind != "multipart/alternative" {
		t.Fatalf("content type %q: %v", kind, err)
	}
	mr := multipart.NewReader(m.Body, params["boundary"])
	var parts []string
	for {
		p, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		parts = append(parts, p.Header.Get("Content-Type"))
	}
	if len(parts) != 2 || !strings.HasPrefix(parts[0], "text/plain") || !strings.HasPrefix(parts[1], "text/html") {
		t.Fatalf("parts: %v", parts)
	}
	if !strings.Contains(r.HTML, "https://example.test/assets/mail/logo.png") {
		t.Fatal("the logo must be in the message itself")
	}
}
