package api

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log/slog"
	"math/big"
	"net/http"
	netmail "net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"within/server/internal/auth"
)

const (
	codeTTL         = 15 * time.Minute
	maxCodeAttempts = 5
	deletionGrace   = 7 * 24 * time.Hour
)

// ---- one-time email codes ----

func newCode() string {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		panic(err)
	}
	return fmt.Sprintf("%06d", n.Int64())
}

func (s *Server) codeHash(email, purpose, code string) []byte {
	m := hmac.New(sha256.New, s.Tokens.Secret)
	m.Write([]byte(email + "|" + purpose + "|" + code))
	return m.Sum(nil)
}

// issueCode makes a fresh 6-digit code for an address and purpose, cancelling any older one.
func (s *Server) issueCode(ctx context.Context, uid *uuid.UUID, email, purpose, target string) (string, error) {
	code := newCode()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	keep := 0 // how many earlier codes stay usable
	if purpose == "signin" {
		keep = 2
	}
	if _, err := tx.Exec(ctx, `UPDATE email_codes SET used_at=now() WHERE email=$1 AND purpose=$2 AND used_at IS NULL
		AND id NOT IN (SELECT id FROM email_codes WHERE email=$1 AND purpose=$2 AND used_at IS NULL ORDER BY id DESC LIMIT $3)`, email, purpose, keep); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO email_codes(user_id,email,purpose,code_hash,target,expires_at) VALUES($1,$2,$3,$4,$5,$6)`,
		uid, email, purpose, s.codeHash(email, purpose, code), target, time.Now().Add(codeTTL)); err != nil {
		return "", err
	}
	return code, tx.Commit(ctx)
}

// consumeCode checks a code once. A wrong guess counts against every code still usable, so keeping a few alive gives no
// extra tries; a code that has used its tries is ignored, so a freshly sent one still works.
func (s *Server) consumeCode(ctx context.Context, email, purpose, code string) (uid *uuid.UUID, target string, err error) {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return nil, "", err
	}
	defer tx.Rollback(ctx)
	rows, err := tx.Query(ctx, `SELECT id,user_id,code_hash,target,attempts FROM email_codes
		WHERE email=$1 AND purpose=$2 AND used_at IS NULL AND expires_at>now() ORDER BY id DESC FOR UPDATE`, email, purpose)
	if err != nil {
		return nil, "", err
	}
	want := s.codeHash(email, purpose, strings.TrimSpace(code))
	var live, spent int
	var match bool
	for rows.Next() {
		var id int64
		var owner *uuid.UUID
		var hash []byte
		var to string
		var attempts int
		if err := rows.Scan(&id, &owner, &hash, &to, &attempts); err != nil {
			rows.Close()
			return nil, "", err
		}
		if attempts >= maxCodeAttempts {
			spent++
			continue
		}
		live++
		if hmac.Equal(hash, want) {
			match, uid, target = true, owner, to
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	switch {
	case live == 0 && spent > 0:
		return nil, "", tooMany()
	case live == 0:
		return nil, "", bad("that code has expired, ask for a new one")
	case !match:
		if _, err := tx.Exec(ctx, `UPDATE email_codes SET attempts=attempts+1 WHERE email=$1 AND purpose=$2 AND used_at IS NULL`, email, purpose); err != nil {
			return nil, "", err
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, "", err
		}
		return nil, "", bad("incorrect code")
	}
	if _, err := tx.Exec(ctx, `UPDATE email_codes SET used_at=now() WHERE email=$1 AND purpose=$2 AND used_at IS NULL`, email, purpose); err != nil {
		return nil, "", err
	}
	return uid, target, tx.Commit(ctx)
}

func normEmail(e string) (string, bool) {
	e = strings.ToLower(strings.TrimSpace(e))
	a, err := netmail.ParseAddress(e)
	if err != nil || len(e) > 254 || a.Address != e {
		return "", false
	}
	return e, true
}

// maybeGrantAdmin makes configured administrators admins once their address is verified.
func (s *Server) maybeGrantAdmin(ctx context.Context, email string) {
	allowed := false
	for _, a := range s.AdminEmails {
		if strings.EqualFold(a, email) {
			allowed = true
		}
	}
	if !allowed {
		var n int
		s.DB.QueryRow(ctx, `SELECT count(*) FROM admin_grants WHERE email=lower($1)`, email).Scan(&n)
		allowed = n > 0
	}
	if !allowed {
		return
	}
	tag, err := s.DB.Exec(ctx, `UPDATE users SET is_admin=true WHERE lower(email)=lower($1) AND email_verified AND NOT is_admin`, email)
	if err == nil && tag.RowsAffected() > 0 {
		var uid uuid.UUID
		if s.DB.QueryRow(ctx, `SELECT id FROM users WHERE lower(email)=lower($1)`, email).Scan(&uid) == nil {
			s.forgetUserSessions(ctx, uid)
			s.audit2(ctx, &uid, "admin_granted", map[string]any{"via": "settings"})
		}
		s.DB.Exec(ctx, `DELETE FROM admin_grants WHERE email=lower($1)`, email) // an invitation is used once
	}
}

// audit2 records an event without an HTTP request (background jobs, admin tools).
func (s *Server) audit2(ctx context.Context, uid *uuid.UUID, kind string, data map[string]any) {
	b, _ := json.Marshal(data)
	s.DB.Exec(ctx, `INSERT INTO audit_log(user_id,kind,data) VALUES($1,$2,$3)`, uid, kind, b)
}

// ---- email verification ----

func (s *Server) sendVerification(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	if !s.allow("verify:"+me.String(), 5, time.Hour) {
		return tooMany()
	}
	var email string
	var verified bool
	if err := s.DB.QueryRow(r.Context(), `SELECT email,email_verified FROM users WHERE id=$1`, me).Scan(&email, &verified); err != nil {
		return err
	}
	if verified {
		return conflict("your email is already verified")
	}
	code, err := s.issueCode(r.Context(), &me, email, "verify", "")
	if err != nil {
		return err
	}
	s.sendMailToUser(r.Context(), me, "verify", mailAccount, map[string]any{"Code": code})
	w.WriteHeader(204)
	return nil
}

func (s *Server) verifyEmail(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Code string `json:"code"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	var email string
	if err := s.DB.QueryRow(r.Context(), `SELECT email FROM users WHERE id=$1`, me).Scan(&email); err != nil {
		return err
	}
	uid, _, err := s.consumeCode(r.Context(), email, "verify", in.Code)
	if err != nil {
		return err
	}
	if uid == nil || *uid != me {
		return bad("incorrect code")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE users SET email_verified=true WHERE id=$1`, me); err != nil {
		return err
	}
	s.audit(r, &me, "email_verified", nil)
	s.welcomeOnce(r.Context(), me)
	s.maybeGrantAdmin(r.Context(), email)
	return s.me(w, r)
}

// ---- forgot / reset password ----

func (s *Server) forgotPassword(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email string `json:"email"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	email, ok := normEmail(in.Email)
	if !ok {
		return bad("invalid email")
	}
	if !s.allow("forgot:"+s.clientIP(r), 10, time.Hour) || !s.allow("forgotu:"+email, 3, time.Hour) {
		return tooMany()
	}
	var uid uuid.UUID
	var suspended bool
	if err := s.DB.QueryRow(r.Context(), `SELECT id, suspended_at IS NOT NULL FROM users WHERE email=$1`, email).Scan(&uid, &suspended); err == nil && !suspended {
		if code, err := s.issueCode(r.Context(), &uid, email, "reset", ""); err == nil {
			s.sendMailToUser(r.Context(), uid, "reset", mailAccount, map[string]any{"Code": code})
		}
	}
	// The answer never reveals whether the address has an account.
	writeJSON(w, 202, map[string]bool{"sent": true})
	return nil
}

func (s *Server) resetPassword(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email, Code string
		NewPassword string `json:"new_password"`
	}
	var raw struct {
		Email       string `json:"email"`
		Code        string `json:"code"`
		NewPassword string `json:"new_password"`
	}
	if err := decode(w, r, &raw); err != nil {
		return err
	}
	in.Email, in.Code, in.NewPassword = raw.Email, raw.Code, raw.NewPassword
	email, ok := normEmail(in.Email)
	if !ok {
		return bad("invalid email")
	}
	if len(in.NewPassword) < 8 || len(in.NewPassword) > 128 {
		return bad("password must be 8-128 characters")
	}
	if !s.allow("reset:"+s.clientIP(r), 20, time.Hour) {
		return tooMany()
	}
	uid, _, err := s.consumeCode(r.Context(), email, "reset", in.Code)
	if err != nil {
		return err
	}
	if uid == nil {
		return bad("incorrect code")
	}
	hash, err := auth.HashPassword(in.NewPassword)
	if err != nil {
		return err
	}
	// The code proves the person controls the mailbox, so the address counts as verified too.
	if _, err := s.DB.Exec(r.Context(), `UPDATE users SET password_hash=$2, email_verified=true WHERE id=$1`, *uid, hash); err != nil {
		return err
	}
	s.DB.Exec(r.Context(), `UPDATE sessions SET revoked=true WHERE user_id=$1 AND NOT revoked`, *uid)
	s.forgetUserSessions(r.Context(), *uid)
	s.audit(r, uid, "password_reset", nil)
	s.sendMailToUser(r.Context(), *uid, "password_changed", mailAccount, nil)
	s.maybeGrantAdmin(r.Context(), email)
	w.WriteHeader(204)
	return nil
}

