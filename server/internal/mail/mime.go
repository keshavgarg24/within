package mail

import (
	"bytes"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	netmail "net/mail"
	"net/textproto"
	"regexp"
	"strings"
	"time"
)

//go:embed art/*.png
var art embed.FS

// Art returns one of the banner pictures (served on the web and embedded in messages).
func Art(name string) ([]byte, error) { return art.ReadFile("art/" + name) }

var bannerRe = regexp.MustCompile(`src="[^"]*/assets/mail/(header-[a-z]+)\.png"`)

func token() string {
	b := make([]byte, 12)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// header values must never carry a line break (header injection)
func clean(s string) string { return strings.NewReplacer("\r", " ", "\n", " ").Replace(s) }

// Build makes the full message. The banner travels inside the email and is referenced by content id, so it shows
// without the mail client having to fetch anything.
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
	banners := map[string][]byte{}
	html = bannerRe.ReplaceAllStringFunc(html, func(match string) string {
		name := bannerRe.FindStringSubmatch(match)[1]
		data, err := Art(name + ".png")
		if err != nil {
			return match
		}
		banners[name] = data
		return `src="cid:` + name + `@within"`
	})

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

	var rel bytes.Buffer
	rw := multipart.NewWriter(&rel)
	w, err := rw.CreatePart(textproto.MIMEHeader{"Content-Type": {"multipart/alternative; boundary=" + aw.Boundary()}})
	if err != nil {
		return nil, "", err
	}
	w.Write(alt.Bytes())
	for name, data := range banners {
		w, err := rw.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {"image/png; name=" + name + ".png"},
			"Content-Transfer-Encoding": {"base64"},
			"Content-ID":                {"<" + name + "@within>"},
			"Content-Disposition":       {"inline; filename=" + name + ".png"},
		})
		if err != nil {
			return nil, "", err
		}
		enc := base64.StdEncoding.EncodeToString(data)
		for len(enc) > 76 {
			fmt.Fprintf(w, "%s\r\n", enc[:76])
			enc = enc[76:]
		}
		fmt.Fprintf(w, "%s\r\n", enc)
	}
	rw.Close()

	var out bytes.Buffer
	head := func(k, v string) { fmt.Fprintf(&out, "%s: %s\r\n", k, v) }
	head("From", sender.String())
	head("To", to.String())
	head("Subject", mime.QEncoding.Encode("UTF-8", clean(m.Subject)))
	head("Date", time.Now().Format(time.RFC1123Z))
	head("Message-ID", id)
	head("MIME-Version", "1.0")
	if m.Unsubscribe != "" {
		head("List-Unsubscribe", "<"+clean(m.Unsubscribe)+">")
		head("List-Unsubscribe-Post", "List-Unsubscribe=One-Click")
	}
	head("Content-Type", "multipart/related; boundary="+rw.Boundary())
	out.WriteString("\r\n")
	out.Write(rel.Bytes())
	return out.Bytes(), id, nil
}
