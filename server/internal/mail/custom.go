package mail

import (
	"slices"
	"strings"
)

// An email written in the admin console. Its words are taken literally: nothing in them is run as a template.
// "{name}" is replaced with the recipient's name.

type Custom struct {
	Subject     string   `json:"subject"`
	Preheader   string   `json:"preheader,omitempty"`
	Hero        string   `json:"hero,omitempty"`
	Label       string   `json:"label,omitempty"`
	Heading     string   `json:"heading"`
	Body        string   `json:"body"`            // paragraphs separated by an empty line
	Items       []string `json:"items,omitempty"` // "Title: explanation" rows
	ButtonText  string   `json:"button_text,omitempty"`
	ButtonURL   string   `json:"button_url,omitempty"`
	Sign        string   `json:"sign,omitempty"`
	From        string   `json:"from,omitempty"` // hello | info | noreply
	Unsubscribe bool     `json:"unsubscribe,omitempty"`
}

// Heroes lists the pictures a custom email can use.
var Heroes = []string{"news", "welcome", "festival", "missyou", "invite", "security", "places", "digest", "code", "goodbye"}

// Valid reports whether there is enough to send and nothing out of bounds.
func (c Custom) Valid() bool {
	if strings.TrimSpace(c.Subject) == "" || strings.TrimSpace(c.Heading) == "" || strings.TrimSpace(c.Body) == "" {
		return false
	}
	if len(c.Subject) > 150 || len(c.Heading) > 150 || len(c.Body) > 6000 || len(c.Items) > 10 || len(c.Preheader) > 200 {
		return false
	}
	if c.Hero != "" && !slices.Contains(Heroes, c.Hero) {
		return false
	}
	if c.From != "" && c.From != "hello" && c.From != "info" && c.From != "noreply" {
		return false
	}
	return c.ButtonURL == "" || strings.HasPrefix(c.ButtonURL, "https://")
}

func (c Custom) spec(name string) spec {
	lit := func(s string) string { return strings.ReplaceAll(strings.TrimSpace(s), "{name}", name) }
	sp := spec{Subject: lit(c.Subject), Preheader: lit(c.Preheader), Hero: c.Hero, Label: lit(c.Label), Heading: lit(c.Heading), Sign: lit(c.Sign), Marketing: c.Unsubscribe}
	if sp.Preheader == "" {
		sp.Preheader = sp.Heading
	}
	for _, p := range strings.Split(strings.ReplaceAll(c.Body, "\r\n", "\n"), "\n\n") {
		if p = lit(p); p != "" {
			sp.Body = append(sp.Body, p)
		}
	}
	icons := []string{"pin", "bell", "lock", "phone", "link", "people", "car", "sos"}
	for _, line := range c.Items {
		title, text, _ := strings.Cut(lit(line), ":")
		if title != "" {
			sp.Features = append(sp.Features, feature{icons[len(sp.Features)%len(icons)], strings.TrimSpace(title), strings.TrimSpace(text)})
		}
	}
	if c.ButtonURL != "" && c.ButtonText != "" {
		sp.Button = &button{lit(c.ButtonText), c.ButtonURL}
	}
	return sp
}
