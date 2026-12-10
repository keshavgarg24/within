package mail

import (
	"bytes"
	"fmt"
	"html"
	"strings"
	"text/template"
)

type button struct{ Label, URL string }

// spec describes one email; every string may use text/template fields from the data map.
type spec struct {
	Subject   string
	Preheader string
	Heading   string
	Body      []string
	Code      bool // show data["Code"] as a large block
	Button    *button
	Note      string
	Marketing bool // footer carries an unsubscribe link
}

// kindOf picks the header banner and the small label above the heading.
func kindOf(name string) (art, label string) {
	switch name {
	case "circle_invite":
		return "invite", "Invitation"
	case "weekly_digest", "reengage", "tips", "broadcast":
		return "digest", "From Within"
	case "new_login", "account_suspended", "password_changed", "email_changed", "google_linked", "deletion_scheduled", "deletion_reminder", "deletion_cancelled", "deletion_complete":
		return "safety", "Account security"
	case "limit_request_admin", "limit_decided":
		return "account", "Your plan"
	}
	return "account", "Your account"
}

const (
	brand = "#a63d60"
	ink   = "#1d1b22"
	dim   = "#6c6a74"
)

var specs = map[string]spec{
	"welcome": {
		Subject: "Welcome to Within, {{.Name}}", Preheader: "Three quick steps to get your space set up.",
		Heading: "Welcome to Within, {{.Name}}",
		Body: []string{
			"Within keeps the people you love one glance away: live location, arrival alerts, driving safety and a private chat, all in one place.",
			"To get started: create a space, invite your people with the code, and set location to \"Always\" so alerts work even when the app is closed.",
		},
		Button: &button{"Open Within", "{{.AppURL}}"},
		Note:   "Please also confirm your email address in the app so you can always recover your account.",
	},
	"verify": {
		Subject: "Your Within verification code", Preheader: "Use this code to confirm your email address.",
		Heading: "Confirm your email", Code: true,
		Body: []string{"Enter this code in the app to confirm {{.Email}}. It works for 15 minutes."},
		Note: "If you did not create a Within account, you can ignore this email.",
	},
	"reset": {
		Subject: "Reset your Within password", Preheader: "Use this code to choose a new password.",
		Heading: "Reset your password", Code: true,
		Body: []string{"Enter this code in the app to choose a new password. It works for 15 minutes and can be used once."},
		Note: "If you did not ask for this, nothing has changed and you can ignore this email. Someone may have typed your address by mistake.",
	},
	"email_change": {
		Subject: "Confirm your new Within email", Preheader: "Use this code to confirm the change.",
		Heading: "Confirm your new email", Code: true,
		Body: []string{"Enter this code in the app to start using {{.Email}} for your Within account."},
		Note: "If you did not ask for this, someone else may be using your account. Please change your password.",
	},
	"email_changed": {
		Subject: "Your Within email was changed", Preheader: "A security notice for your account.",
		Heading: "Your email address changed",
		Body:    []string{"The email on your Within account was changed to {{.NewEmail}}.", "If this was not you, reset your password right away and contact us."},
	},
	"google_linked": {
		Subject: "A Google account was linked to Within", Preheader: "A security notice for your account.",
		Heading: "Google account linked",
		Body:    []string{"The Google account {{.GoogleEmail}} was linked to your Within account, so it can now be used to sign in.", "If this was not you, unlink it in Settings, change your password and sign out other devices."},
	},
	"password_changed": {
		Subject: "Your Within password was changed", Preheader: "A security notice for your account.",
		Heading: "Your password changed",
		Body:    []string{"The password for your Within account was just changed, and you were signed out of your other devices.", "If this was not you, reset your password right away."},
	},
	"new_login": {
		Subject: "New sign-in to Within", Preheader: "We noticed a sign-in from a new device.",
		Heading: "New sign-in",
		Body:    []string{"Your account was signed in on {{.Device}} on {{.When}}.", "If this was you, there is nothing to do. If not, change your password and sign out other devices in Settings."},
	},
	"account_suspended": {
		Subject: "Your Within account was suspended", Preheader: "Your account is paused.",
		Heading: "Your account was suspended",
		Body:    []string{"Your Within account has been suspended.{{if .Reason}} Reason: {{.Reason}}{{end}}", "If you think this is a mistake, reply to this email."},
	},
	"deletion_scheduled": {
		Subject: "Your Within account will be deleted on {{.DueDate}}", Preheader: "You have 7 days to change your mind.",
		Heading: "Your account is scheduled for deletion",
		Body: []string{
			"We received a request to delete your Within account. All your data will be permanently removed on {{.DueDate}}.",
			"Until then your location is not shared and you are hidden from your spaces. To keep your account, sign in before that date and choose \"Restore my account\".",
		},
		Button: &button{"Restore my account", "{{.AppURL}}"},
		Note:   "If you did not ask for this, sign in now and restore your account, then change your password.",
	},
	"deletion_reminder": {
		Subject: "Your Within account is deleted in {{.DaysLeft}} days", Preheader: "Last chance to restore your account.",
		Heading: "{{.DaysLeft}} days left",
		Body:    []string{"Your Within account and all its data will be permanently deleted on {{.DueDate}}.", "To keep it, sign in and choose \"Restore my account\"."},
		Button:  &button{"Restore my account", "{{.AppURL}}"},
	},
	"deletion_cancelled": {
		Subject: "Your Within account was restored", Preheader: "Welcome back.",
		Heading: "Your account is back",
		Body:    []string{"Your deletion request was cancelled and your account is active again.", "Location sharing stays off until you turn it back on in each space."},
	},
	"deletion_complete": {
		Subject: "Your Within account was deleted", Preheader: "Your data has been removed.",
		Heading: "Your account was deleted",
		Body:    []string{"As requested, your Within account and its data were permanently deleted.", "Thank you for using Within. You are always welcome to come back."},
	},
	"limit_request_admin": {
		Subject: "Limit request: {{.UserName}} wants {{.Requested}} {{.Kind}}", Preheader: "Review it in the admin console.",
		Heading: "New limit request",
		Body:    []string{"{{.UserName}} ({{.Email}}) asked for {{.Requested}} {{.Kind}} (now {{.Current}}).", "Reason: {{.Reason}}"},
		Button:  &button{"Open admin console", "{{.AdminURL}}"},
	},
	"limit_decided": {
		Subject: "Your Within limit request was {{.Decision}}", Preheader: "{{.Summary}}",
		Heading: "Request {{.Decision}}",
		Body:    []string{"{{.Summary}}", "{{if .Note}}Note from the team: {{.Note}}{{end}}"},
	},
	"circle_invite": {
		Subject: "{{.From}} invited you to {{.Circle}} on Within", Preheader: "Join with this code.",
		Heading: "{{.From}} invited you", Code: true,
		Body:   []string{"Join the space \"{{.Circle}}\" on Within. Open the app, choose Create or join a space, and enter this code."},
		Button: &button{"Get Within", "{{.AppURL}}"},
		Note:   "You received this because {{.From}} entered your email address.",
	},
	"weekly_digest": {
		Subject: "Your week with {{.Circle}}", Preheader: "{{.Summary}}", Heading: "Your week with {{.Circle}}",
		Body:      []string{"{{.Summary}}", "{{.Details}}"},
		Button:    &button{"See the full report", "{{.AppURL}}"},
		Marketing: true,
	},
	"reengage": {
		Subject: "{{.Name}}, your space is waiting", Preheader: "A quick look at what you have missed.",
		Heading: "Your people are still there",
		Body:    []string{"It has been a while since you opened Within. Your people are still there, and keeping location on means they always know you are safe.", "{{.Details}}"},
		Button:  &button{"Open Within", "{{.AppURL}}"}, Marketing: true,
	},
	"no_space": {
		Subject: "Set up your first space on Within", Preheader: "It takes about a minute.",
		Heading: "Bring your people in",
		Body: []string{
			"Within works best with the people you care about. Create a space for your family or friends, share the invite code or QR, and everyone can see each other arrive safely.",
			"You decide who sees you, and you can pause sharing at any time.",
		},
		Button: &button{"Open Within", "{{.AppURL}}"}, Marketing: true,
	},
	"tips": {
		Subject: "Get more from Within", Preheader: "Places, driving reports and shared journeys.",
		Heading: "Three things worth trying",
		Body: []string{
			"Save your places (Home, School, Work) to get arrival and departure alerts.",
			"Check the Driving tab each week for a private safety report, and share a journey so your space can follow you home.",
			"Add the Within widget and ask Siri, \"Where is Mum in Within?\"",
		},
		Button: &button{"Open Within", "{{.AppURL}}"}, Marketing: true,
	},
	"verify_reminder": {
		Subject: "Confirm your email for Within", Preheader: "It only takes a moment.",
		Heading: "Please confirm your email",
		Body:    []string{"Confirming your email lets you reset your password, receive important safety notices and recover your account."},
		Button:  &button{"Open Within", "{{.AppURL}}"},
	},
	"broadcast": {
		Subject: "{{.Title}}", Preheader: "{{.Title}}", Heading: "{{.Title}}",
		Body: []string{"{{.Body}}"}, Marketing: true,
	},
}

