package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

// The admin console needs a second proof after the password: a one-time code emailed to the administrator, or a security key or
// device passkey (Touch ID, Windows Hello, a hardware key). Passing either is remembered for the session for eight hours. The
// console itself can also sit at a secret address and be limited to certain networks. Everything is off until it is configured
// (ADMIN_MFA=on, ADMIN_PATH, ADMIN_IPS), so tests and development keep working.

const mfaTTL = 8 * time.Hour

// tryCounter adds one to a counter and makes sure it has an expiry, in one step: a counter can never be left without one, and
// the expiry is set once and not renewed by later tries.
var tryCounter = redis.NewScript(`
local n = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`)

func mfaKey(sid uuid.UUID) string { return "adm2:" + sid.String() }

func (s *Server) mfaDone(r *http.Request) bool {
	ctx, cancel := rctx()
	defer cancel()
	n, err := s.Redis.Exists(ctx, mfaKey(sessionID(r))).Result()
	return err == nil && n == 1
}

func (s *Server) markMFA(r *http.Request, how string) {
	ctx, cancel := rctx()
	defer cancel()
	s.Redis.Set(ctx, mfaKey(sessionID(r)), how, mfaTTL)
}

// adminLoose is an administrator who has signed in but may not have passed the second step yet: the second step's own endpoints.
func (s *Server) adminLoose(f handlerFunc) http.HandlerFunc {
	return s.authed(func(w http.ResponseWriter, r *http.Request) error {
		if !isAdmin(r) || !s.adminNetworkOK(r) {
			return forbidden()
		}
		return f(w, r)
	})
}

