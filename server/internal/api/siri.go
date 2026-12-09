package api

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/auth"
	"within/server/internal/geo"
)

const siriTTL = 30 * 24 * time.Hour

// issueSiriToken gives the phone a narrow token that only the Siri endpoints accept, so a voice command can be
// answered without opening the app. It is revoked on sign-out and replaced by the next one.
func (s *Server) issueSiriToken(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	if !s.allow("siritok:"+me.String(), 20, time.Hour) {
		return tooMany()
	}
	s.DB.Exec(r.Context(), `UPDATE sessions SET revoked=true WHERE user_id=$1 AND scope='siri' AND NOT revoked`, me)
	sid := uuid.New()
	_, hash := auth.NewRefresh(sid)
	exp := time.Now().Add(siriTTL)
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO sessions(id,user_id,refresh_hash,device_name,expires_at,scope,ip,platform) VALUES($1,$2,$3,'Siri',$4,'siri',$5,'ios')`,
		sid, me, hash, exp, s.clientIP(r)); err != nil {
		return err
	}
	s.forgetUserSessions(r.Context(), me)
	tok, err := s.Tokens.Access(me, sid, siriTTL)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"token": tok, "expires_at": exp})
	return nil
}

func (s *Server) revokeSiriToken(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	s.DB.Exec(r.Context(), `UPDATE sessions SET revoked=true WHERE user_id=$1 AND scope='siri' AND NOT revoked`, me)
	s.forgetUserSessions(r.Context(), me)
	w.WriteHeader(204)
	return nil
}

func spokenTime(t time.Time, loc *time.Location) string { return t.In(loc).Format("3:04 PM") }

func (s *Server) userLocation(r *http.Request, uid uuid.UUID) *time.Location {
	var tz string
	s.DB.QueryRow(r.Context(), `SELECT timezone FROM users WHERE id=$1`, uid).Scan(&tz)
	if l, err := time.LoadLocation(tz); err == nil {
		return l
	}
	return time.UTC
}

// siriWhere answers "where is <person>?" in one sentence.
func (s *Server) siriWhere(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("siri:"+me.String(), 60, time.Minute) {
		return tooMany()
	}
	name := s.displayName(r.Context(), target)
	if ok, _ := s.canSeeLocation(r.Context(), me, target); !ok {
		writeJSON(w, 200, map[string]string{"text": "I can't see where " + name + " is. They may not share with you."})
		return nil
	}
	lat, lng, visible, err := s.visiblePosition(r.Context(), me, target)
	if err != nil {
		return err
	}
	if !visible {
		writeJSON(w, 200, map[string]string{"text": name + " is sharing only an approximate area right now."})
		return nil
	}
	var ts time.Time
	var speed float32
	var battery int16
	var charging bool
	var since *time.Time
	s.DB.QueryRow(r.Context(), `SELECT ts,speed,battery,charging,stay_since FROM last_location WHERE user_id=$1`, target).Scan(&ts, &speed, &battery, &charging, &since)
	loc := s.userLocation(r, me)
	text := name
	pl, _ := s.visiblePlaces(r.Context(), me, target)
	switch p := placeAt(pl, lat, lng); {
	case speed > 6:
		text += fmt.Sprintf(" is driving at about %d kilometres per hour", int(float64(speed)*3.6))
	case p != nil:
		text += " is at " + p.Name
		if since != nil {
			text += " since " + spokenTime(*since, loc)
		}
	default:
		text += " is near " + s.reverse(r.Context(), lat, lng).Name
	}
	text += "."
	if battery >= 0 {
		text += fmt.Sprintf(" Battery is at %d percent.", battery)
	}
	if time.Since(ts) > 30*time.Minute {
		text += " That was " + strings.TrimSuffix(durationWords(time.Since(ts)), " ") + " ago."
	}
	writeJSON(w, 200, map[string]string{"text": text})
	return nil
}

func durationWords(d time.Duration) string {
	switch {
	case d < time.Hour:
		return fmt.Sprintf("%d minutes", int(d.Minutes()))
	case d < 48*time.Hour:
		return fmt.Sprintf("%d hours", int(d.Hours()))
	}
	return fmt.Sprintf("%d days", int(d.Hours()/24))
}

// siriCheckIn tells every circle you are safe ("check in with Within").
func (s *Server) siriCheckIn(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	if !s.allow("siricheck:"+me.String(), 10, time.Hour) {
		return tooMany()
	}
	rows, err := s.DB.Query(r.Context(), `SELECT circle_id FROM circle_members WHERE user_id=$1`, me)
	if err != nil {
		return err
	}
	var circles []uuid.UUID
	for rows.Next() {
		var c uuid.UUID
		if rows.Scan(&c) == nil {
			circles = append(circles, c)
		}
	}
	rows.Close()
	if len(circles) == 0 {
		writeJSON(w, 200, map[string]string{"text": "You are not in a circle yet."})
		return nil
	}
	for _, c := range circles {
		s.postCheckIn(r, c, me)
	}
	writeJSON(w, 200, map[string]string{"text": fmt.Sprintf("Done. %d circle%s know you are safe.", len(circles), map[bool]string{true: "s", false: ""}[len(circles) > 1])})
	return nil
}

// siriETA answers "how long until <person> gets home?" with a traffic-adjusted estimate.
func (s *Server) siriETA(w http.ResponseWriter, r *http.Request) error {
	target, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("siri:"+me.String(), 60, time.Minute) {
		return tooMany()
	}
	name := s.displayName(r.Context(), target)
	lat, lng, visible, err := s.visiblePosition(r.Context(), me, target)
	if err != nil || !visible {
		writeJSON(w, 200, map[string]string{"text": "I can't see where " + name + " is right now."})
		return nil
	}
	want := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("to")))
	if want == "" {
		want = "home"
	}
	pl, _ := s.visiblePlaces(r.Context(), me, target)
	var dest *knownPlace
	for i := range pl {
		if strings.Contains(strings.ToLower(pl[i].Name), want) || pl[i].Icon == want {
			dest = &pl[i]
			break
		}
	}
	if dest == nil {
		writeJSON(w, 200, map[string]string{"text": "There is no place called " + want + " saved in your circle."})
		return nil
	}
	if geo.Haversine(lat, lng, dest.lat, dest.lng) <= dest.radius {
		writeJSON(w, 200, map[string]string{"text": name + " is already at " + dest.Name + "."})
		return nil
	}
	rt := s.route(r.Context(), lat, lng, dest.lat, dest.lng)
	writeJSON(w, 200, map[string]string{"text": fmt.Sprintf("%s is about %s from %s, %.1f kilometres away.", name, durationWords(time.Duration(rt.DurationS)*time.Second), dest.Name, rt.DistanceM/1000)})
	return nil
}
