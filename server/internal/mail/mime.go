package mail

import (
	"bytes"
	"crypto/rand"
	"embed"
	"encoding/hex"
	"fmt"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	netmail "net/mail"
	"net/textproto"
	"strings"
	"time"
)

//go:embed art/*.png
var art embed.FS

// Art returns one of the banner pictures (served on the web and embedded in messages).
func Art(name string) ([]byte, error) { return art.ReadFile("art/" + name) }

func token() string {
	b := make([]byte, 12)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// header values must never carry a line break (header injection)
func clean(s string) string { return strings.NewReplacer("\r", " ", "\n", " ").Replace(s) }

// Build makes the full message: a plain-text and an HTML version. Pictures are linked from our own site rather than
// attached, so mail apps show a clean message without a list of attachments.
func Build(from string, m Message) ([]byte, string, error) {
	sender, err := netmail.ParseAddress(from)
	if err != nil {
		return nil, "", fmt.Errorf("mail: bad sender: %w", err)
	}
	to, err := netmail.ParseAddress(m.To)
	if err != nil {
		return nil, "", fmt.Errorf("mail: bad recipient: %w", err)
	}
	domain := sender.Address[strings.LastIndex(sender.Address, "@")+1:]
	id := fmt.Sprintf("<%s.%d@%s>", token(), time.Now().Unix(), domain)
	html := m.HTML

	var alt bytes.Buffer
	aw := multipart.NewWriter(&alt)
	for _, part := range []struct{ kind, body string }{{"text/plain", m.Text}, {"text/html", html}} {
		w, err := aw.CreatePart(textproto.MIMEHeader{"Content-Type": {part.kind + "; charset=UTF-8"}, "Content-Transfer-Encoding": {"quoted-printable"}})
		if err != nil {
			return nil, "", err
		}
		q := quotedprintable.NewWriter(w)
		q.Write([]byte(part.body))
		q.Close()
	}
	aw.Close()

	var out bytes.Buffer
	head := func(k, v string) { fmt.Fprintf(&out, "%s: %s\r\n", k, v) }
	head("From", sender.String())
	head("To", to.String())
	head("Subject", mime.QEncoding.Encode("UTF-8", clean(m.Subject)))
	head("Date", time.Now().Format(time.RFC1123Z))
	head("Message-ID", id)
	if m.ReplyTo != "" {
		if r, err := netmail.ParseAddress(m.ReplyTo); err == nil {
			head("Reply-To", r.String())
		}
	}
	head("MIME-Version", "1.0")
	if m.Unsubscribe != "" {
		head("List-Unsubscribe", "<"+clean(m.Unsubscribe)+">")
		head("List-Unsubscribe-Post", "List-Unsubscribe=One-Click")
	}
	head("Content-Type", "multipart/alternative; boundary="+aw.Boundary())
	out.WriteString("\r\n")
	out.Write(alt.Bytes())
	return out.Bytes(), id, nil
}