// ---- change email ----

func (s *Server) requestEmailChange(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		NewEmail string `json:"new_email"`
		Password string `json:"password"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	email, ok := normEmail(in.NewEmail)
	if !ok {
		return bad("invalid email")
	}
	if !s.allow("emailchg:"+me.String(), 5, time.Hour) {
		return tooMany()
	}
	var hash string
	var google bool
	if err := s.DB.QueryRow(r.Context(), `SELECT password_hash, google_sub IS NOT NULL FROM users WHERE id=$1`, me).Scan(&hash, &google); err != nil {
		return err
	}
	if hash == "!" {
		return bad("your email is managed by Google sign-in; set a password first to change it")
	}
	if !auth.CheckPassword(in.Password, hash) {
		return &httpErr{403, "password is incorrect"}
	}
	var taken bool
	s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM users WHERE email=$1)`, email).Scan(&taken)
	if taken {
		return conflict("that email is already registered")
	}
	code, err := s.issueCode(r.Context(), &me, email, "email_change", email)
	if err != nil {
		return err
	}
	var name string
	s.DB.QueryRow(r.Context(), `SELECT display_name FROM users WHERE id=$1`, me).Scan(&name)
	s.sendMail(r.Context(), &me, email, "email_change", mailAccount, map[string]any{"Code": code, "Email": email, "Name": name}, 0)
	w.WriteHeader(204)
	return nil
}

