package api

import (
	"context"
	"hash/fnv"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// ---- feature flags and festival looks ---------------------------------------------------------------------------

type flagRow struct {
	Key, Description, MinVersion string
	Enabled, Public              bool
	Rollout                      int
	Platforms                    []string
}

// versionAtLeast compares dotted numeric versions ("0.10.1" >= "0.9"). An empty bound always passes.
func versionAtLeast(have, min string) bool {
	if min == "" {
		return true
	}
	a, b := strings.Split(have, "."), strings.Split(min, ".")
	for i := 0; i < len(a) || i < len(b); i++ {
		var x, y int
		if i < len(a) {
			x, _ = strconv.Atoi(a[i])
		}
		if i < len(b) {
			y, _ = strconv.Atoi(b[i])
		}
		if x != y {
			return x > y
		}
	}
	return true
}

// inRollout puts a user in or out of a percentage rollout. The same user always gets the same answer for a flag.
func inRollout(key string, uid uuid.UUID, pct int) bool {
	if pct >= 100 {
		return true
	}
	if pct <= 0 {
		return false
	}
	h := fnv.New32a()
	h.Write([]byte(key + uid.String()))
	return int(h.Sum32()%100) < pct
}

// flagsFor evaluates every flag for one caller. uid is uuid.Nil before sign-in: only public flags at 100% apply.
func (s *Server) flagsFor(ctx context.Context, uid uuid.UUID, platform, version string) map[string]bool {
	out := map[string]bool{}
	rows, err := s.DB.Query(ctx, `SELECT key,enabled,rollout_pct,platforms,min_version,public FROM feature_flags`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var f flagRow
		if rows.Scan(&f.Key, &f.Enabled, &f.Rollout, &f.Platforms, &f.MinVersion, &f.Public) != nil {
			continue
		}
		if uid == uuid.Nil && !f.Public {
			continue
		}
		on := f.Enabled && versionAtLeast(version, f.MinVersion)
		if on && platform != "" && len(f.Platforms) > 0 {
			on = false
			for _, p := range f.Platforms {
				if p == platform {
					on = true
				}
			}
		}
		if on && uid != uuid.Nil {
			on = inRollout(f.Key, uid, f.Rollout)
		} else if on {
			on = f.Rollout >= 100
		}
		out[f.Key] = on
	}
	rows.Close()
	// a person's own setting beats the flag's setting for everyone (the console sets these by email)
	if uid != uuid.Nil {
		if ov, err := s.DB.Query(ctx, `SELECT flag_key, enabled FROM feature_flag_users WHERE user_id=$1`, uid); err == nil {
			for ov.Next() {
				var k string
				var en bool
				if ov.Scan(&k, &en) == nil {
					out[k] = en
				}
			}
			ov.Close()
		}
	}
	return out
}

type seasonDTO struct {
	Key      string   `json:"key"`
	Name     string   `json:"name"`
	Colors   []string `json:"colors"`
	Tagline  string   `json:"tagline"`
	Greeting string   `json:"greeting"`
	Icon     string   `json:"icon"`
}

// md turns a date into a comparable month*100+day.
func md(t time.Time) int { return int(t.Month())*100 + t.Day() }

// activeSeason returns the festival look in effect today (nil when none, or when the flag is off).
func (s *Server) activeSeason(ctx context.Context, now time.Time) *seasonDTO {
	rows, err := s.DB.Query(ctx, `SELECT key,name,starts_on,ends_on,yearly,colors,tagline,greeting_title FROM seasons WHERE enabled ORDER BY starts_on`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	day := now.UTC().Truncate(24 * time.Hour)
	for rows.Next() {
		var d seasonDTO
		var from, to time.Time
		var yearly bool
		var title string
		if rows.Scan(&d.Key, &d.Name, &from, &to, &yearly, &d.Colors, &d.Tagline, &title) != nil {
			continue
		}
		d.Greeting = title
		in := false
		if yearly {
			a, b, c := md(from), md(to), md(day)
			if a <= b {
				in = c >= a && c <= b
			} else { // wraps over new year
				in = c >= a || c <= b
			}
		} else {
			in = !day.Before(from) && !day.After(to)
		}
		if in {
			s.DB.QueryRow(ctx, `SELECT icon_key FROM seasons WHERE key=$1`, d.Key).Scan(&d.Icon)
			return &d
		}
	}
	return nil
}

// appConfig returns the remote settings (maintenance notice, minimum versions).
var cfgCache struct {
	sync.Mutex
	at  time.Time
	val map[string]string
}

// appConfig returns the console settings. They change rarely and are read on every app start and many pushes, so the answer
// is kept for ten seconds (a change in the console is live within that).
func (s *Server) appConfig(ctx context.Context) map[string]string {
	cfgCache.Lock()
	if cfgCache.val != nil && time.Since(cfgCache.at) < 10*time.Second {
		out := make(map[string]string, len(cfgCache.val))
		for k, v := range cfgCache.val {
			out[k] = v
		}
		cfgCache.Unlock()
		return out
	}
	cfgCache.Unlock()
	out := s.loadConfig(ctx)
	cfgCache.Lock()
	cfgCache.val, cfgCache.at = out, time.Now()
	cfgCache.Unlock()
	cp := make(map[string]string, len(out))
	for k, v := range out {
		cp[k] = v
	}
	return cp
}

func (s *Server) loadConfig(ctx context.Context) map[string]string {
	out := map[string]string{}
	rows, err := s.DB.Query(ctx, `SELECT key,value FROM app_config`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var k, v string
		if rows.Scan(&k, &v) == nil {
			out[k] = v
		}
	}
	rows.Close()
	if b, err := s.DB.Query(ctx, `SELECT kind,version FROM brand_assets`); err == nil {
		defer b.Close()
		for b.Next() {
			var kind string
			var version int
			if b.Scan(&kind, &version) == nil {
				out[kind+"_version"] = strconv.Itoa(version)
			}
		}
	}
	return out
}

// publicConfig is what the app asks for at launch, before anyone is signed in: public flags, the festival look,
// the remote settings. Cached briefly at the edge of the process so a burst of launches costs one query.
func (s *Server) publicConfig(w http.ResponseWriter, r *http.Request) error {
	platform, version := clip(r.Header.Get("X-Platform"), 16), clip(r.Header.Get("X-App-Version"), 24)
	var season *seasonDTO
	flags := s.flagsFor(r.Context(), uuid.Nil, platform, version)
	if flags["festival_themes"] {
		season = s.activeSeason(r.Context(), time.Now())
	}
	w.Header().Set("Cache-Control", "no-store")
	cfg := s.appConfig(r.Context())
	for k := range cfg {
		if strings.HasPrefix(k, "mail_") {
			delete(cfg, k) // how email is sent is the server's business
		}
	}
	if s.VerifySignups {
		cfg["email_codes"] = "1"
	}
	if s.GoogleWebClientID != "" {
		cfg["google_web_client_id"] = s.GoogleWebClientID
	}
	writeJSON(w, 200, map[string]any{"flags": flags, "season": season, "config": cfg, "server_time": time.Now().UTC()})
	return nil
}

// seasonGreetings sends each festival's greeting once a year, on the first day it is active.
func (s *Server) seasonGreetings(ctx context.Context) error {
	if f := s.flagsFor(ctx, uuid.Nil, "", ""); !f["festival_themes"] {
		return nil
	}
	now := time.Now()
	a := s.activeSeason(ctx, now)
	if a == nil {
		return nil
	}
	var title, body string
	var greeted int
	if s.DB.QueryRow(ctx, `SELECT greeting_title,greeting_body,greeted_year FROM seasons WHERE key=$1`, a.Key).Scan(&title, &body, &greeted) != nil {
		return nil
	}
	if title == "" || body == "" || greeted == now.Year() {
		return nil
	}
	// claim the year first so a second instance cannot send it again
	tag, err := s.DB.Exec(ctx, `UPDATE seasons SET greeted_year=$2 WHERE key=$1 AND greeted_year<>$2`, a.Key, now.Year())
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	rows, err := s.DB.Query(ctx, `SELECT id FROM users WHERE suspended_at IS NULL AND deletion_due_at IS NULL AND email_verified`)
	if err != nil {
		return err
	}
	var users []uuid.UUID
	for rows.Next() {
		var u uuid.UUID
		if rows.Scan(&u) == nil {
			users = append(users, u)
		}
	}
	rows.Close()
	for _, u := range users {
		s.notifyUser(ctx, u, "broadcast", map[string]any{"title": title, "body": body},
			pushNote(title, body, "season:"+a.Key, map[string]string{"type": "broadcast"}))
	}
	return nil
}

// ---- admin: flags, seasons, remote config, administrators -------------------------------------------------------

func (s *Server) adminFlags(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT key,description,enabled,rollout_pct,platforms,min_version,public,updated_at FROM feature_flags ORDER BY key`)
}

func (s *Server) adminPutFlag(w http.ResponseWriter, r *http.Request) error {
	key := r.PathValue("key")
	if len(key) == 0 || len(key) > 40 || strings.ContainsAny(key, " /\\\"'") {
		return bad("invalid flag key")
	}
	var in struct {
		Description *string  `json:"description"`
		Enabled     *bool    `json:"enabled"`
		Rollout     *int     `json:"rollout_pct"`
		Platforms   []string `json:"platforms"`
		MinVersion  *string  `json:"min_version"`
		Public      *bool    `json:"public"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Rollout != nil && (*in.Rollout < 0 || *in.Rollout > 100) {
		return bad("rollout must be between 0 and 100")
	}
	for _, p := range in.Platforms {
		if p != "ios" && p != "android" {
			return bad("platforms can be ios and android")
		}
	}
	me := userID(r)
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO feature_flags(key) VALUES($1) ON CONFLICT DO NOTHING`, key); err != nil {
		return err
	}
	_, err := s.DB.Exec(r.Context(), `UPDATE feature_flags SET
		description=COALESCE($2,description), enabled=COALESCE($3,enabled), rollout_pct=COALESCE($4,rollout_pct),
		platforms=COALESCE($5::text[],platforms), min_version=COALESCE($6,min_version), public=COALESCE($7,public),
		updated_at=now(), updated_by=$8 WHERE key=$1`,
		key, in.Description, in.Enabled, in.Rollout, nilIfEmpty(in.Platforms), in.MinVersion, in.Public, me)
	if err != nil {
		return err
	}
	s.adminAudit(r, "flag_set", nil, map[string]any{"key": key, "enabled": in.Enabled, "rollout": in.Rollout})
	w.WriteHeader(204)
	return nil
}

func nilIfEmpty(v []string) any {
	if len(v) == 0 {
		return nil
	}
	return v
}

func (s *Server) adminDeleteFlag(w http.ResponseWriter, r *http.Request) error {
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM feature_flags WHERE key=$1`, r.PathValue("key")); err != nil {
		return err
	}
	s.adminAudit(r, "flag_deleted", nil, map[string]any{"key": r.PathValue("key")})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminSeasons(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT id,key,name,starts_on,ends_on,yearly,colors,tagline,greeting_title,greeting_body,icon_key,enabled,greeted_year FROM seasons ORDER BY starts_on`)
}

func (s *Server) adminPutSeason(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Key           string   `json:"key"`
		Name          string   `json:"name"`
		StartsOn      string   `json:"starts_on"`
		EndsOn        string   `json:"ends_on"`
		Yearly        bool     `json:"yearly"`
		Colors        []string `json:"colors"`
		Tagline       string   `json:"tagline"`
		GreetingTitle string   `json:"greeting_title"`
		GreetingBody  string   `json:"greeting_body"`
		IconKey       string   `json:"icon_key"`
		Enabled       bool     `json:"enabled"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Key = strings.ToLower(strings.TrimSpace(in.Key))
	if in.Key == "" || len(in.Key) > 30 || in.Name == "" {
		return bad("a key and a name are required")
	}
	from, e1 := time.Parse("2006-01-02", in.StartsOn)
	to, e2 := time.Parse("2006-01-02", in.EndsOn)
	if e1 != nil || e2 != nil || to.Before(from) && !in.Yearly {
		return bad("dates must be YYYY-MM-DD and the end must not be before the start")
	}
	if len(in.Colors) != 3 {
		return bad("three colours are needed (top, middle, bottom of the gradient)")
	}
	for _, c := range in.Colors {
		if len(c) != 7 || c[0] != '#' {
			return bad("colours must look like #a63d60")
		}
	}
	_, err := s.DB.Exec(r.Context(), `INSERT INTO seasons(key,name,starts_on,ends_on,yearly,colors,tagline,greeting_title,greeting_body,icon_key,enabled)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		ON CONFLICT (key) DO UPDATE SET name=$2,starts_on=$3,ends_on=$4,yearly=$5,colors=$6,tagline=$7,greeting_title=$8,greeting_body=$9,icon_key=$10,enabled=$11`,
		in.Key, clip(in.Name, 40), from, to, in.Yearly, in.Colors, clip(in.Tagline, 40), clip(in.GreetingTitle, 60), clip(in.GreetingBody, 200), clip(in.IconKey, 30), in.Enabled)
	if err != nil {
		return err
	}
	s.adminAudit(r, "season_set", nil, map[string]any{"key": in.Key})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminDeleteSeason(w http.ResponseWriter, r *http.Request) error {
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM seasons WHERE key=$1`, r.PathValue("key")); err != nil {
		return err
	}
	s.adminAudit(r, "season_deleted", nil, map[string]any{"key": r.PathValue("key")})
	w.WriteHeader(204)
	return nil
}

var configKeys = map[string]bool{"maintenance_message": true, "announcement": true, "min_version_ios": true, "min_version_android": true, "support_email": true, "splash_colors": true, "splash_tagline": true,
	"app_icon": true, "update_message": true, "download_note": true, "android_url": true, "ios_url": true,
	"map_places_url": true, "push_sound": true, "stats_since": true, "read_only": true, "android_version": true, "ios_version": true, "ios_ipa_url": true, "ios_ipa_size": true, "home_message": true, "home_message_link": true, "coffee_url": true, "github_url": true, "portfolio_url": true, "mail_name_noreply": true, "mail_name_hello": true, "mail_name_info": true, "mail_off": true}

// appIcons are the home-screen icons built into the app; "" follows the festival calendar.
var appIcons = map[string]bool{"": true, "default": true, "new_year": true, "republic": true, "holi": true, "independence": true, "diwali": true, "christmas": true}

// placesURL is the address of a PMTiles file of businesses for the Android map (the app reads it directly).
var placesURL = regexp.MustCompile(`^(pmtiles://)?https://[^\s]+\.pmtiles$`)

var versionNumber = regexp.MustCompile(`^(\d{1,3}(\.\d{1,3}){0,2})?$`)

func (s *Server) adminConfig(w http.ResponseWriter, r *http.Request) error {
	writeJSON(w, 200, s.appConfig(r.Context()))
	return nil
}

func (s *Server) adminPutConfig(w http.ResponseWriter, r *http.Request) error {
	var in map[string]string
	if err := decode(w, r, &in); err != nil {
		return err
	}
	for k, v := range in { // validate everything before saving anything
		if !configKeys[k] {
			return bad("unknown setting " + k)
		}
		v = strings.TrimSpace(v)
		in[k] = v
		switch {
		case k == "app_icon" && !appIcons[v]:
			return bad("unknown app icon")
		case (k == "min_version_ios" || k == "min_version_android") && !versionNumber.MatchString(v):
			return bad("a version looks like 0.5 or 1.2.0")
		case (k == "android_url" || k == "ios_url") && v != "" && !strings.HasPrefix(v, "https://"):
			return bad("download links must start with https://")
		case k == "map_places_url" && v != "" && !placesURL.MatchString(v):
			return bad("the places file must be an https address ending in .pmtiles")
		case k == "stats_since" && v != "":
			if _, err := time.Parse(time.RFC3339, v); err != nil {
				return bad("the start time looks like 2026-12-12T00:00:00Z")
			}
		case k == "read_only" && v != "" && v != "on" && v != "off":
			return bad("read only is on or off")
		case k == "push_sound" && v != "" && v != "within" && v != "default" && v != "none":
			return bad("the notification sound is Within's own, the phone's default, or none")
		case (k == "coffee_url" || k == "github_url" || k == "portfolio_url") && v != "" && !strings.HasPrefix(v, "https://"):
			return bad("links must start with https://")
		case k == "home_message_link" && v != "" && !strings.HasPrefix(v, "https://") && !strings.HasPrefix(v, "/"):
			return bad("the link is a web address (https://) or a screen such as /visited")
		case k == "support_email" && v != "":
			if _, ok := normEmail(v); !ok {
				return bad("enter a valid support email")
			}
		}
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO app_config(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()`, k, clip(v, 400)); err != nil {
			return err
		}
	}
	invalidateConfig()
	s.adminAudit(r, "config_set", nil, map[string]any{"keys": len(in)})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminAdmins(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT u.id,u.email,u.display_name,u.email_verified,u.last_seen_at,'account' AS source FROM users u WHERE u.is_admin
		UNION ALL SELECT NULL,g.email,'',false,NULL,'waiting for sign-up' FROM admin_grants g WHERE NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=g.email AND u.is_admin) ORDER BY 2`)
}

// adminAddAdmin makes someone an administrator by email. If they already have an account it takes effect now;
// otherwise it is remembered and applies the moment that email address signs up and verifies.
func (s *Server) adminAddAdmin(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email string `json:"email"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	email, ok := normEmail(in.Email)
	if !ok {
		return bad("enter a valid email address")
	}
	me := userID(r)
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO admin_grants(email,granted_by) VALUES($1,$2) ON CONFLICT DO NOTHING`, email, me); err != nil {
		return err
	}
	var uid uuid.UUID
	var verified bool
	status := "waiting"
	if s.DB.QueryRow(r.Context(), `SELECT id,email_verified FROM users WHERE lower(email)=$1`, email).Scan(&uid, &verified) == nil {
		if verified {
			s.DB.Exec(r.Context(), `UPDATE users SET is_admin=true WHERE id=$1`, uid)
			s.forgetUserSessions(r.Context(), uid)
			status = "admin"
		} else {
			status = "needs_verification"
		}
	}
	s.adminAudit(r, "admin_added", nil, map[string]any{"email": email, "status": status})
	writeJSON(w, 200, map[string]any{"status": status})
	return nil
}

func (s *Server) adminRemoveAdmin(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email string `json:"email"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	email, ok := normEmail(in.Email)
	if !ok {
		return bad("enter a valid email address")
	}
	for _, a := range s.AdminEmails {
		if strings.EqualFold(a, email) {
			return bad("this address is a permanent administrator set in the server settings")
		}
	}
	var uid uuid.UUID
	if s.DB.QueryRow(r.Context(), `SELECT id FROM users WHERE lower(email)=$1`, email).Scan(&uid) == nil {
		if uid == userID(r) {
			return bad("you cannot remove yourself")
		}
		s.DB.Exec(r.Context(), `UPDATE users SET is_admin=false WHERE id=$1`, uid)
		s.forgetUserSessions(r.Context(), uid)
	}
	s.DB.Exec(r.Context(), `DELETE FROM admin_grants WHERE email=$1`, email)
	s.adminAudit(r, "admin_removed", nil, map[string]any{"email": email})
	w.WriteHeader(204)
	return nil
}

// globalFlag reads a feature flag as an on/off switch for the whole service (used by background jobs). A flag that does not
// exist counts as on, like in the app.
func (s *Server) globalFlag(ctx context.Context, key string) bool {
	var on bool
	if err := s.DB.QueryRow(ctx, `SELECT enabled FROM feature_flags WHERE key=$1`, key).Scan(&on); err != nil {
		return true
	}
	return on
}

// invalidateConfig makes the next read go to the database, after a console change.
func invalidateConfig() {
	cfgCache.Lock()
	cfgCache.val = nil
	cfgCache.Unlock()
}