// adminNetworkOK applies the optional list of allowed networks (ADMIN_IPS, comma separated, addresses or CIDR ranges).
func (s *Server) adminNetworkOK(r *http.Request) bool {
	if len(s.AdminNets) == 0 {
		return true
	}
	ip := net.ParseIP(s.clientIP(r))
	if ip == nil {
		return false
	}
	for _, n := range s.AdminNets {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// ParseAdminNets reads ADMIN_IPS: "203.0.113.7, 198.51.100.0/24".
func ParseAdminNets(list string) []*net.IPNet {
	var out []*net.IPNet
	for _, p := range strings.Split(list, ",") {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if !strings.Contains(p, "/") {
			if strings.Contains(p, ":") {
				p += "/128"
			} else {
				p += "/32"
			}
		}
		if _, n, err := net.ParseCIDR(p); err == nil {
			out = append(out, n)
		}
	}
	return out
}

func (s *Server) mfaStatus(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT encode(id,'hex'), name, created_at, last_used_at FROM admin_credentials WHERE user_id=$1 ORDER BY created_at`, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	type key struct {
		ID      string     `json:"id"`
		Name    string     `json:"name"`
		Created time.Time  `json:"created_at"`
		Used    *time.Time `json:"last_used_at"`
	}
	keys := []key{}
	for rows.Next() {
		var k key
		if err := rows.Scan(&k.ID, &k.Name, &k.Created, &k.Used); err != nil {
			return err
		}
		keys = append(keys, k)
	}
	writeJSON(w, 200, map[string]any{"required": s.AdminMFA, "done": !s.AdminMFA || s.mfaDone(r), "keys": keys, "keys_supported": s.webauthn() != nil})
	return rows.Err()
}

// ---- emailed code ----

func codeHash(sid uuid.UUID, code string) string {
	h := sha256.Sum256([]byte(sid.String() + ":" + code))
	return hex.EncodeToString(h[:])
}

// hasKeys says whether this administrator has registered a security key. Once they have, an emailed code is no longer accepted
// as the second step: a mailbox that is broken into must not be enough to open the console.
func (s *Server) hasKeys(ctx context.Context, user uuid.UUID) (bool, error) {
	var n int
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FROM admin_credentials WHERE user_id=$1`, user).Scan(&n); err != nil {
		return false, err
	}
	return n > 0, nil
}

// emailCodeAllowed applies the two rules for the emailed code: the person has no security key yet, and the address the code
// goes to is one of the administrator addresses set in the server's own settings (so changing the email on an account cannot
// redirect a code).
func (s *Server) emailCodeAllowed(ctx context.Context, user uuid.UUID, email string) error {
	has, err := s.hasKeys(ctx, user)
	if err != nil {
		return &httpErr{503, "try again in a moment"} // if it cannot be checked, no code is sent
	}
	if has {
		return &httpErr{403, "use your security key: emailed codes are switched off once a key is added"}
	}
	if len(s.AdminEmails) > 0 {
		ok := false
		for _, a := range s.AdminEmails {
			if strings.EqualFold(strings.TrimSpace(a), email) {
				ok = true
			}
		}
		if !ok {
			return &httpErr{403, "this address is not one of the administrator addresses in the server settings"}
		}
	}
	return nil
}

func (s *Server) mfaEmailSend(w http.ResponseWriter, r *http.Request) error {
	sid, me := sessionID(r), userID(r)
	if !s.allow("adm2send:"+me.String(), 5, 10*time.Minute) {
		return tooMany()
	}
	var email string
	if err := s.DB.QueryRow(r.Context(), `SELECT email FROM users WHERE id=$1`, me).Scan(&email); err != nil {
		return err
	}
	if err := s.emailCodeAllowed(r.Context(), me, email); err != nil {
		return err
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return err
	}
	code := fmt.Sprintf("%06d", n.Int64())
	ctx, cancel := rctx()
	defer cancel()
	// (the count of wrong tries is not reset by asking for a new code)
	if err := s.Redis.Set(ctx, "adm2c:"+sid.String(), codeHash(sid, code), 10*time.Minute).Err(); err != nil {
		return err
	}
	s.sendMail(r.Context(), &me, email, "admin_code", mailAccount, map[string]any{"Code": code}, 0)
	w.WriteHeader(204)
	return nil
}

func (s *Server) mfaEmailVerify(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Code string `json:"code"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	sid, who := sessionID(r), userID(r)
	ctx, cancel := rctx()
	defer cancel()
	has, herr := s.hasKeys(ctx, who)
	if herr != nil {
		return &httpErr{503, "try again in a moment"}
	}
	if has {
		return &httpErr{403, "use your security key: emailed codes are switched off once a key is added"}
	}
	// Wrong tries are limited twice: five for this session (so a stolen session cannot guess for long), and, as a slower cap that
	// does not renew itself, twenty an hour for the person (so guessing across many sessions is stopped too). If a counter cannot
	// be kept, nothing is accepted.
	count := func(key string, ttl time.Duration) (int64, error) {
		return tryCounter.Run(ctx, s.Redis, []string{key}, int(ttl.Seconds())).Int64()
	}
	ses, err1 := count("adm2try:"+sid.String(), 10*time.Minute)
	usr, err2 := count("adm2user:"+who.String(), time.Hour)
	if err1 != nil || err2 != nil {
		return &httpErr{503, "try again in a moment"}
	}
	if ses > 5 || usr > 20 {
		s.Redis.Del(ctx, "adm2c:"+sid.String())
		return tooMany()
	}
	want, gerr := s.Redis.Get(ctx, "adm2c:"+sid.String()).Result()
	code := strings.TrimSpace(in.Code)
	if gerr != nil || subtle.ConstantTimeCompare([]byte(want), []byte(codeHash(sid, code))) != 1 {
		s.audit(r, nil, "admin_mfa_failed", map[string]any{"how": "email"})
		return &httpErr{401, "that code is not right"}
	}
	s.Redis.Del(ctx, "adm2c:"+sid.String(), "adm2try:"+sid.String(), "adm2user:"+who.String())
	s.markMFA(r, "email")
	me := userID(r)
	s.audit(r, &me, "admin_mfa_ok", map[string]any{"how": "email"})
	w.WriteHeader(204)
	return nil
}

// ---- security keys ----

func (s *Server) webauthn() *webauthn.WebAuthn {
	u, err := url.Parse(s.PublicURL)
	if err != nil || u.Host == "" || u.Scheme != "https" {
		return nil
	}
	wa, err := webauthn.New(&webauthn.Config{RPDisplayName: "Within admin", RPID: u.Hostname(), RPOrigins: []string{u.Scheme + "://" + u.Host}})
	if err != nil {
		return nil
	}
	return wa
}

type waUser struct {
	id    uuid.UUID
	name  string
	creds []webauthn.Credential
}

func (u waUser) WebAuthnID() []byte                         { return u.id[:] }
func (u waUser) WebAuthnName() string                       { return u.name }
func (u waUser) WebAuthnDisplayName() string                { return u.name }
func (u waUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

func (s *Server) loadWAUser(ctx context.Context, id uuid.UUID) (waUser, error) {
	u := waUser{id: id}
	if err := s.DB.QueryRow(ctx, `SELECT email FROM users WHERE id=$1`, id).Scan(&u.name); err != nil {
		return u, err
	}
	rows, err := s.DB.Query(ctx, `SELECT credential FROM admin_credentials WHERE user_id=$1`, id)
	if err != nil {
		return u, err
	}
	defer rows.Close()
	for rows.Next() {
		var raw []byte
		var c webauthn.Credential
		if rows.Scan(&raw) == nil && json.Unmarshal(raw, &c) == nil {
			u.creds = append(u.creds, c)
		}
	}
	return u, rows.Err()
}

func (s *Server) waSave(ctx context.Context, user uuid.UUID, kind string, v any) {
	b, _ := json.Marshal(v)
	s.Redis.Set(ctx, "wa:"+kind+":"+user.String(), b, 5*time.Minute)
}

func (s *Server) waTake(ctx context.Context, user uuid.UUID, kind string) (*webauthn.SessionData, bool) {
	b, err := s.Redis.GetDel(ctx, "wa:"+kind+":"+user.String()).Bytes()
	if err != nil {
		return nil, false
	}
	var sd webauthn.SessionData
	return &sd, json.Unmarshal(b, &sd) == nil
}

// A new key can only be added by someone who has already passed the second step (the emailed code the first time).
func (s *Server) mfaKeyBegin(w http.ResponseWriter, r *http.Request) error {
	wa := s.webauthn()
	if wa == nil {
		return &httpErr{501, "security keys need the console on its https address"}
	}
	if !s.mfaDone(r) {
		return &httpErr{403, "mfa_required"} // adding or removing a key needs a proof in this session, switched on or not
	}
	me := userID(r)
	u, err := s.loadWAUser(r.Context(), me)
	if err != nil {
		return err
	}
	opts, sd, err := wa.BeginRegistration(u)
	if err != nil {
		return err
	}
	ctx, cancel := rctx()
	defer cancel()
	s.waSave(ctx, me, "reg", sd)
	writeJSON(w, 200, opts)
	return nil
}

func (s *Server) mfaKeyFinish(w http.ResponseWriter, r *http.Request) error {
	wa := s.webauthn()
	if wa == nil {
		return &httpErr{501, "security keys need the console on its https address"}
	}
	if !s.mfaDone(r) {
		return &httpErr{403, "mfa_required"} // adding or removing a key needs a proof in this session, switched on or not
	}
	me := userID(r)
	ctx, cancel := rctx()
	defer cancel()
	sd, ok := s.waTake(ctx, me, "reg")
	if !ok {
		return bad("start again")
	}
	u, err := s.loadWAUser(r.Context(), me)
	if err != nil {
		return err
	}
	cred, err := wa.FinishRegistration(u, *sd, r)
	if err != nil {
		return bad("the key could not be added")
	}
	raw, _ := json.Marshal(cred)
	name := clip(r.URL.Query().Get("name"), 40)
	if name == "" {
		name = "Security key"
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO admin_credentials(id,user_id,name,credential) VALUES($1,$2,$3,$4)`, cred.ID, me, name, raw); err != nil {
		return err
	}
	s.audit(r, &me, "admin_key_added", map[string]any{"name": name})
	var email string
	if s.DB.QueryRow(r.Context(), `SELECT email FROM users WHERE id=$1`, me).Scan(&email) == nil {
		s.sendMail(r.Context(), &me, email, "admin_key_added", mailAccount, map[string]any{"Name": name}, 0)
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) mfaKeyLoginBegin(w http.ResponseWriter, r *http.Request) error {
	wa := s.webauthn()
	if wa == nil {
		return &httpErr{501, "security keys need the console on its https address"}
	}
	me := userID(r)
	u, err := s.loadWAUser(r.Context(), me)
	if err != nil {
		return err
	}
	if len(u.creds) == 0 {
		return &httpErr{404, "no security key is set up"}
	}
	opts, sd, err := wa.BeginLogin(u)
	if err != nil {
		return err
	}
	ctx, cancel := rctx()
	defer cancel()
	s.waSave(ctx, me, "login", sd)
	writeJSON(w, 200, opts)
	return nil
}

func (s *Server) mfaKeyLoginFinish(w http.ResponseWriter, r *http.Request) error {
	wa := s.webauthn()
	if wa == nil {
		return &httpErr{501, "security keys need the console on its https address"}
	}
	me := userID(r)
	ctx, cancel := rctx()
	defer cancel()
	sd, ok := s.waTake(ctx, me, "login")
	if !ok {
		return bad("start again")
	}
	u, err := s.loadWAUser(r.Context(), me)
	if err != nil {
		return err
	}
	cred, err := wa.FinishLogin(u, *sd, r)
	if err != nil {
		s.audit(r, &me, "admin_mfa_failed", map[string]any{"how": "key"})
		return &httpErr{401, "that key was not accepted"}
	}
	raw, _ := json.Marshal(cred)
	s.DB.Exec(r.Context(), `UPDATE admin_credentials SET credential=$3, last_used_at=now() WHERE id=$1 AND user_id=$2`, cred.ID, me, raw)
	s.markMFA(r, "key")
	s.audit(r, &me, "admin_mfa_ok", map[string]any{"how": "key"})
	w.WriteHeader(204)
	return nil
}

func (s *Server) mfaKeyDelete(w http.ResponseWriter, r *http.Request) error {
	if !s.mfaDone(r) {
		return &httpErr{403, "mfa_required"} // adding or removing a key needs a proof in this session, switched on or not
	}
	id, err := hex.DecodeString(r.PathValue("id"))
	if err != nil {
		return bad("bad id")
	}
	me := userID(r)
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM admin_credentials WHERE id=$1 AND user_id=$2`, id, me); err != nil {
		return err
	}
	s.audit(r, &me, "admin_key_removed", nil)
	w.WriteHeader(204)
	return nil
}
