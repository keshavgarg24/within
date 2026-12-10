package api

import (
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

type settingsDTO struct {
	ShowOnline     bool   `json:"show_online"`
	ReadReceipts   bool   `json:"read_receipts"`
	FriendRequests string `json:"friend_requests"`
	Units          string `json:"units"`
	QuietStart     *int16 `json:"quiet_start"`
	QuietEnd       *int16 `json:"quiet_end"`
}

func (s *Server) loadSettings(r *http.Request, uid uuid.UUID) settingsDTO {
	d := settingsDTO{ShowOnline: true, ReadReceipts: true, FriendRequests: "everyone", Units: "metric"}
	s.DB.QueryRow(r.Context(), `SELECT show_online,read_receipts,friend_requests,units,quiet_start,quiet_end FROM user_settings WHERE user_id=$1`, uid).
		Scan(&d.ShowOnline, &d.ReadReceipts, &d.FriendRequests, &d.Units, &d.QuietStart, &d.QuietEnd)
	return d
}

type prefDTO struct {
	Category    string `json:"category"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Push        bool   `json:"push"`
	Email       bool   `json:"email"`
	CanPush     bool   `json:"can_push"`
	CanEmail    bool   `json:"can_email"`
}

var prefCatalog = []prefDTO{
	{Category: "safety", Title: "Safety alerts", Description: "SOS, crashes, check-ins and overdue journeys. Always allowed through quiet hours.", CanPush: true},
	{Category: "battery", Title: "Battery", Description: "When someone's battery runs low.", CanPush: true},
	{Category: "places", Title: "Places and meetups", Description: "Arrivals and departures, meetups.", CanPush: true},
	{Category: "driving", Title: "Driving", Description: "Drives starting and ending, fast driving, weekly reports.", CanPush: true},
	{Category: "messages", Title: "Messages", Description: "New messages and reactions.", CanPush: true},
	{Category: "social", Title: "Friends and feed", Description: "Friend requests, likes, comments and story reactions.", CanPush: true},
	{Category: "circle", Title: "Space activity", Description: "People joining, journeys, events, lists and pets.", CanPush: true},
	{Category: "reminders", Title: "Reminders", Description: "Upcoming events and other reminders.", CanPush: true},
	{Category: "digest", Title: "Weekly digest", Description: "A summary of your week with your spaces.", CanPush: true, CanEmail: true},
	{Category: "announcements", Title: "News and tips", Description: "Product news and helpful tips.", CanPush: true, CanEmail: true},
}

// emailCategory is where the email switch of a catalog row is stored.
func emailCategory(c string) string {
	if c == "announcements" {
		return mailTips
	}
	return c
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	rows, err := s.DB.Query(r.Context(), `SELECT category,push,email FROM notification_prefs WHERE user_id=$1`, me)
	if err != nil {
		return err
	}
	push, email := map[string]bool{}, map[string]bool{}
	for rows.Next() {
		var c string
		var p, e bool
		if rows.Scan(&c, &p, &e) == nil {
			push[c], email[c] = p, e
		}
	}
	rows.Close()
	prefs := make([]prefDTO, 0, len(prefCatalog))
	for _, p := range prefCatalog {
		p.Push, p.Email = true, true
		if v, ok := push[p.Category]; ok {
			p.Push = v
		}
		if v, ok := email[emailCategory(p.Category)]; ok {
			p.Email = v
		}
		prefs = append(prefs, p)
	}
	writeJSON(w, 200, map[string]any{"settings": s.loadSettings(r, me), "notifications": prefs})
	return nil
}

func (s *Server) patchSettings(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		ShowOnline     *bool   `json:"show_online"`
		ReadReceipts   *bool   `json:"read_receipts"`
		FriendRequests *string `json:"friend_requests"`
		Units          *string `json:"units"`
		QuietStart     *int16  `json:"quiet_start"`
		QuietEnd       *int16  `json:"quiet_end"`
		ClearQuiet     bool    `json:"clear_quiet"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.FriendRequests != nil && *in.FriendRequests != "everyone" && *in.FriendRequests != "circles" && *in.FriendRequests != "nobody" {
		return bad("friend_requests must be everyone, circles or nobody")
	}
	if in.Units != nil && *in.Units != "metric" && *in.Units != "imperial" {
		return bad("units must be metric or imperial")
	}
	for _, q := range []*int16{in.QuietStart, in.QuietEnd} {
		if q != nil && (*q < 0 || *q > 1439) {
			return bad("quiet hours are minutes after midnight, 0-1439")
		}
	}
	me := userID(r)
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO user_settings(user_id) VALUES($1) ON CONFLICT DO NOTHING`, me); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE user_settings SET
		show_online=COALESCE($2,show_online), read_receipts=COALESCE($3,read_receipts), friend_requests=COALESCE($4,friend_requests),
		units=COALESCE($5,units),
		quiet_start=CASE WHEN $8 THEN NULL ELSE COALESCE($6,quiet_start) END, quiet_end=CASE WHEN $8 THEN NULL ELSE COALESCE($7,quiet_end) END,
		updated_at=now() WHERE user_id=$1`, me, in.ShowOnline, in.ReadReceipts, in.FriendRequests, in.Units, in.QuietStart, in.QuietEnd, in.ClearQuiet); err != nil {
		return err
	}
	if in.ShowOnline != nil { // presence is cached for the sharing circles: let them know straight away
		if mates, err := s.sharingMates(r.Context(), me); err == nil {
			s.deliver(mates, &frame{T: "presence", U: &me, D: map[string]any{"online": *in.ShowOnline && s.Hub.Online(me), "at": time.Now().UTC()}}, nil, false)
		}
	}
	writeJSON(w, 200, s.loadSettings(r, me))
	return nil
}

