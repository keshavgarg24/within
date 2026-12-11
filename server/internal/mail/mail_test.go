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

func TestEveryPictureATemplateAsksForExists(t *testing.T) {
	for name, sp := range specs {
		for _, f := range append([]feature{{Icon: ""}}, sp.Features...) {
			if f.Icon == "" {
				continue
			}
			if _, err := Art("icon-" + f.Icon + ".png"); err != nil {
				t.Errorf("%s: missing icon %s", name, f.Icon)
			}
		}
		if _, err := Art("hero-" + sp.Hero + ".png"); err != nil {
			t.Errorf("%s: missing picture %q", name, sp.Hero)
		}
	}
	if _, err := Art("logo.png"); err != nil {
		t.Error("missing logo")
	}
}

func TestEachKindOfMailHasItsOwnAddress(t *testing.T) {
	for name, want := range map[string]string{"signin_code": "noreply", "signup_code": "noreply", "new_login": "noreply", "welcome": "hello", "miss_you": "hello", "broadcast": "info", "deletion_scheduled": "info"} {
		if got := Stream(name); got != want {
			t.Errorf("%s from %s, want %s", name, got, want)
		}
	}
}
