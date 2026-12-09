package mail

import (
	"strings"
	"testing"
)

func TestEveryTemplateRendersWithoutData(t *testing.T) {
	for _, n := range Names() {
		r, err := Render(n, map[string]any{})
		if err != nil || r.Subject == "" || r.HTML == "" || r.Text == "" {
			t.Fatalf("%s: %+v %v", n, r, err)
		}
	}
}

func TestRenderEscapesAndShowsCode(t *testing.T) {
	r, err := Render("verify", map[string]any{"Code": "123456", "Email": "<b>a@b.c</b>"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(r.HTML, "123456") || strings.Contains(r.HTML, "<b>a@b.c</b>") || !strings.Contains(r.Text, "Code: 123456") {
		t.Fatalf("html/text wrong:\n%s\n%s", r.HTML, r.Text)
	}
}

func TestMarketingMailCarriesUnsubscribe(t *testing.T) {
	r, _ := Render("tips", map[string]any{"UnsubURL": "https://x.test/u?t=1", "AppURL": "https://x.test"})
	if !strings.Contains(r.HTML, "Unsubscribe") || !strings.Contains(r.Text, "https://x.test/u?t=1") {
		t.Fatal("missing unsubscribe")
	}
	r, _ = Render("verify", map[string]any{"UnsubURL": "https://x.test/u?t=1"})
	if strings.Contains(r.HTML, "Unsubscribe") {
		t.Fatal("transactional mail must not carry marketing footer")
	}
}
