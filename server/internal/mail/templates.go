package mail

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"strings"
	"text/template"
)

type button struct{ Label, URL string }

type feature struct{ Icon, Title, Text string }

// spec describes one email; every string may use text/template fields from the data map.
type spec struct {
	Subject   string
	Preheader string
	Hero      string // art/hero-<name>.png
	Label     string // the small line above the heading
	Heading   string
	Body      []string
	Code      bool // show data["Code"] as a large block
	Features  []feature
	Button    *button
	After     []string // paragraphs below the button
	Note      string
	Sign      string // who it is from, for the personal ones
	Marketing bool   // footer carries an unsubscribe link
}

const (
	brand = "#a63d60"
	ink   = "#23131b"
	body  = "#4a3d44"
	dim   = "#7d6f76"
	font  = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
)

// Stream says which address a template is sent from: noreply (codes and account security), hello (welcome and
// everything friendly) or info (announcements and notices about the service or the account's standing).
func Stream(name string) string {
	switch name {
	case "welcome", "circle_invite", "app_invite", "weekly_digest", "reengage", "miss_you", "no_space", "tips", "add_places", "festival":
		return "hello"
	case "broadcast", "support_reply", "support_resolved", "support_received", "limit_decided", "limit_request_admin", "account_suspended", "deletion_scheduled", "deletion_reminder", "deletion_cancelled", "deletion_complete":
		return "info"
	}
	return "noreply"
}

// Nudge reports whether a template is a reminder we send on our own initiative, which is limited to one every few days.
func Nudge(name string) bool {
	switch name {
	case "reengage", "miss_you", "no_space", "tips", "add_places", "festival":
		return true
	}
	return false
}