func (s *Server) putNotificationPref(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Category string `json:"category"`
		Push     *bool  `json:"push"`
		Email    *bool  `json:"email"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	var found *prefDTO
	for i := range prefCatalog {
		if prefCatalog[i].Category == in.Category {
			found = &prefCatalog[i]
		}
	}
	if found == nil {
		return bad("unknown category")
	}
	me := userID(r)
	if in.Push != nil {
		if !found.CanPush {
			return bad("this category cannot be switched")
		}
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO notification_prefs(user_id,category,push) VALUES($1,$2,$3)
			ON CONFLICT (user_id,category) DO UPDATE SET push=EXCLUDED.push`, me, in.Category, *in.Push); err != nil {
			return err
		}
	}
	if in.Email != nil {
		if !found.CanEmail {
			return bad("this category has no email")
		}
		if _, err := s.DB.Exec(r.Context(), `INSERT INTO notification_prefs(user_id,category,email) VALUES($1,$2,$3)
			ON CONFLICT (user_id,category) DO UPDATE SET email=EXCLUDED.email`, me, emailCategory(in.Category), *in.Email); err != nil {
			return err
		}
	}
	w.WriteHeader(204)
	return nil
}

// putDeviceState records what the phone says about itself. A change of location permission tells the circles.
func (s *Server) putDeviceState(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		LocationPerm  string `json:"location_perm"`
		Precise       *bool  `json:"precise"`
		Notifications *bool  `json:"notifications"`
		BatterySaver  *bool  `json:"battery_saver"`
		Network       string `json:"network"`
		AppVersion    string `json:"app_version"`
		OS            string `json:"os"`
		Model         string `json:"model"`
		Timezone      string `json:"timezone"`
		Locale        string `json:"locale"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	switch in.LocationPerm {
	case "always", "while_using", "denied", "undetermined", "unknown":
	case "":
		in.LocationPerm = "unknown"
	default:
		return bad("invalid location_perm")
	}
	me := userID(r)
	if !s.allow("devstate:"+me.String(), 120, time.Hour) {
		return tooMany()
	}
	var prev string
	s.DB.QueryRow(r.Context(), `SELECT location_perm FROM device_state WHERE user_id=$1`, me).Scan(&prev)
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO device_state(user_id,location_perm,precise,notifications,battery_saver,network,app_version,os,model)
		VALUES($1,$2,COALESCE($3,true),COALESCE($4,true),COALESCE($5,false),$6,$7,$8,$9)
		ON CONFLICT (user_id) DO UPDATE SET location_perm=EXCLUDED.location_perm, precise=EXCLUDED.precise, notifications=EXCLUDED.notifications,
		  battery_saver=EXCLUDED.battery_saver, network=EXCLUDED.network, app_version=EXCLUDED.app_version, os=EXCLUDED.os, model=EXCLUDED.model, updated_at=now()`,
		me, in.LocationPerm, in.Precise, in.Notifications, in.BatterySaver, clip(in.Network, 16), clip(in.AppVersion, 24), clip(in.OS, 24), clip(in.Model, 40)); err != nil {
		return err
	}
	if in.Timezone != "" {
		if _, err := time.LoadLocation(in.Timezone); err == nil {
			s.DB.Exec(r.Context(), `UPDATE users SET timezone=$2 WHERE id=$1`, me, in.Timezone)
		}
	}
	if in.Locale != "" {
		s.DB.Exec(r.Context(), `UPDATE users SET locale=$2 WHERE id=$1`, me, clip(strings.ToLower(in.Locale), 12))
	}
	if in.AppVersion != "" {
		s.DB.Exec(r.Context(), `UPDATE devices SET app_version=$2, os=$3, model=$4 WHERE user_id=$1`, me, clip(in.AppVersion, 24), clip(in.OS, 24), clip(in.Model, 40))
	}
	s.locationPermChanged(r, me, prev, in.LocationPerm)
	w.WriteHeader(204)
	return nil
}

