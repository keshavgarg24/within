package api

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/google/uuid"
)

// privacyDefaults lists every audience setting a person can change and what it is when they have not.
var privacyDefaults = map[string]string{
	"online":              "everyone",
	"last_seen":           "everyone",
	"profile_photo":       "everyone",
	"about":               "everyone",
	"read_receipts":       "everyone",
	"delivered_receipts":  "everyone",
	"typing":              "everyone",
	"recording":           "everyone",
	"voice_played":        "everyone",
	"message_me":          "contacts",
	"call_me":             "contacts",
	"add_to_groups":       "contacts",
	"forward_my_messages": "everyone",
	"copy_my_messages":    "everyone",
	"save_my_media":       "everyone",
}

// chatPrefDefaults are the personal switches that are not about a particular audience.
var chatPrefDefaults = map[string]any{
	"notification_content":    "full", // full | name | hidden
	"mentions_override_mute":  true,
	"keep_archived":           true,  // archived chats stay archived when something new arrives
	"read_on_reply":           false, // send read receipts only once you reply
	"silence_unknown_callers": false,
	"link_previews":           true,
	"auto_download":           true,
}

const maxPrivacyPeople = 500

// privacySQL is the same decision as allowedFor, as an expression for queries that read many rows at once:
// whether `owner` shares `key` with `viewer`. def is the SQL for the audience when no rule is stored.
func privacySQL(owner, viewer, key, def string) string {
	rule := `(SELECT p.audience FROM privacy_rules p WHERE p.user_id=` + owner + ` AND p.key='` + key + `')`
	people := `(SELECT p.people FROM privacy_rules p WHERE p.user_id=` + owner + ` AND p.key='` + key + `')::uuid[]`
	return `COALESCE((SELECT o.allow FROM privacy_overrides o WHERE o.user_id=` + owner + ` AND o.other_id=` + viewer + ` AND o.key='` + key + `'),
		CASE COALESCE(` + rule + `, ` + def + `)
			WHEN 'everyone' THEN true WHEN 'contacts' THEN ` + connectedSQL(owner, viewer) + `
			WHEN 'only' THEN ` + viewer + ` = ANY(` + people + `)
			WHEN 'except' THEN NOT (` + viewer + ` = ANY(` + people + `))
			ELSE false END)`
}

// allowedFor reports, for each viewer, whether owner lets them have the thing named by key. A per-person exception
// wins over the rule; a block in either direction wins over everything.
func (s *Server) allowedFor(ctx context.Context, owner uuid.UUID, key string, viewers []uuid.UUID) map[uuid.UUID]bool {
	out := map[uuid.UUID]bool{}
	if len(viewers) == 0 {
		return out
	}
	def := privacyDefaults[key]
	rows, err := s.DB.Query(ctx, `SELECT v,
		NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=v) OR (b.blocker_id=v AND b.blocked_id=$1))
		AND COALESCE(o.allow, CASE COALESCE(r.audience,
				-- the two switches that predate this table still count until a rule replaces them
				CASE WHEN $2='online' AND us.show_online IS FALSE THEN 'nobody'
				     WHEN $2='read_receipts' AND us.read_receipts IS FALSE THEN 'nobody' ELSE $4 END)
			WHEN 'everyone' THEN true
			WHEN 'contacts' THEN `+connectedSQL("$1::uuid", "v")+`
			WHEN 'only'     THEN v = ANY(r.people)
			WHEN 'except'   THEN NOT (v = ANY(r.people))
			ELSE false END)
		FROM unnest($3::uuid[]) AS v
		LEFT JOIN privacy_rules r ON r.user_id=$1 AND r.key=$2
		LEFT JOIN privacy_overrides o ON o.user_id=$1 AND o.other_id=v AND o.key=$2
		LEFT JOIN user_settings us ON us.user_id=$1`, owner, key, ids(viewers), def)
	if err != nil {
		return out // fail closed
	}
	defer rows.Close()
	for rows.Next() {
		var v uuid.UUID
		var ok bool
		if rows.Scan(&v, &ok) == nil {
			out[v] = ok || v == owner
		}
	}
	return out
}

func (s *Server) allows(ctx context.Context, owner, viewer uuid.UUID, key string) bool {
	return owner == viewer || s.allowedFor(ctx, owner, key, []uuid.UUID{viewer})[viewer]
}

// permitted filters viewers down to those owner shares `key` with.
func (s *Server) permitted(ctx context.Context, owner uuid.UUID, key string, viewers []uuid.UUID) []uuid.UUID {
	ok := s.allowedFor(ctx, owner, key, viewers)
	out := make([]uuid.UUID, 0, len(viewers))
	for _, v := range viewers {
		if ok[v] || v == owner {
			out = append(out, v)
		}
	}
	return out
}

func (s *Server) chatPrefs(ctx context.Context, uid uuid.UUID) map[string]any {
	out := map[string]any{}
	for k, v := range chatPrefDefaults {
		out[k] = v
	}
	var raw []byte
	if s.DB.QueryRow(ctx, `SELECT chat_prefs FROM user_settings WHERE user_id=$1`, uid).Scan(&raw) == nil {
		var set map[string]any
		if json.Unmarshal(raw, &set) == nil {
			for k, v := range set {
				if _, known := chatPrefDefaults[k]; known {
					out[k] = v
				}
			}
		}
	}
	return out
}

type privacyRuleDTO struct {
	Audience string      `json:"audience"`
	People   []uuid.UUID `json:"people"`
}

