package api

import (
	"embed"
	"html/template"
	"net/http"
	"path"
	"strings"

	"within/server/internal/mail"
)

// The public website: the home page and the two documents Google and Apple ask every app to publish.

//go:embed web/site
var siteFiles embed.FS

var homeTemplate = template.Must(template.ParseFS(siteFiles, "web/site/home.html"))

// The latest Android build, published as a GitHub release. The signing certificate (androidCertSHA256, in links.go) is the
// same for every build, so a downloaded file can be checked against it.
const defaultAPK = "https://github.com/keshavgarg24/within/releases/latest/download/within-android.apk"

func firstOf(v, fallback string) string {
	if strings.TrimSpace(v) != "" {
		return v
	}
	return fallback
}

func publicHeaders(h http.Header, cache string) {
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", cache)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
}

func (s *Server) homePage(w http.ResponseWriter, r *http.Request) {
	cfg := s.appConfig(r.Context())
	// the page changes rarely: the CDN keeps it for an hour and serves a stale copy while it fetches a new one, so it opens fast
	publicHeaders(w.Header(), "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400")
	if err := homeTemplate.Execute(w, map[string]string{
		"Base": s.PublicURL, "Note": cfg["download_note"], "IOS": cfg["ios_url"], "Version": firstOf(cfg["android_version"], "1.0.0"),
		"Android":     firstOf(cfg["android_url"], defaultAPK),
		"Fingerprint": androidCertSHA256,
		"Portfolio":   firstOf(cfg["portfolio_url"], "https://keshavgarg.com/"), "GitHub": firstOf(cfg["github_url"], "https://github.com/keshavgarg24"),
		"Coffee": firstOf(cfg["coffee_url"], "https://buymeacoffee.com/keshavgarg24"),
	}); err != nil {
		return
	}
}