func (s *Server) confirmEmailChange(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		NewEmail string `json:"new_email"`
		Code     string `json:"code"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	email, ok := normEmail(in.NewEmail)
	if !ok {
		return bad("invalid email")
	}
	uid, target, err := s.consumeCode(r.Context(), email, "email_change", in.Code)
	if err != nil {
		return err
	}
	if uid == nil || *uid != me || target != email {
		return bad("incorrect code")
	}
	var old string
	if err := s.DB.QueryRow(r.Context(), `SELECT email FROM users WHERE id=$1`, me).Scan(&old); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE users SET email=$2, email_verified=true WHERE id=$1`, me, email); err != nil {
		if pe, ok := err.(*pgconn.PgError); ok && pe.Code == "23505" {
			return conflict("that email is already registered")
		}
		return err
	}
	s.audit(r, &me, "email_changed", map[string]any{"from": old, "to": email})
	s.sendMail(r.Context(), &me, old, "email_changed", mailAccount, map[string]any{"NewEmail": email}, 0)
	s.maybeGrantAdmin(r.Context(), email)
	return s.me(w, r)
}

// ---- Google account link ----

func (s *Server) linkGoogle(w http.ResponseWriter, r *http.Request) error {
	if s.Google == nil || len(s.Google.Audiences) == 0 {
		return &httpErr{503, "google sign-in is not configured"}
	}
	var in struct {
		IDToken  string `json:"id_token"`
		Password string `json:"password"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("glink:"+me.String(), 5, time.Hour) {
		return tooMany()
	}
	// A stolen session must not be able to attach someone else's Google account as a permanent way back in.
	var hash string
	if err := s.DB.QueryRow(r.Context(), `SELECT password_hash FROM users WHERE id=$1`, me).Scan(&hash); err != nil {
		return err
	}
	if hash == "!" || !auth.CheckPassword(in.Password, hash) {
		return &httpErr{403, "enter your password to link a Google account"}
	}
	gc, err := s.Google.Verify(r.Context(), in.IDToken)
	if err != nil {
		return &httpErr{401, err.Error()}
	}
	// only a proved account may gain another way in: otherwise whoever set it up could keep access after the owner arrives
	if s.VerifySignups {
		var verified bool
		if err := s.DB.QueryRow(r.Context(), `SELECT email_verified FROM users WHERE id=$1`, me).Scan(&verified); err != nil {
			return err
		}
		if !verified {
			return conflict("confirm your email before linking Google")
		}
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE users SET google_sub=$2 WHERE id=$1`, me, gc.Sub); err != nil {
		if pe, ok := err.(*pgconn.PgError); ok && pe.Code == "23505" {
			return conflict("that Google account is already linked to another Within account")
		}
		return err
	}
	s.audit(r, &me, "google_linked", map[string]any{"google_email": gc.Email})
	s.sendMailToUser(r.Context(), me, "google_linked", mailAccount, map[string]any{"GoogleEmail": gc.Email})
	return s.me(w, r)
}

