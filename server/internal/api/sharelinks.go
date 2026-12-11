package api

import (
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

//go:embed web/share.html
var sharePage []byte

func hashToken(t string) []byte { h := sha256.Sum256([]byte(t)); return h[:] }

type shareLinkDTO struct {
	ID          uuid.UUID  `json:"id"`
	Label       string     `json:"label"`
	ShowBattery bool       `json:"show_battery"`
	ExpiresAt   time.Time  `json:"expires_at"`
	Views       int        `json:"views"`
	LastViewAt  *time.Time `json:"last_view_at"`
	URL         string     `json:"url,omitempty"` // only returned when the link is created
}

// createShareLink makes a link anyone can open to follow you live for a while, with no account.
func (s *Server) createShareLink(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Minutes     int    `json:"minutes"`
		Label       string `json:"label"`
		ShowBattery *bool  `json:"show_battery"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if in.Minutes < 15 || in.Minutes > 24*60 {
		return bad("choose between 15 minutes and 24 hours")
	}
	if !s.allow("sharelink:"+me.String(), 20, time.Hour) {
		return tooMany()
	}
	var active int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM share_links WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now()`, me).Scan(&active)
	if active >= 5 {
		return bad("you can have 5 live links at once: turn one off first")
	}
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return err
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	show := true
	if in.ShowBattery != nil {
		show = *in.ShowBattery
	}
	d := shareLinkDTO{ID: uuid.New(), Label: clip(in.Label, 40), ShowBattery: show, ExpiresAt: time.Now().Add(time.Duration(in.Minutes) * time.Minute), URL: s.PublicURL + "/s/" + token}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO share_links(id,user_id,token_hash,label,show_battery,expires_at) VALUES($1,$2,$3,$4,$5,$6)`,
		d.ID, me, hashToken(token), d.Label, d.ShowBattery, d.ExpiresAt); err != nil {
		return err
	}
	s.audit(r, &me, "share_link_created", map[string]any{"minutes": in.Minutes})
	writeJSON(w, 201, d)
	return nil
}

func (s *Server) listShareLinks(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id,label,show_battery,expires_at,views,last_view_at FROM share_links
		WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC`, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []shareLinkDTO{}
	for rows.Next() {
		var d shareLinkDTO
		if err := rows.Scan(&d.ID, &d.Label, &d.ShowBattery, &d.ExpiresAt, &d.Views, &d.LastViewAt); err != nil {
			return err
		}
		out = append(out, d)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) revokeShareLink(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "lid")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE share_links SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`, id, userID(r))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

// sharePageHandler serves the public viewer. The token is only read by the page's own script.
func (s *Server) sharePageHandler(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "strict-origin") // the map tiles need to know the site, never the secret path
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data: https://tile.openstreetmap.org https://unpkg.com; connect-src 'self'")
	w.Write(sharePage)
}

// shareData is the public JSON behind a link: a first name, the latest position and a short trail. Nothing else.
func (s *Server) shareData(w http.ResponseWriter, r *http.Request) error {
	token := r.PathValue("token")
	if len(token) < 20 || len(token) > 64 {
		return notFound()
	}
	if !s.allow("shareip:"+s.clientIP(r), 120, time.Minute) || !s.allow("sharetok:"+token[:12], 40, time.Minute) {
		return tooMany()
	}
	var uid uuid.UUID
	var id uuid.UUID
	var name string
	var showBattery bool
	var expires time.Time
	err := s.DB.QueryRow(r.Context(), `SELECT sl.id, sl.user_id, u.display_name, sl.show_battery, sl.expires_at FROM share_links sl JOIN users u ON u.id=sl.user_id
		WHERE sl.token_hash=$1 AND sl.revoked_at IS NULL AND sl.expires_at>now() AND u.deletion_due_at IS NULL AND u.suspended_at IS NULL`, hashToken(token)).
		Scan(&id, &uid, &name, &showBattery, &expires)
	if err != nil {
		return &httpErr{404, "link not found"}
	}
	first := strings.Fields(name)
	out := map[string]any{"name": first[0], "expires_at": expires}
	var lat, lng float64
	var ts time.Time
	var speed float32
	var battery int16
	if s.DB.QueryRow(r.Context(), `SELECT lat,lng,ts,speed,battery FROM last_location WHERE user_id=$1`, uid).Scan(&lat, &lng, &ts, &speed, &battery) == nil {
		out["location"] = map[string]any{"lat": lat, "lng": lng, "ts": ts, "speed_kmh": float64(speed) * 3.6}
		out["moving"] = speed > 1
		if showBattery {
			out["battery"] = battery
		} else {
			out["battery"] = -1
		}
		trail := [][2]float64{}
		if rows, err := s.DB.Query(r.Context(), `SELECT lat,lng FROM locations WHERE user_id=$1 AND ts > now() - interval '30 minutes' AND accuracy < 100 ORDER BY ts DESC LIMIT 600`, uid); err == nil {
			i := 0
			for rows.Next() {
				var a, b float64
				if rows.Scan(&a, &b) == nil && i%10 == 0 {
					trail = append(trail, [2]float64{a, b})
				}
				i++
			}
			rows.Close()
		}
		out["trail"] = trail
	}
	// Someone is looking: ask the phone for precise, frequent fixes while the page stays open.
	rc, cancel := rctx()
	s.Redis.Set(rc, "watch:"+uid.String(), 1, watchTTL)
	first2, _ := s.Redis.SetNX(rc, "watchpush:"+uid.String(), 1, 2*time.Minute).Result()
	cancel()
	if first2 {
		s.deliver([]uuid.UUID{uid}, &frame{T: "watch", D: map[string]any{"seconds": int(watchTTL.Seconds())}},
			&push.Notification{Silent: true, Data: map[string]string{"type": "watch"}}, true)
	}
	s.DB.Exec(r.Context(), `UPDATE share_links SET views=views+1, last_view_at=now() WHERE id=$1 AND (last_view_at IS NULL OR last_view_at < now() - interval '20 seconds')`, id)
	writeJSON(w, 200, out)
	return nil
}