func permOn(p string) bool  { return p == "always" || p == "while_using" }
func permOff(p string) bool { return p == "denied" }

// locationPermChanged tells the circles when someone's phone stops (or resumes) sharing for a reason other than their own pause.
func (s *Server) locationPermChanged(r *http.Request, me uuid.UUID, prev, now string) {
	rc, cancel := rctx()
	defer cancel()
	switch {
	case permOff(now) && !permOff(prev) && prev != "":
		if ok, _ := s.Redis.SetNX(rc, "locoff:"+me.String(), 1, 6*time.Hour).Result(); ok {
			s.broadcastToSharingCircles(r.Context(), me, "location_off", nil, func(name, circle string) *pushNotice {
				return &pushNotice{Title: name, Body: "turned off location services, so you cannot see where they are", Thread: "locperm:" + me.String(),
					Data: map[string]string{"type": "location_off", "user_id": me.String(), "circle_id": circle}}
			})
		}
	case permOn(now) && permOff(prev):
		if s.Redis.Del(rc, "locoff:"+me.String()).Val() > 0 {
			s.broadcastToSharingCircles(r.Context(), me, "location_on", nil, func(name, circle string) *pushNotice {
				return &pushNotice{Title: name, Body: "is sharing their location again", Thread: "locperm:" + me.String(),
					Data: map[string]string{"type": "location_on", "user_id": me.String(), "circle_id": circle}}
			})
		}
	}
}

// bootstrap returns what the app needs at launch in one round trip.
func (s *Server) bootstrap(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	u, err := s.loadUser(r, me, true)
	if err != nil {
		return err
	}
	circles, err := s.circlesFor(r.Context(), me)
	if err != nil {
		return err
	}
	var unread, rooms, requests int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM notifications WHERE user_id=$1 AND NOT read`, me).Scan(&unread)
	s.DB.QueryRow(r.Context(), `SELECT count(DISTINCT m.room_id) FROM messages m JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$1
		WHERE m.id > rm.last_read_id AND m.sender_id<>$1 AND (m.expires_at IS NULL OR m.expires_at>now())`, me).Scan(&rooms)
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM circle_join_requests jr JOIN circle_members cm ON cm.circle_id=jr.circle_id AND cm.user_id=$1 AND cm.role='admin'`, me).Scan(&requests)
	badge := s.badges(r.Context(), []uuid.UUID{me})[me]
	flags := s.flagsFor(r.Context(), me, clip(r.Header.Get("X-Platform"), 16), clip(r.Header.Get("X-App-Version"), 24))
	var season *seasonDTO
	if flags["festival_themes"] {
		season = s.activeSeason(r.Context(), time.Now())
	}
	writeJSON(w, 200, map[string]any{
		"me": u, "circles": circles, "settings": s.loadSettings(r, me), "badge": badge,
		"unread_notifications": unread, "unread_rooms": rooms, "join_requests": requests,
		"server_time": time.Now().UTC(),
		"flags":       flags, "season": season, "config": s.appConfig(r.Context()),
	})
	return nil
}