var specs = map[string]spec{
	"signup_code": {
		Subject: "{{.Code}} is your Within code", Preheader: "Type it in the app to finish creating your account.",
		Hero: "code", Label: "One step left", Heading: "Confirm it's you", Code: true,
		Body: []string{"Hi {{.Name}}, type this code in Within to finish creating your account. It works for 30 minutes."},
		Note: "Didn't try to sign up? Ignore this email and no account will be created.",
	},
	"signin_code": {
		Subject: "{{.Code}} is your Within sign-in code", Preheader: "Type it in the app to sign in.",
		Hero: "code", Label: "Sign-in request", Heading: "Here's your sign-in code", Code: true,
		Body: []string{"Type this code in Within to sign in. It works once, for 15 minutes."},
		Note: "Didn't ask for this? Ignore it. Nobody can sign in without the code, so don't share it with anyone. We will never ask you for it.",
	},
	"admin_code": {
		Subject: "{{.Code}} is your Within admin code", Preheader: "Type it in the admin console to finish signing in.",
		Hero: "security", Label: "Admin sign-in", Heading: "Your admin console code", Code: true,
		Body: []string{"Type this code in the admin console to finish signing in. It works once, for 10 minutes."},
		Note: "Didn't ask for this? Someone knows your password. Change it now, and do not share this code with anyone.",
	},
	"admin_key_added": {
		Subject: "A security key was added to your Within admin sign-in", Preheader: "If this was not you, act now.",
		Hero: "security", Label: "Admin sign-in", Heading: "A key was added",
		Body: []string{"A security key or device passkey named \"{{.Name}}\" was just added to your admin sign-in."},
		Note: "Was this not you? Someone has your password and your email. Change both now and remove the key in the console under Sign-in security.",
	},
	"no_account": {
		Subject: "There's no Within account for this address yet", Preheader: "Create one in the app. It takes a minute.",
		Hero: "invite", Label: "Sign-in request", Heading: "Let's make your account",
		Body: []string{"Someone asked to sign in to Within with {{.Email}}, but there is no account for it yet. Open the app, choose Create account, and we'll send you a code to confirm the address."},
		Note: "Wasn't you? You can ignore this email.",
	},
	"verify": {
		Subject: "{{.Code}} is your Within code", Preheader: "Use this code to confirm your email address.",
		Hero: "code", Label: "Your account", Heading: "Confirm your email", Code: true,
		Body: []string{"Type this code in the app to confirm {{.Email}}. It works for 15 minutes."},
		Note: "If you did not create a Within account, you can ignore this email.",
	},
	"reset": {
		Subject: "{{.Code}} resets your Within password", Preheader: "Use this code to choose a new password.",
		Hero: "code", Label: "Password reset", Heading: "Choose a new password", Code: true,
		Body: []string{"Type this code in the app to choose a new password. It works once, for 15 minutes."},
		Note: "If you did not ask for this, nothing has changed and you can ignore this email.",
	},
	"email_change": {
		Subject: "{{.Code}} confirms your new Within email", Preheader: "Use this code to confirm the change.",
		Hero: "code", Label: "Your account", Heading: "Confirm your new email", Code: true,
		Body: []string{"Type this code in the app to start using {{.Email}} for your Within account."},
		Note: "If you did not ask for this, someone else may be using your account. Please change your password.",
	},
	"welcome": {
		Subject: "Welcome to Within, {{.Name}}", Preheader: "Your account is ready. Here is everything you can do.",
		Hero: "welcome", Label: "You're in", Heading: "Welcome to Within, {{.Name}}",
		Body: []string{"Within keeps your people one glance away, privately. Create a space, send the invite code to the people you love, and you'll know they got home."},
		Features: []feature{
			{"pin", "See each other live", "A shared map for your family or friends. Pause it, or share only your area, whenever you like."},
			{"bell", "Arrival alerts", "Save Home, School or Work and get told when someone arrives or leaves."},
			{"lock", "Private chat", "Messages, photos and voice notes, end-to-end encrypted between current phones."},
			{"phone", "Voice calls", "Call one person or a whole group over the internet."},
			{"sos", "SOS and crash alerts", "Hold the SOS button and your space gets your location at once."},
			{"car", "Driving reports", "A weekly look at speed, braking and phone use."},
			{"link", "Live links", "Share your journey with someone who doesn't have the app. The link switches itself off."},
			{"people", "Locks and hidden chats", "Lock the app or single chats, hide them, or keep a second space."},
		},
		Button: &button{"Open Within", "{{.AppURL}}"},
		After:  []string{"First thing to do: set location to \"Always\" and \"Precise\", so arrivals and SOS work when the app is closed."},
		Sign:   "Glad you're here,\nThe Within team",
	},
	"new_login": {
		Subject: "New sign-in to your Within account", Preheader: "We noticed a sign-in from a new device.",
		Hero: "security", Label: "Security notice", Heading: "A new device signed in",
		Body: []string{"Your account was signed in on {{.Device}} on {{.When}}.", "If this was you, there is nothing to do. If not, change your password and sign out other devices in Settings."},
	},
	"password_changed": {
		Subject: "Your Within password was changed", Preheader: "A security notice for your account.",
		Hero: "security", Label: "Security notice", Heading: "Your password changed",
		Body: []string{"The password for your Within account was just changed, and you were signed out of your other devices.", "If this was not you, reset your password right away."},
	},
	"email_changed": {
		Subject: "Your Within email was changed", Preheader: "A security notice for your account.",
		Hero: "security", Label: "Security notice", Heading: "Your email address changed",
		Body: []string{"The email on your Within account was changed to {{.NewEmail}}.", "If this was not you, reset your password right away and contact us."},
	},
	"google_linked": {
		Subject: "A Google account was linked to Within", Preheader: "A security notice for your account.",
		Hero: "security", Label: "Security notice", Heading: "Google account linked",
		Body: []string{"The Google account {{.GoogleEmail}} was linked to your Within account, so it can now be used to sign in.", "If this was not you, unlink it in Settings, change your password and sign out other devices."},
	},
	"account_suspended": {
		Subject: "Your Within account was suspended", Preheader: "Your account is paused.",
		Hero: "security", Label: "Your account", Heading: "Your account was suspended",
		Body: []string{"Your Within account has been suspended.{{if .Reason}} Reason: {{.Reason}}{{end}}", "If you think this is a mistake, tell us at {{.AppURL}}/support."},
	},
	"deletion_scheduled": {
		Subject: "Your Within account will be deleted on {{.DueDate}}", Preheader: "You have 7 days to change your mind.",
		Hero: "goodbye", Label: "Your account", Heading: "Deletion is scheduled",
		Body: []string{
			"We received a request to delete your Within account. All your data will be permanently removed on {{.DueDate}}.",
			"Until then your location is not shared and you are hidden from your spaces. To keep your account, sign in before that date and choose \"Restore my account\".",
		},
		Button: &button{"Restore my account", "{{.AppURL}}"},
		Note:   "If you did not ask for this, sign in now and restore your account, then change your password.",
	},
	"deletion_reminder": {
		Subject: "Your Within account is deleted in {{.DaysLeft}} days", Preheader: "Last chance to restore your account.",
		Hero: "goodbye", Label: "Your account", Heading: "{{.DaysLeft}} days left",
		Body:   []string{"Your Within account and all its data will be permanently deleted on {{.DueDate}}.", "To keep it, sign in and choose \"Restore my account\"."},
		Button: &button{"Restore my account", "{{.AppURL}}"},
	},
	"deletion_cancelled": {
		Subject: "Your Within account is back", Preheader: "Welcome back.",
		Hero: "welcome", Label: "Your account", Heading: "Good to have you back",
		Body: []string{"Your deletion request was cancelled and your account is active again.", "Location sharing stays off until you turn it back on in each space."},
	},
	"deletion_complete": {
		Subject: "Your Within account was deleted", Preheader: "Your data has been removed.",
		Hero: "goodbye", Label: "Your account", Heading: "Your account was deleted",
		Body: []string{"As requested, your Within account and its data were permanently deleted.", "Thank you for being here. You are always welcome to come back."},
	},
	"limit_request_admin": {
		Subject: "Limit request: {{.UserName}} wants {{.Requested}} {{.Kind}}", Preheader: "Review it in the admin console.",
		Hero: "news", Label: "Admin", Heading: "New limit request",
		Body:   []string{"{{.UserName}} ({{.Email}}) asked for {{.Requested}} {{.Kind}} (now {{.Current}}).", "Reason: {{.Reason}}"},
		Button: &button{"Open admin console", "{{.AdminURL}}"},
	},
	"limit_decided": {
		Subject: "Your Within request was {{.Decision}}", Preheader: "{{.Summary}}",
		Hero: "news", Label: "Your plan", Heading: "Request {{.Decision}}",
		Body: []string{"{{.Summary}}", "{{if .Note}}Note from the team: {{.Note}}{{end}}"},
	},
	"circle_invite": {
		Subject: "{{.From}} invited you to {{.Circle}} on Within", Preheader: "Join with this code.",
		Hero: "invite", Label: "Invitation", Heading: "{{.From}} wants you close", Code: true,
		Body:   []string{"Join the space \"{{.Circle}}\" on Within. Get the app, choose Create or join a space, and type this code."},
		Button: &button{"Get Within", "{{.AppURL}}"},
		Note:   "You received this because {{.From}} entered your email address. Joining is your choice, and you control what you share.",
	},
	"app_invite": {
		Subject: "{{.From}} invited you to Within", Preheader: "A private place for the people you love.",
		Hero: "invite", Label: "Invitation", Heading: "{{.From}} wants you on Within",
		Body:   []string{"Within lets family and close friends see where each other are, chat and stay in touch, only with each person's say-so.", "Get the app, create your account, and {{.From}} can add you to their space."},
		Button: &button{"Get Within", "{{.AppURL}}"},
		Note:   "You received this because {{.From}} entered your email address. If you do not want it, ignore this message and nothing happens.",
	},
	"weekly_digest": {
		Subject: "Your week with {{.Circle}}", Preheader: "{{.Summary}}",
		Hero: "digest", Label: "Weekly summary", Heading: "Your week with {{.Circle}}",
		Body:      []string{"{{.Summary}}", "{{.Details}}"},
		Button:    &button{"See the full report", "{{.AppURL}}"},
		Marketing: true,
	},
	"miss_you": {
		Subject: "{{.Name}}, your people are one tap away", Preheader: "It's been a week. Say hello.",
		Hero: "missyou", Label: "It's been a little while", Heading: "We saved your spot",
		Body: []string{
			"You haven't opened Within for a week, which is completely fine. If you've been busy, a quick check-in tells your people you're all right without a long conversation.",
			"{{.Details}}",
		},
		Button: &button{"Send a check-in", "{{.AppURL}}"}, Sign: "Warmly,\nThe Within team", Marketing: true,
	},
	"reengage": {
		Subject: "Still thinking of you, {{.Name}}", Preheader: "What has changed since you left.",
		Hero: "missyou", Label: "Long time no see", Heading: "Come see what's new",
		Body: []string{"It has been a while. Within has grown since you last looked, and your account is just as you left it."},
		Features: []feature{
			{"lock", "Encrypted chat", "Messages and photos that only the phones in the chat can open."},
			{"phone", "Voice calls", "Talk to your group without leaving the app."},
			{"pin", "Live location in chat", "Share the way home for 15 minutes or 8 hours."},
		},
		Button: &button{"Open Within", "{{.AppURL}}"}, Marketing: true,
	},
	"no_space": {
		Subject: "Your map is waiting for its people", Preheader: "Setting up a space takes about a minute.",
		Hero: "invite", Label: "Getting started", Heading: "Bring your people in",
		Body: []string{
			"Within works best with the people you care about. Create a space for your family or friends, share the invite code or QR, and everyone can see each other arrive safely.",
			"You decide who sees you, and you can pause sharing at any time.",
		},
		Button: &button{"Create a space", "{{.AppURL}}"}, Marketing: true,
	},
	"tips": {
		Subject: "Three things worth trying on Within", Preheader: "Saved places, driving reports and live links.",
		Hero: "places", Label: "A few tips", Heading: "Get more from Within",
		Body: []string{"Now that you're set up, these three make the biggest difference:"},
		Features: []feature{
			{"bell", "Save your places", "Add Home, School and Work to get arrival and departure alerts."},
			{"car", "Check driving on Sunday", "A private safety report of the week, for you and your space."},
			{"link", "Share a journey", "Send a live link so someone can follow you home, even without the app."},
		},
		Button: &button{"Open Within", "{{.AppURL}}"}, Marketing: true,
	},
	"add_places": {
		Subject: "Get told when they arrive", Preheader: "Add your first saved place.",
		Hero: "places", Label: "A small tip", Heading: "No more \"are you there yet?\"",
		Body:   []string{"Save the places that matter and Within tells your space when someone gets there or leaves. It takes a few seconds per place."},
		Button: &button{"Add a place", "{{.AppURL}}"}, Marketing: true,
	},
	"festival": {
		Subject: "{{if .Title}}{{.Title}}{{else}}A little celebration{{end}}", Preheader: "{{.Body}}",
		Hero: "festival", Label: "From all of us", Heading: "{{if .Title}}{{.Title}}{{else}}A little celebration{{end}}",
		Body:   []string{"{{.Body}}"},
		Button: &button{"Send your wishes", "{{.AppURL}}"}, Sign: "With love,\nThe Within team", Marketing: true,
	},
	"support_received": {
		Subject: "We got your message (#{{.Ticket}})", Preheader: "{{.Subject}}",
		Hero: "news", Label: "Support", Heading: "We've got it",
		Body: []string{"Hi {{.Name}}, your message \"{{.Subject}}\" reached the Within team. You'll get an answer by email and in the app.", "To add anything, open Within, then Settings, then Help and support."},
		Note: "This address does not receive replies.",
	},
	"support_reply": {
		Subject: "Re: {{.Subject}} (#{{.Ticket}})", Preheader: "The Within team replied.",
		Hero: "news", Label: "Support", Heading: "A reply from the team",
		Body:   []string{"Hi {{.Name}},", "{{.Reply}}"},
		Button: &button{"Answer us", "{{.AppURL}}/support"},
		Note:   "Please don't reply to this email, it isn't read. Answer in the app under Settings, Help and support, or with the button above.",
	},
	"support_resolved": {
		Subject: "Resolved: {{.Subject}} (#{{.Ticket}})", Preheader: "We have marked your request as resolved.",
		Hero: "welcome", Label: "Support", Heading: "All sorted",
		Body:   []string{"Hi {{.Name}},", "{{.Reply}}", "We have marked this request as resolved. If something is still not right, just write to us again."},
		Button: &button{"Write to us again", "{{.AppURL}}/support"},
		Note:   "Please don't reply to this email, it isn't read.",
	},
	"verify_reminder": {
		Subject: "Confirm your email for Within", Preheader: "It only takes a moment.",
		Hero: "security", Label: "Your account", Heading: "Please confirm your email",
		Body:   []string{"Confirming your email lets you reset your password, receive important safety notices and recover your account."},
		Button: &button{"Open Within", "{{.AppURL}}"},
	},
	"broadcast": {
		Subject: "{{if .Title}}{{.Title}}{{else}}News from Within{{end}}", Preheader: "{{if .Title}}{{.Title}}{{else}}News from Within{{end}}",
		Hero: "news", Label: "News from Within", Heading: "{{if .Title}}{{.Title}}{{else}}News from Within{{end}}",
		Body: []string{"{{.Body}}"}, Button: &button{"Open Within", "{{.AppURL}}"}, Marketing: true,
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
	return strings.TrimSpace(strings.ReplaceAll(b.String(), "<no value>", "")), nil
}

// Render fills a template. Missing fields render as empty text.
//
// The layout is the usual one that survives every mail app: nested tables, inline styles, pictures with sizes and
// alt text. The pictures are loaded from our own address (AppURL/assets/mail/), never attached.
func Render(name string, data map[string]any) (Rendered, error) {
	sp, ok := specs[name]
	// a custom email arrives as data and is taken word for word
	literal := name == "custom"
	if literal {
		who, _ := data["Name"].(string)
		var c Custom
		raw, _ := json.Marshal(data["Custom"])
		if err := json.Unmarshal(raw, &c); err != nil {
			return Rendered{}, fmt.Errorf("mail: bad custom email: %w", err)
		}
		sp, ok = c.spec(who), true
	}
	if !ok {
		return Rendered{}, fmt.Errorf("mail: unknown template %q", name)
	}
	fill := fill
	if literal {
		fill = func(src string, _ map[string]any) (string, error) { return src, nil }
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
	fillAll := func(list []string) ([]string, error) {
		var out []string
		for _, p := range list {
			s, err := fill(p, data)
			if err != nil {
				return nil, err
			}
			if s != "" {
				out = append(out, s)
			}
		}
		return out, nil
	}
	paras, err := fillAll(sp.Body)
	if err != nil {
		return r, err
	}
	after, err := fillAll(sp.After)
	if err != nil {
		return r, err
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
	app, _ := data["AppURL"].(string)

	e := html.EscapeString
	asset := func(n string) string { return e(app + "/assets/mail/" + n + ".png") }
	var h strings.Builder
	w := func(format string, a ...any) { fmt.Fprintf(&h, format, a...) }

	w(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>%s</title>`, e(r.Subject))
	w(`<style>@media (max-width:620px){.card{width:100%%!important;border-radius:0!important}.pad{padding-left:24px!important;padding-right:24px!important}.code{font-size:32px!important;letter-spacing:7px!important}}</style></head>`)
	w(`<body style="margin:0;padding:0;background:#f3eef0;">`)
	w(`<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">%s</div>`, e(pre))
	w(`<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#f3eef0"><tr><td align="center" style="padding:24px 0">`)
	w(`<table role="presentation" class="card" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%%;background:#ffffff;border-radius:20px;overflow:hidden;font-family:%s">`, font)

	// the top bar with the logo: the words show in its place if pictures are blocked
	w(`<tr><td align="center" bgcolor="%s" style="background:%s;padding:22px 20px">`, brand, brand)
	if app != "" {
		w(`<a href="%s" style="text-decoration:none"><img src="%s" width="140" height="48" alt="within" style="display:block;width:140px;height:48px;border:0;color:#ffffff;font-size:26px;font-weight:800"></a>`, e(app), asset("logo"))
	} else {
		w(`<span style="color:#ffffff;font-size:28px;font-weight:800;letter-spacing:-0.5px">within</span>`)
	}
	w(`</td></tr>`)
	if app != "" && sp.Hero != "" {
		w(`<tr><td style="line-height:0;font-size:0;background:#f9e4ec"><img src="%s" width="600" height="270" alt="" style="display:block;width:100%%;height:auto;border:0"></td></tr>`, asset("hero-"+sp.Hero))
	}

	w(`<tr><td class="pad" align="center" style="padding:34px 44px 6px">`)
	if sp.Label != "" {
		w(`<div style="font-size:13px;font-weight:700;color:%s;margin:0 0 10px">%s</div>`, brand, e(sp.Label))
	}
	w(`<h1 style="margin:0 0 16px;font-size:30px;line-height:1.18;letter-spacing:-0.6px;color:%s;font-weight:800">%s</h1>`, ink, e(head))
	for _, p := range paras {
		w(`<p style="margin:0 0 14px;font-size:16px;line-height:1.62;color:%s">%s</p>`, body, e(p))
	}
	if code != "" {
		w(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px auto 18px"><tr><td class="code" align="center" style="padding:18px 20px 18px 32px;background:#f4eff1;border-radius:16px;font-size:40px;font-weight:800;letter-spacing:12px;color:%s;font-family:Menlo,Consolas,'Courier New',monospace">%s</td></tr></table>`, ink, e(code))
	}
	w(`</td></tr>`)

	if len(sp.Features) > 0 {
		w(`<tr><td class="pad" style="padding:6px 44px 4px">`)
		for _, f := range sp.Features {
			w(`<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="margin:0 0 16px"><tr>`)
			if app != "" {
				w(`<td width="56" valign="top"><img src="%s" width="46" height="46" alt="" style="display:block;border:0"></td>`, asset("icon-"+f.Icon))
			}
			w(`<td valign="top" align="left" style="padding-left:6px"><div style="font-size:16px;font-weight:700;color:%s;margin:2px 0 2px">%s</div><div style="font-size:14px;line-height:1.5;color:%s">%s</div></td></tr></table>`, ink, e(f.Title), dim, e(f.Text))
		}
		w(`</td></tr>`)
	}

	w(`<tr><td class="pad" align="center" style="padding:4px 44px 14px">`)
	if btn != nil {
		w(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px auto 16px"><tr><td bgcolor="%s" style="background:%s;border-radius:14px"><a href="%s" style="display:inline-block;color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:15px 34px">%s</a></td></tr></table>`, brand, brand, e(btn.URL), e(btn.Label))
	}
	for _, p := range after {
		w(`<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:%s">%s</p>`, body, e(p))
	}
	if sp.Sign != "" {
		w(`<p style="margin:16px 0 4px;font-size:15px;line-height:1.6;color:%s">%s</p>`, body, strings.ReplaceAll(e(sp.Sign), "\n", "<br>"))
	}
	if note != "" {
		w(`<p style="margin:14px 0 4px;font-size:13px;line-height:1.55;color:%s">%s</p>`, dim, e(note))
	}
	w(`</td></tr>`)

	w(`<tr><td class="pad" align="center" style="padding:6px 44px 30px"><div style="border-top:1px solid #eee6e9;padding-top:20px;font-size:12px;line-height:1.7;color:%s">`, dim)
	w(`<b style="color:%s;font-size:14px">Within</b><br>Private location sharing and chat for the people who matter.<br>`, ink)
	if app != "" {
		w(`<a href="%s" style="color:%s">Website</a> &nbsp; <a href="%s/privacy" style="color:%s">Privacy</a>`, e(app), brand, e(app), brand)
	}
	switch {
	case sp.Marketing && unsub != "":
		w(` &nbsp; <a href="%s" style="color:%s">Unsubscribe</a>`, e(unsub), brand)
	case sp.Marketing:
		w(`<br>You can change these emails in Settings, Notifications.`)
	}
	reason := "You are receiving this because you have a Within account."
	if name == "signup_code" || name == "circle_invite" || name == "app_invite" {
		reason = "You are receiving this because your address was entered in Within."
	}
	w(`<br>%s</div></td></tr></table></td></tr></table></body></html>`, reason)
	r.HTML = h.String()

	var t strings.Builder
	t.WriteString(head + "\n\n")
	for _, p := range paras {
		t.WriteString(p + "\n\n")
	}
	if code != "" {
		t.WriteString("Code: " + code + "\n\n")
	}
	for _, f := range sp.Features {
		t.WriteString("- " + f.Title + ": " + f.Text + "\n")
	}
	if len(sp.Features) > 0 {
		t.WriteString("\n")
	}
	if btn != nil {
		t.WriteString(btn.Label + ": " + btn.URL + "\n\n")
	}
	for _, p := range after {
		t.WriteString(p + "\n\n")
	}
	if sp.Sign != "" {
		t.WriteString(sp.Sign + "\n\n")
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
