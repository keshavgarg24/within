package mail

import (
	"io"
	"mime"
	"mime/multipart"
	netmail "net/mail"
	"strings"
	"testing"
)

func TestBuildEmbedsTheBannerAndCannotInjectHeaders(t *testing.T) {
	r, err := Render("welcome", map[string]any{"Name": "Asha", "AppURL": "https://example.test"})
	if err != nil {
		t.Fatal(err)
	}
	raw, id, err := Build("Within <noreply@example.test>", Message{To: "a@example.test", Subject: "Hi\r\nBcc: evil@example.test", HTML: r.HTML, Text: r.Text, Unsubscribe: "https://example.test/u"})
	if err != nil {
		t.Fatal(err)
	}
	m, err := netmail.ReadMessage(strings.NewReader(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	if m.Header.Get("Bcc") != "" || m.Header.Get("Message-Id") != id || m.Header.Get("List-Unsubscribe") == "" {
		t.Fatalf("headers: %v", m.Header)
	}
	_, params, err := mime.ParseMediaType(m.Header.Get("Content-Type"))
	if err != nil {
		t.Fatal(err)
	}
	mr := multipart.NewReader(m.Body, params["boundary"])
	var images int
	for {
		p, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(p.Header.Get("Content-Type"), "image/png") {
			images++
		}
	}
	if images != 1 {
		t.Fatalf("banner parts: %d", images)
	}
	if strings.Contains(string(raw), "example.test/assets/mail/") {
		t.Fatal("the html still points at the web instead of the attached picture")
	}
}