func (s *Server) unlinkGoogle(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	tag, err := s.DB.Exec(r.Context(), `UPDATE users SET google_sub=NULL WHERE id=$1 AND password_hash <> '!'`, me)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return bad("set a password first, so you can still sign in")
	}
	s.audit(r, &me, "google_unlinked", nil)
	return s.me(w, r)
}

// ---- delete account (7-day grace) ----

// confirmIdentity checks the password (or a fresh Google token for accounts without one).
func (s *Server) confirmIdentity(ctx context.Context, uid uuid.UUID, password, idToken string) error {
	var hash string
	var sub *string
	if err := s.DB.QueryRow(ctx, `SELECT password_hash, google_sub FROM users WHERE id=$1`, uid).Scan(&hash, &sub); err != nil {
		return err
	}
	if hash != "!" {
		if !auth.CheckPassword(password, hash) {
			return &httpErr{403, "password is incorrect"}
		}
		return nil
	}
	if s.Google == nil || sub == nil || idToken == "" {
		return &httpErr{403, "confirm with Google to continue"}
	}
	gc, err := s.Google.Verify(ctx, idToken)
	if err != nil || gc.Sub != *sub {
		return &httpErr{403, "confirm with the Google account you signed up with"}
	}
	return nil
}

func (s *Server) deleteMe(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Password string `json:"password"`
		IDToken  string `json:"id_token"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("delme:"+me.String(), 5, time.Hour) {
		return tooMany()
	}
	if err := s.confirmIdentity(r.Context(), me, in.Password, in.IDToken); err != nil {
		return err
	}
	due, err := s.scheduleDeletion(r.Context(), me, sessionID(r), false)
	if err != nil {
		return err
	}
	s.audit(r, &me, "deletion_scheduled", map[string]any{"due": due})
	writeJSON(w, 202, map[string]any{"deletion_due_at": due})
	return nil
}

// scheduleDeletion hides the account right away and sets the hard-delete date seven days out.
// keep is the session that may still restore the account (uuid.Nil keeps none).
func (s *Server) scheduleDeletion(ctx context.Context, uid, keep uuid.UUID, byAdmin bool) (time.Time, error) {
	var due time.Time
	err := s.DB.QueryRow(ctx, `UPDATE users SET deletion_requested_at=COALESCE(deletion_requested_at,now()),
		deletion_due_at=COALESCE(deletion_due_at, now()+$2::interval),
		discoverable_before_deletion=CASE WHEN deletion_due_at IS NULL THEN discoverable ELSE discoverable_before_deletion END,
		deletion_by_admin = deletion_by_admin OR $3, discoverable=false WHERE id=$1 RETURNING deletion_due_at`,
		uid, fmt.Sprintf("%d seconds", int(deletionGrace.Seconds())), byAdmin).Scan(&due)
	if err != nil {
		return due, err
	}
	var circles []uuid.UUID
	if rows, err := s.DB.Query(ctx, `UPDATE circle_members SET sharing=false, sharing_resume_at=NULL WHERE user_id=$1 RETURNING circle_id`, uid); err == nil {
		for rows.Next() {
			var c uuid.UUID
			if rows.Scan(&c) == nil {
				circles = append(circles, c)
			}
		}
		rows.Close()
	}
	s.DB.Exec(ctx, `DELETE FROM devices WHERE user_id=$1`, uid)
	s.DB.Exec(ctx, `DELETE FROM activity_tokens WHERE user_id=$1`, uid)
	s.DB.Exec(ctx, `UPDATE journeys SET ended_at=now() WHERE user_id=$1 AND ended_at IS NULL`, uid)
	s.DB.Exec(ctx, `UPDATE share_links SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, uid)
	s.DB.Exec(ctx, `UPDATE sessions SET revoked=true WHERE user_id=$1 AND id<>$2 AND NOT revoked`, uid, keep)
	s.forgetUserSessions(ctx, uid)
	for _, c := range circles {
		s.invalidateCircle(ctx, c, uid)
	}
	s.sendMailToUser(ctx, uid, "deletion_scheduled", mailAccount, map[string]any{"DueDate": due.Format("2 January 2006")})
	return due, nil
}

