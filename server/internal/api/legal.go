package api

import (
	"embed"
	"fmt"
	"net/http"
	"strings"
)

const legalHead = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>%s · Within</title><style>body{font:16px/1.6 -apple-system,system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;color:#1c1b1f}h1{font-size:28px}h2{margin-top:28px;font-size:18px}a{color:#a63d60}</style></head><body>`

const privacyBody = `<h1>Privacy policy</h1>
<p>Within is a private app for families and friends to share where they are. This explains what we keep and why.</p>
<h2>What we collect</h2>
<p>Your name, username and email; the locations you choose to share (with the circles you pick); messages, photos and stories you send; the device details needed to deliver notifications (push token, battery level, phone model, app version).</p>
<h2>Who sees it</h2>
<p>Only the people in the circles you share with, and the friends you chat with. Nothing is sold or used for advertising. Location, messages and photos are never shown to anyone else. The few people who run the service can see account and technical details to keep it working and safe.</p>
<h2>Your control</h2>
<p>You can pause sharing, share only an approximate area, block people, and turn each kind of notification on or off. You can export your data and delete your account from Settings, then Account.</p>
<h2>Keeping and deleting</h2>
<p>Location history is kept for a limited time and then removed. When you delete your account it is scheduled for deletion in 7 days (sign in again to cancel); after that your profile, locations, messages, photos and memberships are erased.</p>
<h2>Services we use</h2>
<p>Amazon Web Services (hosting, storage, email), Apple and Google push services (notifications), and open map data providers to find places and work out routes. Place searches are sent to these providers without your name.</p>
<h2>Children</h2>
<p>Parents manage circles for their own family. If you believe a child's data was added without a parent's consent, contact us and we will remove it.</p>
<h2>Contact</h2>
<p>Questions or requests: write to the person who invited you, or to the address on the Within sign-in email.</p>`

const termsBody = `<h1>Terms of use</h1>
<p>By using Within you agree to the following.</p>
<h2>Use it kindly</h2>
<p>Only share locations of people who know and agree. Do not use Within to follow, harass or monitor someone without their consent. Accounts used that way are removed.</p>
<h2>Not an emergency service</h2>
<p>SOS and crash alerts notify your circle. They do not contact emergency services. In an emergency call your local number first. Location and alerts can be delayed or missed when a phone is off, offline or has restricted settings.</p>
<h2>Your content</h2>
<p>You own what you post. You allow Within to store and show it to the people you chose. Do not post anything unlawful or abusive.</p>
<h2>Availability</h2>
<p>Within is provided as is, without guarantees. Features and limits may change; you can ask for higher limits in the app.</p>
<h2>Ending</h2>
<p>You can delete your account at any time. We can suspend accounts that break these terms.</p>`

func legal(title, body string) http.HandlerFunc {
	page := []byte(fmt.Sprintf(legalHead, title) + body + `</body></html>`)
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Write(page)
	}
}

//go:embed web/mail/*.png
var mailArt embed.FS

// mailAsset serves the banner images used in emails. Only the files embedded above are reachable.
func mailAsset(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if strings.ContainsAny(name, "/\\") || !strings.HasSuffix(name, ".png") {
		http.NotFound(w, r)
		return
	}
	b, err := mailArt.ReadFile("web/mail/" + name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=604800")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(b)
}