func (s *Server) getPrivacy(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	rules := map[string]privacyRuleDTO{}
	for k, d := range privacyDefaults {
		rules[k] = privacyRuleDTO{Audience: d, People: []uuid.UUID{}}
	}
	var online, receipts bool = true, true
	s.DB.QueryRow(r.Context(), `SELECT show_online, read_receipts FROM user_settings WHERE user_id=$1`, me).Scan(&online, &receipts)
	if !online {
		rules["online"] = privacyRuleDTO{Audience: "nobody", People: []uuid.UUID{}}
	}
	if !receipts {
		rules["read_receipts"] = privacyRuleDTO{Audience: "nobody", People: []uuid.UUID{}}
	}
	rows, err := s.DB.Query(r.Context(), `SELECT key,audience,people::text[] FROM privacy_rules WHERE user_id=$1`, me)
	if err != nil {
		return err
	}
	for rows.Next() {
		var k, a string
		var people []string
		if err := rows.Scan(&k, &a, &people); err != nil {
			rows.Close()
			return err
		}
		rules[k] = privacyRuleDTO{Audience: a, People: parseIDs(people)}
	}
	rows.Close()
	overrides := map[uuid.UUID]map[string]bool{}
	or, err := s.DB.Query(r.Context(), `SELECT other_id,key,allow FROM privacy_overrides WHERE user_id=$1`, me)
	if err != nil {
		return err
	}
	defer or.Close()
	for or.Next() {
		var o uuid.UUID
		var k string
		var allow bool
		if err := or.Scan(&o, &k, &allow); err != nil {
			return err
		}
		if overrides[o] == nil {
			overrides[o] = map[string]bool{}
		}
		overrides[o][k] = allow
	}
	writeJSON(w, 200, map[string]any{"rules": rules, "overrides": overrides, "prefs": s.chatPrefs(r.Context(), me)})
	return nil
}

func (s *Server) putPrivacyRule(w http.ResponseWriter, r *http.Request) error {
	key := r.PathValue("key")
	if _, ok := privacyDefaults[key]; !ok {
		return notFound()
	}
	var in privacyRuleDTO
	if err := decode(w, r, &in); err != nil {
		return err
	}
	switch in.Audience {
	case "everyone", "contacts", "nobody":
		in.People = nil
	case "only", "except":
	default:
		return bad("audience must be everyone, contacts, only, except or nobody")
	}
	if len(in.People) > maxPrivacyPeople {
		return bad("too many people")
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO privacy_rules(user_id,key,audience,people) VALUES($1,$2,$3,$4::uuid[])
		ON CONFLICT (user_id,key) DO UPDATE SET audience=$3, people=$4::uuid[]`, userID(r), key, in.Audience, ids(in.People)); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// putPrivacyPerson sets or clears exceptions for one person: true allows, false denies, null follows the rule.
func (s *Server) putPrivacyPerson(w http.ResponseWriter, r *http.Request) error {
	other, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Overrides map[string]*bool `json:"overrides"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	for k, v := range in.Overrides {
		if _, ok := privacyDefaults[k]; !ok {
			return bad("unknown setting " + clip(k, 40))
		}
		var err error
		if v == nil {
			_, err = s.DB.Exec(r.Context(), `DELETE FROM privacy_overrides WHERE user_id=$1 AND other_id=$2 AND key=$3`, me, other, k)
		} else {
			_, err = s.DB.Exec(r.Context(), `INSERT INTO privacy_overrides(user_id,other_id,key,allow)
				SELECT $1,id,$3,$4 FROM users WHERE id=$2
				ON CONFLICT (user_id,other_id,key) DO UPDATE SET allow=$4`, me, other, k, *v)
		}
		if err != nil {
			return err
		}
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) putChatPrefs(w http.ResponseWriter, r *http.Request) error {
	var in map[string]any
	if err := decode(w, r, &in); err != nil {
		return err
	}
	for k, v := range in {
		def, ok := chatPrefDefaults[k]
		if !ok {
			return bad("unknown preference " + clip(k, 40))
		}
		switch def.(type) {
		case bool:
			if _, ok := v.(bool); !ok {
				return bad(k + " must be true or false")
			}
		default:
			if x, _ := v.(string); x != "full" && x != "name" && x != "hidden" {
				return bad("notification_content must be full, name or hidden")
			}
		}
	}
	b, err := json.Marshal(in)
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO user_settings(user_id,chat_prefs) VALUES($1,$2::jsonb)
		ON CONFLICT (user_id) DO UPDATE SET chat_prefs=user_settings.chat_prefs || $2::jsonb`, userID(r), string(b)); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// userPresence returns what the person lets the caller know about when they were last around.
func (s *Server) userPresence(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	me := userID(r)
	var linked bool
	if err := s.DB.QueryRow(r.Context(), `SELECT `+connectedSQL("$1::uuid", "$2::uuid")+`
		OR EXISTS(SELECT 1 FROM room_members a JOIN room_members b ON a.room_id=b.room_id WHERE a.user_id=$1 AND b.user_id=$2)`, me, id).Scan(&linked); err != nil {
		return err
	}
	if !linked {
		return notFound()
	}
	out := map[string]any{"online": false, "last_seen": nil}
	if s.allows(r.Context(), id, me, "online") {
		out["online"] = s.foregroundMap([]uuid.UUID{id})[id]
	}
	if s.allows(r.Context(), id, me, "last_seen") {
		var at *time.Time
		s.DB.QueryRow(r.Context(), `SELECT last_seen_at FROM users WHERE id=$1`, id).Scan(&at)
		out["last_seen"] = at
	}
	writeJSON(w, 200, out)
	return nil
}

func parseIDs(in []string) []uuid.UUID {
	out := make([]uuid.UUID, 0, len(in))
	for _, x := range in {
		if u, err := uuid.Parse(x); err == nil {
			out = append(out, u)
		}
	}
	return out
}