func (s *Server) restoreMe(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	var byAdmin bool
	s.DB.QueryRow(r.Context(), `SELECT deletion_by_admin FROM users WHERE id=$1`, me).Scan(&byAdmin)
	if byAdmin {
		return &httpErr{403, "this deletion was started by the Within team: contact support to restore the account"}
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE users SET deletion_requested_at=NULL, deletion_due_at=NULL,
		discoverable=COALESCE(discoverable_before_deletion, discoverable), discoverable_before_deletion=NULL WHERE id=$1 AND deletion_due_at IS NOT NULL`, me)
	if err != nil {
		return err
	}
	if tag.RowsAffected() > 0 {
		s.DB.Exec(r.Context(), `DELETE FROM sent_markers WHERE user_id=$1 AND kind='deletion_reminder'`, me)
		s.forgetUserSessions(r.Context(), me)
		s.audit(r, &me, "deletion_cancelled", nil)
		s.sendMailToUser(r.Context(), me, "deletion_cancelled", mailAccount, nil)
	}
	return s.me(w, r)
}

// PurgeUser permanently deletes an account: hands its circles over, removes its files from S3, then the rows.
func (s *Server) PurgeUser(ctx context.Context, uid uuid.UUID) error {
	var email, name string
	if err := s.DB.QueryRow(ctx, `SELECT email, display_name FROM users WHERE id=$1`, uid).Scan(&email, &name); err != nil {
		return err
	}
	rows, err := s.DB.Query(ctx, `SELECT circle_id FROM circle_members WHERE user_id=$1`, uid)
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
	for _, c := range circles {
		if err := s.leaveCircle(ctx, c, uid); err != nil {
			return err
		}
	}
	files := 0
	for _, p := range []string{"avatar", "chat", "snap", "post", "story"} {
		n, err := s.Media.DeletePrefix(ctx, p+"/"+uid.String()+"/")
		if err != nil {
			return fmt.Errorf("delete %s files: %w", p, err)
		}
		files += n
	}
	if _, err := s.DB.Exec(ctx, `DELETE FROM users WHERE id=$1`, uid); err != nil {
		return err
	}
	rc, cancel := rctx()
	s.Redis.Del(rc, "pin:"+uid.String(), "gf:"+uid.String(), "mgen:"+uid.String(), "drv:"+uid.String())
	cancel()
	s.audit2(ctx, nil, "account_purged", map[string]any{"user": uid, "files": files, "circles": len(circles)})
	s.sendMail(ctx, nil, email, "deletion_complete", mailAccount, map[string]any{"Name": name}, 0)
	slog.Info("account purged", "user", uid, "files", files)
	return nil
}

// ---- export my data ----

func (s *Server) exportMe(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	if !s.allow("export:"+me.String(), 3, 24*time.Hour) {
		return tooMany()
	}
	ctx := r.Context()
	out := map[string]any{"exported_at": time.Now().UTC(), "format": "within-export-v1"}
	if u, err := s.loadUser(r, me, true); err == nil {
		out["profile"] = u
	}
	collect := func(name, q string, args ...any) {
		rows, err := s.DB.Query(ctx, `SELECT COALESCE(json_agg(t), '[]'::json) FROM (`+q+`) t`, args...)
		if err != nil {
			out[name] = []any{}
			slog.Warn("export section failed", "section", name, "err", err)
			return
		}
		defer rows.Close()
		var raw json.RawMessage
		if rows.Next() && rows.Scan(&raw) == nil {
			out[name] = raw
		}
	}
	collect("settings", `SELECT show_online,read_receipts,friend_requests,units,quiet_start,quiet_end FROM user_settings WHERE user_id=$1`, me)
	collect("notification_preferences", `SELECT category,push,email FROM notification_prefs WHERE user_id=$1`, me)
	collect("circles", `SELECT c.id,c.name,c.kind,cm.role,cm.sharing,cm.joined_at FROM circle_members cm JOIN circles c ON c.id=cm.circle_id WHERE cm.user_id=$1`, me)
	collect("places_created", `SELECT id,circle_id,name,lat,lng,radius,icon,created_at FROM places WHERE created_by=$1`, me)
	collect("location_history", `SELECT ts,lat,lng,accuracy,speed,heading,battery,charging,activity FROM locations WHERE user_id=$1 ORDER BY ts DESC LIMIT 200000`, me)
	collect("posts", `SELECT id,caption,media_keys,visibility,created_at FROM posts WHERE author_id=$1 ORDER BY id DESC LIMIT 5000`, me)
	collect("comments", `SELECT id,post_id,body,created_at FROM post_comments WHERE author_id=$1 ORDER BY id DESC LIMIT 5000`, me)
	collect("messages_sent", `SELECT id,room_id,body,kind,created_at FROM messages WHERE sender_id=$1 ORDER BY id DESC LIMIT 20000`, me)
	collect("friends", `SELECT CASE WHEN user_a=$1 THEN user_b ELSE user_a END AS friend_id,status,created_at FROM friendships WHERE user_a=$1 OR user_b=$1`, me)
	collect("emergency_contacts", `SELECT name,phone FROM emergency_contacts WHERE user_id=$1`, me)
	collect("devices", `SELECT platform,app_version,os,model,updated_at FROM devices WHERE user_id=$1`, me)
	collect("sessions", `SELECT device_name,platform,ip,created_at,last_used_at,revoked FROM sessions WHERE user_id=$1 ORDER BY created_at DESC`, me)
	collect("blocked_users", `SELECT blocked_id,created_at FROM blocks WHERE blocker_id=$1`, me)
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", `attachment; filename="within-export.json"`)
	w.WriteHeader(200)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	s.audit(r, &me, "data_exported", nil)
	return enc.Encode(out)
}