// siteAsset serves the website's pictures. Only the files embedded above are reachable.
func siteAsset(w http.ResponseWriter, r *http.Request) {
	name := path.Base(r.PathValue("name"))
	types := map[string]string{".png": "image/png", ".svg": "image/svg+xml"}
	ct, ok := types[path.Ext(name)]
	if !ok {
		http.NotFound(w, r)
		return
	}
	b, err := siteFiles.ReadFile("web/site/" + name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(b)
}

func robots(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain")
	w.Write([]byte("User-agent: *\nDisallow: /admin\nDisallow: /s/\nDisallow: /v1/\n"))
}

var legalTemplate = template.Must(template.New("legal").Parse(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{{.Title}} · Within</title><meta name="theme-color" content="#a63d60"><link rel="icon" href="/site/icon.png">
<style>*{box-sizing:border-box}body{margin:0;font:17px/1.7 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;color:#1d1419;background:#fbf7f8}
header{background:#a63d60;color:#fff;padding:22px 24px 46px}.in{max-width:700px;margin:0 auto}
nav{display:flex;justify-content:space-between;align-items:center}nav img{width:112px;display:block}nav a{color:#fff;text-decoration:none;font-size:15px;margin-left:20px}
h1{font-size:clamp(34px,6vw,48px);font-weight:300;letter-spacing:-.02em;margin:34px 0 0;line-height:1.1}header p{margin:8px 0 0;color:#ffe9ef;font-size:14px}
main{max-width:700px;margin:0 auto;padding:30px 24px 60px}h2{margin:34px 0 6px;font-size:20px;font-weight:600}a{color:#a63d60}
footer{border-top:1px solid #eadfe3;max-width:700px;margin:0 auto;padding:22px 24px 40px;font-size:15px}footer a{margin-right:20px;color:#6d6068}</style></head>
<body><header><div class="in"><nav><a href="/" aria-label="Within home"><img src="/site/logo.svg" alt="within"></a><span><a href="/privacy">Privacy</a><a href="/terms">Terms</a></span></nav>
<h1>{{.Title}}</h1><p>Last updated 11 December 2026</p></div></header><main>{{.Body}}
<h2>Contact</h2><p>Write to us on the <a href="/support">support page</a>, or in the app under Settings, Help and support.</p></main>
<footer><a href="/">Home</a><a href="/privacy">Privacy policy</a><a href="/terms">Terms of service</a></footer></body></html>`))

const privacyBody template.HTML = `<p>Within is a private app for families and friends to share where they are and stay in touch. This explains what we keep, why, and what you control.</p>
<h2>What we collect</h2>
<p>Your name, username and email address; the locations you choose to share, with the spaces you pick; the messages, voice notes, photos, files, posts and stories you send; your privacy and notification choices; and the details needed to deliver notifications and calls (push tokens, phone model, app version, battery level).</p>
<h2>Signing in with Google</h2>
<p>If you choose "Continue with Google", Google tells us your name, email address, profile picture and a Google account identifier. We use them only to create your account and sign you in. We do not read your Gmail, contacts, Drive or any other Google data, and we never sell this information or use it for advertising. Within's use of information received from Google APIs follows the Google API Services User Data Policy, including the Limited Use requirements.</p>
<h2>Who sees it</h2>
<p>Only the people in the spaces you share with and the people you chat with, within the privacy choices you set. Nothing is sold or used for advertising. The few people who run the service can see account and technical details to keep it working and safe.</p>
<h2>How it is protected</h2>
<p>Data is encrypted while travelling and on our servers' disks, and the chat history on your phone is stored in an encrypted database. Chat messages, photos, voice notes and files are end-to-end encrypted when everyone in the chat uses a current version of the app: we store only ciphertext and cannot read it, and a phone you sign in on later cannot read older messages. If you report a message, your app sends us its text. Calls, live location, stickers, broadcast lists, profile details, and information about who messaged whom and when are not end-to-end encrypted. The encryption uses the TweetNaCl library; the app's use of it has not been independently audited.</p>
<h2>Calls</h2>
<p>Call audio passes through our server to the other people in the call. It is not recorded or stored.</p>
<h2>Your control</h2>
<p>You can pause location sharing or share only an approximate area; choose who sees when you are online, your receipts, photo and status; lock, hide, archive or clear chats; set messages to disappear; block people; turn each kind of notification on or off; and export or delete your data from Settings.</p>
<h2>Keeping and deleting</h2>
<p>Location history is kept for a limited time and then removed. Disappearing messages and stories are removed when they expire. When you delete your account it is scheduled for deletion in 7 days (sign in again to cancel); after that your profile, locations, messages, media and memberships are erased. Copies other people saved on their own phones are theirs and cannot be removed by us.</p>
<h2>Services we use</h2>
<p>Amazon Web Services (hosting, storage, email), Apple and Google push services (notifications and calls), Google sign-in, open map data providers to find places and routes, GIPHY for GIF search and Google Fonts for animated emoji. Place and GIF searches are sent without your name.</p>
<h2>Children</h2>
<p>Parents manage spaces for their own family. If you believe a child's data was added without a parent's consent, contact us and we will remove it.</p>`

const termsBody template.HTML = `<p>By using Within you agree to the following.</p>
<h2>Use it kindly</h2>
<p>Only share the location of people who know and agree. Do not use Within to follow, harass or monitor someone without their consent. Accounts used that way are removed.</p>
<h2>Your account</h2>
<p>Keep your password and phone secure. You are responsible for what is sent from your account.</p>
<h2>Not an emergency service</h2>
<p>SOS and crash alerts notify your own people. They do not contact emergency services. In an emergency call your local number first. Location, messages, calls and alerts can be delayed or missed when a phone is off, offline or has restricted settings.</p>
<h2>Your content</h2>
<p>You own what you send and post. You allow Within to store it and show it to the people you chose. Do not send anything unlawful or abusive.</p>
<h2>Availability</h2>
<p>Within is provided as is, without guarantees. Features and limits may change.</p>
<h2>Ending</h2>
<p>You can delete your account at any time. We can suspend accounts that break these terms.</p>`

func (s *Server) legal(title string, body template.HTML) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		publicHeaders(w.Header(), "public, max-age=600")
		if err := legalTemplate.Execute(w, map[string]any{"Title": title, "Body": body}); err != nil {
			return
		}
	}
}

// mailAsset serves the banner images used in emails. Only the files embedded in the mail package are reachable.
func mailAsset(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if strings.ContainsAny(name, "/\\") || !strings.HasSuffix(name, ".png") {
		http.NotFound(w, r)
		return
	}
	b, err := mail.Art(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=604800")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(b)
}