// Names lists the available templates.
func Names() []string {
	out := make([]string, 0, len(specs))
	for k := range specs {
		out = append(out, k)
	}
	return out
}

// Rendered is a template filled with data.
type Rendered struct{ Subject, HTML, Text string }

func fill(src string, data map[string]any) (string, error) {
	t, err := template.New("").Option("missingkey=zero").Parse(src)
	if err != nil {
		return "", err
	}
	var b bytes.Buffer
	if err := t.Execute(&b, data); err != nil {
		return "", err
	}
	return strings.TrimSpace(b.String()), nil
}

// Render fills a template. Missing fields render as empty text.
func Render(name string, data map[string]any) (Rendered, error) {
	sp, ok := specs[name]
	if !ok {
		return Rendered{}, fmt.Errorf("mail: unknown template %q", name)
	}
	var (
		r   Rendered
		err error
	)
	if r.Subject, err = fill(sp.Subject, data); err != nil {
		return r, err
	}
	pre, _ := fill(sp.Preheader, data)
	head, err := fill(sp.Heading, data)
	if err != nil {
		return r, err
	}
	var paras []string
	for _, p := range sp.Body {
		s, err := fill(p, data)
		if err != nil {
			return r, err
		}
		if s != "" {
			paras = append(paras, s)
		}
	}
	note, _ := fill(sp.Note, data)
	var btn *button
	if sp.Button != nil {
		l, _ := fill(sp.Button.Label, data)
		u, _ := fill(sp.Button.URL, data)
		if u != "" {
			btn = &button{l, u}
		}
	}
	code := ""
	if sp.Code {
		code, _ = data["Code"].(string)
	}
	unsub, _ := data["UnsubURL"].(string)

	art, label := kindOf(name)
	appURL, _ := data["AppURL"].(string)
	var h strings.Builder
	e := html.EscapeString
	fmt.Fprintf(&h, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>%s</title></head>`, e(r.Subject))
	fmt.Fprintf(&h, `<body style="margin:0;padding:0;background:#efecee;">`)
	fmt.Fprintf(&h, `<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">%s</span>`, e(pre))
	fmt.Fprintf(&h, `<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#efecee;padding:28px 12px"><tr><td align="center">`)
	fmt.Fprintf(&h, `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%%;background:#ffffff;border-radius:18px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">`)
	if appURL != "" {
		fmt.Fprintf(&h, `<tr><td style="background:%s;line-height:0;font-size:0;"><img src="%s/assets/mail/header-%s.png" width="600" alt="within" style="display:block;width:100%%;max-width:600px;height:auto;border:0;"></td></tr>`, brand, e(appURL), art)
	} else {
		fmt.Fprintf(&h, `<tr><td style="background:%s;padding:30px 36px;font-size:28px;font-weight:700;letter-spacing:-0.5px;color:#ffffff;">within</td></tr>`, brand)
	}
	fmt.Fprintf(&h, `<tr><td style="padding:36px 40px 12px;"><div style="font-size:12px;letter-spacing:1.6px;text-transform:uppercase;color:%s;font-weight:600;margin:0 0 12px;">%s</div>`, brand, e(label))
	fmt.Fprintf(&h, `<h1 style="margin:0 0 18px;font-size:28px;line-height:1.2;letter-spacing:-0.4px;color:%s;font-weight:700;">%s</h1>`, ink, e(head))
	for _, p := range paras {
		fmt.Fprintf(&h, `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#3a3841;">%s</p>`, e(p))
	}
	if code != "" {
		fmt.Fprintf(&h, `<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="margin:22px 0;"><tr><td align="center" style="padding:20px;background:#faf3f6;border:1px solid #efd9e1;border-radius:14px;font-size:36px;font-weight:700;letter-spacing:12px;color:%s;font-family:Menlo,Consolas,'Courier New',monospace;">%s</td></tr></table>`, ink, e(code))
	}
	if btn != nil {
		fmt.Fprintf(&h, `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px;"><tr><td style="background:%s;border-radius:999px;"><a href="%s" style="display:inline-block;color:#ffffff;text-decoration:none;font-weight:600;padding:15px 30px;font-size:16px;">%s</a></td></tr></table>`, brand, e(btn.URL), e(btn.Label))
	}
	if note != "" {
		fmt.Fprintf(&h, `<div style="margin:22px 0 8px;padding:12px 16px;border-left:3px solid #e6c7d2;background:#fbf8f9;font-size:13px;line-height:1.55;color:%s;">%s</div>`, dim, e(note))
	}
	fmt.Fprintf(&h, `</td></tr><tr><td style="padding:24px 40px 30px;"><div style="border-top:1px solid #eeebee;padding-top:20px;font-size:12px;line-height:1.6;color:%s;"><b style="color:%s;letter-spacing:-0.2px;font-size:14px;">within</b><br>Private location sharing for the people who matter.<br>You are receiving this because you have a Within account.`, dim, ink)
	if sp.Marketing && unsub != "" {
		fmt.Fprintf(&h, ` <a href="%s" style="color:%s;">Unsubscribe</a> from these emails.`, e(unsub), dim)
	} else if sp.Marketing {
		fmt.Fprintf(&h, ` You can change these emails in Settings, Notifications.`)
	}
	fmt.Fprintf(&h, `</div></td></tr></table></td></tr></table></body></html>`)
	r.HTML = h.String()

	var t strings.Builder
	t.WriteString(head + "\n\n")
	for _, p := range paras {
		t.WriteString(p + "\n\n")
	}
	if code != "" {
		t.WriteString("Code: " + code + "\n\n")
	}
	if btn != nil {
		t.WriteString(btn.Label + ": " + btn.URL + "\n\n")
	}
	if note != "" {
		t.WriteString(note + "\n\n")
	}
	if sp.Marketing && unsub != "" {
		t.WriteString("Unsubscribe: " + unsub + "\n")
	}
	r.Text = strings.TrimSpace(t.String())
	return r, nil
}
