package api

import (
	"html/template"
	"net/http"
	"os"
	"regexp"
	"strings"
)

// Invite links. https://<site>/join/CODE joins a space and https://<site>/g/CODE joins a group chat. With the app
// installed the phone opens them in the app itself (iOS universal links, Android app links); without it this page
// explains, offers the downloads and opens the app by its own address if it is there.

var inviteCode = regexp.MustCompile(`^[A-Za-z0-9]{4,24}$`)

// androidCertSHA256 is the fingerprint of the key the Android app is signed with. It is public information.
const androidCertSHA256 = "4D:53:96:F9:52:17:70:AC:98:44:E7:AE:85:C3:FE:7A:D4:C5:A9:0D:12:C8:B9:48:D2:E5:08:62:98:C5:BE:25"

var landing = template.Must(template.New("join").Parse(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{{.Title}} · Within</title><meta name="theme-color" content="#a63d60"><link rel="icon" href="/site/icon.png">
<meta property="og:title" content="{{.Title}}"><meta property="og:image" content="{{.Base}}/site/og.png"><meta name="robots" content="noindex">
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#a63d60;font:17px/1.55 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;color:#1d1419}
.card{background:#fff;border-radius:28px;max-width:420px;margin:20px;padding:32px 26px;text-align:center}.logo{background:#a63d60;border-radius:18px;padding:16px 22px;display:inline-block}.logo img{width:110px;display:block}
h1{font-size:26px;line-height:1.2;margin:22px 0 8px;font-weight:700}p{color:#6d6068;margin:0 0 18px}.btn{display:block;background:#a63d60;color:#fff;text-decoration:none;font-weight:700;border-radius:16px;padding:15px;margin:10px 0}
.btn.alt{background:#f7e9ef;color:#7e2b47}.code{font:700 28px/1 ui-monospace,Menlo,monospace;letter-spacing:6px;background:#f4eff1;border-radius:14px;padding:16px;margin:0 0 18px}small{color:#8a7d84;display:block;margin-top:14px}</style></head>
<body><div class="card"><div class="logo"><img src="/site/logo.svg" alt="within"></div>
<h1>{{.Title}}</h1><p>{{.Body}}</p><div class="code" aria-label="Invite code">{{.Code}}</div>
<a class="btn" id="open" href="{{.Scheme}}">Open in Within</a>
{{if .Android}}<a class="btn alt" href="{{.Android}}" rel="noopener" data-copy>Get Within for Android</a>{{end}}{{if .IOS}}<a class="btn alt" href="{{.IOS}}" rel="noopener" data-copy>Get Within for iPhone</a>{{end}}
<small>Once you have the app, open it and tap “Open in Within” again. The invite is remembered for you.</small></div>
<script>
(function(){var c="within-invite:{{.Kind}}:{{.Code}}";function copy(){try{navigator.clipboard&&navigator.clipboard.writeText(c)}catch(e){}}
document.querySelectorAll('[data-copy]').forEach(function(a){a.addEventListener('click',copy)});
document.getElementById('open').addEventListener('click',copy);
if(/Android|iPhone|iPad/.test(navigator.userAgent)){setTimeout(function(){location.href="{{.Scheme}}"},350)}})();
</script></body></html>`))

func (s *Server) inviteLanding(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		code := r.PathValue("code")
		if !inviteCode.MatchString(code) {
			http.NotFound(w, r)
			return
		}
		cfg := s.appConfig(r.Context())
		v := map[string]any{"Base": s.PublicURL, "Code": strings.ToUpper(code), "Kind": kind, "Android": cfg["android_url"], "IOS": cfg["ios_url"]}
		if kind == "group" {
			v["Title"], v["Body"] = "You're invited to a group", "Open Within to see the group and join it."
			v["Scheme"] = template.URL("within://join-group?code=" + code) // the code is already checked: letters and digits only
		} else {
			v["Title"], v["Body"] = "Join a space on Within", "Your people are waiting. Open Within to join with this code."
			v["Scheme"] = template.URL("within://join?code=" + code)
		}
		publicHeaders(w.Header(), "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		landing.Execute(w, v)
	}
}

// appleSiteAssociation tells iOS which links open the app. The app ID is the team and the bundle.
func (s *Server) appleSiteAssociation(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Write([]byte(`{"applinks":{"details":[{"appIDs":["WZJ85J7B92.com.keshavgarg.within"],"components":[{"/":"/join/*"},{"/":"/g/*"}]}]}}`))
}

// androidAssetLinks does the same for Android, tying the site to the key the app is signed with.
func (s *Server) androidAssetLinks(w http.ResponseWriter, r *http.Request) {
	fp := androidCertSHA256
	if v := os.Getenv("ANDROID_CERT_SHA256"); v != "" {
		fp = v
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Write([]byte(`[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"com.consumer.within","sha256_cert_fingerprints":["` + fp + `"]}}]`))
}
