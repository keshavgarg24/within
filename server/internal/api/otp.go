package api

import (
	"context"
	"crypto/hmac"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"within/server/internal/auth"
)

// Email codes. With VerifySignups on (whenever email is configured):
//   - signing up creates nothing until the code sent to the address is typed in,
//   - an older account whose address was never confirmed is asked for a code before it gets a session,
// and anyone can sign in with a code instead of a password.

const signupTTL = 30 * time.Minute

type pendingResp struct {
	Verify   bool       `json:"verify"`
	Email    string     `json:"email"`
	SignupID *uuid.UUID `json:"signup_id,omitempty"`
}

// beginSignup stores the sign-up and emails its code.
func (s *Server) beginSignup(w http.ResponseWriter, r *http.Request, email, username, displayName, hash string) error {
	ctx := r.Context()
	var emailTaken, nameTaken bool
	if err := s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE email=$1), EXISTS(SELECT 1 FROM users WHERE lower(username)=$2)`, email, username).Scan(&emailTaken, &nameTaken); err != nil {
		return err
	}
	if emailTaken {
		return conflict("email is already registered")
	}
	if nameTaken {
		return conflict("username is taken")
	}
	if !s.allow("code:"+email, 5, time.Hour) {
		return tooMany()
	}
	id, code := uuid.New(), newCode()
	if _, err := s.DB.Exec(ctx, `DELETE FROM pending_signups WHERE expires_at<now()`); err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO pending_signups(id,email,username,display_name,password_hash,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)`,
		id, email, username, displayName, hash, s.codeHash(id.String(), "signup", code), time.Now().Add(signupTTL)); err != nil {
		return err
	}
	s.sendMail(ctx, nil, email, "signup_code", mailAccount, map[string]any{"Code": code, "Name": displayName, "Email": email}, 0)
	writeJSON(w, 202, pendingResp{Verify: true, Email: email, SignupID: &id})
	return nil
}

func (s *Server) resendSignup(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		SignupID uuid.UUID `json:"signup_id"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	var email, name string
	if err := s.DB.QueryRow(r.Context(), `SELECT email,display_name FROM pending_signups WHERE id=$1 AND expires_at>now()`, in.SignupID).Scan(&email, &name); err != nil {
		return bad("that sign-up has expired, start again")
	}
	if !s.allow("code:"+email, 5, time.Hour) || !s.allow("codeip:"+s.clientIP(r), 20, time.Hour) {
		return tooMany()
	}
	code := newCode()
	if _, err := s.DB.Exec(r.Context(), `UPDATE pending_signups SET code_hash=$2, attempts=0 WHERE id=$1`, in.SignupID, s.codeHash(in.SignupID.String(), "signup", code)); err != nil {
		return err
	}
	s.sendMail(r.Context(), nil, email, "signup_code", mailAccount, map[string]any{"Code": code, "Name": name, "Email": email}, 0)
	w.WriteHeader(204)
	return nil
}

// verifySignup creates the account once the code is right.
func (s *Server) verifySignup(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		SignupID   uuid.UUID `json:"signup_id"`
		Code       string    `json:"code"`
		DeviceName string    `json:"device_name"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if !s.allow("codetry:"+s.clientIP(r), 30, 10*time.Minute) {
		return tooMany()
	}
	ctx := r.Context()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var email, username, name, hash string
	var want []byte
	var attempts int
	err = tx.QueryRow(ctx, `SELECT email,username,display_name,password_hash,code_hash,attempts FROM pending_signups WHERE id=$1 AND expires_at>now() FOR UPDATE`, in.SignupID).
		Scan(&email, &username, &name, &hash, &want, &attempts)
	if err == pgx.ErrNoRows {
		return bad("that code has expired, start again")
	}
	if err != nil {
		return err
	}
	if attempts >= maxCodeAttempts {
		return tooMany()
	}
	if !hmac.Equal(want, s.codeHash(in.SignupID.String(), "signup", strings.TrimSpace(in.Code))) {
		tx.Exec(ctx, `UPDATE pending_signups SET attempts=attempts+1 WHERE id=$1`, in.SignupID)
		tx.Commit(ctx)
		return bad("incorrect code")
	}
	u := userDTO{ID: uuid.New(), Email: email, Username: username, DisplayName: name}
	if _, err := tx.Exec(ctx, `INSERT INTO users(id,email,password_hash,username,display_name,email_verified) VALUES($1,$2,$3,$4,$5,true)`, u.ID, email, hash, username, name); err != nil {
		if pe, ok := err.(*pgconn.PgError); ok && pe.Code == "23505" {
			if strings.Contains(pe.ConstraintName, "username") {
				return conflict("username is taken, go back and choose another")
			}
			return conflict("email is already registered")
		}
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM pending_signups WHERE email=$1`, email); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	resp, err := s.newSession(r, u, in.DeviceName)
	if err != nil {
		return err
	}
	s.audit(r, &u.ID, "register", nil)
	s.welcomeOnce(ctx, u.ID)
	s.maybeGrantAdmin(ctx, email)
	resp.User = s.selfOrZero(r, u.ID, resp.User)
	resp.Created = true
	writeJSON(w, 201, resp)
	return nil
}

// allowCode limits how often codes are mailed. The tight limit is per address and caller, so a stranger asking for
// someone's codes runs out long before the owner does; the wider one stops an inbox being flooded.
func (s *Server) allowCode(r *http.Request, email string) bool {
	ip := s.clientIP(r)
	return s.allow("codeip:"+ip, 20, time.Hour) && s.allow("code:"+email+"|"+ip, 5, time.Hour) && s.allow("codeall:"+email, 8, time.Hour)
}

// sendSignInCode emails a code to an existing account. The answer never says whether there is one.
func (s *Server) sendSignInCode(w http.ResponseWriter, r *http.Request) error {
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
	if !s.allowCode(r, email) {
		return tooMany()
	}
	s.mailSignInCode(r.Context(), email, "signin_code")
	writeJSON(w, 202, map[string]bool{"sent": true})
	return nil
}

func (s *Server) mailSignInCode(ctx context.Context, email, template string) {
	var uid uuid.UUID
	var suspended bool
	err := s.DB.QueryRow(ctx, `SELECT id, suspended_at IS NOT NULL FROM users WHERE email=$1`, email).Scan(&uid, &suspended)
	if err == pgx.ErrNoRows && template == "signin_code" {
		// only the owner of the inbox learns there is no account, so nothing is given away on screen
		s.sendMail(ctx, nil, email, "no_account", mailAccount, map[string]any{"Email": email}, 0)
		return
	}
	if err != nil || suspended {
		return
	}
	if code, err := s.issueCode(ctx, &uid, email, "signin", ""); err == nil {
		s.sendMailToUser(ctx, uid, template, mailAccount, map[string]any{"Code": code})
	}
}

// signInWithCode exchanges an emailed code for a session.
func (s *Server) signInWithCode(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email      string `json:"email"`
		Code       string `json:"code"`
		Password   string `json:"password"` // sent when the code follows a password sign-in
		DeviceName string `json:"device_name"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	email, ok := normEmail(in.Email)
	if !ok {
		return bad("invalid email")
	}
	ctx := r.Context()
	// The tight limits count per caller, so a stranger cannot use up the owner's tries. The wide daily one per address
	// is what still keeps a six-digit code out of reach of many machines guessing slowly.
	ip := s.clientIP(r)
	if !s.allow("codetry:"+ip, 30, 10*time.Minute) || !s.allow("codetryu:"+email+"|"+ip, 10, 10*time.Minute) || !s.allow("codeday:"+email+"|"+ip, 20, 24*time.Hour) || !s.allow("codedayall:"+email, 200, 24*time.Hour) {
		return tooMany()
	}
	uid, _, err := s.consumeCode(ctx, email, "signin", in.Code)
	if err != nil {
		return err
	}
	if uid == nil {
		return bad("incorrect code")
	}
	var u userDTO
	var hash string
	var suspended, verified bool
	if err := s.DB.QueryRow(ctx, `SELECT id,email,username,display_name,bio,status,avatar_key,password_hash,suspended_at IS NOT NULL,email_verified FROM users WHERE id=$1 AND email=$2`, *uid, email).
		Scan(&u.ID, &u.Email, &u.Username, &u.DisplayName, &u.Bio, &u.Status, &u.AvatarKey, &hash, &suspended, &verified); err != nil {
		return bad("incorrect code")
	}
	if suspended {
		return &httpErr{403, "account_suspended"}
	}
	if !verified {
		// Whoever created this account never proved the address. Unless the person at the inbox also knows the
		// password, every other way in is removed (password, linked Google, pending email change) and every session
		// ends, so a stranger who signed up with this address is locked out completely.
		if in.Password == "" || !auth.CheckPassword(in.Password, hash) {
			if err := s.reclaim(ctx, u.ID); err != nil {
				return err
			}
			s.forgetUserSessions(ctx, u.ID)
		}
		if _, err := s.DB.Exec(ctx, `UPDATE users SET email_verified=true WHERE id=$1`, u.ID); err != nil {
			return err
		}
		s.welcomeOnce(ctx, u.ID)
		s.maybeGrantAdmin(ctx, email)
	}
	s.alertNewDevice(r, u, in.DeviceName)
	resp, err := s.newSession(r, u, in.DeviceName)
	if err != nil {
		return err
	}
	s.audit(r, &u.ID, "login_code", nil)
	resp.User = s.selfOrZero(r, u.ID, resp.User)
	writeJSON(w, 200, resp)
	return nil
}

// welcomeOnce sends the welcome email the first time an address is proved, and lines up the follow-up.
func (s *Server) welcomeOnce(ctx context.Context, uid uuid.UUID) {
	tag, err := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,'welcome','') ON CONFLICT DO NOTHING`, uid)
	if err != nil || tag.RowsAffected() != 1 {
		return
	}
	s.sendMailToUser(ctx, uid, "welcome", mailAccount, nil)
	var email, name string
	if s.DB.QueryRow(ctx, `SELECT email,display_name FROM users WHERE id=$1`, uid).Scan(&email, &name) == nil {
		s.sendMail(ctx, &uid, email, "tips", mailTips, map[string]any{"Name": name}, 4*24*time.Hour)
	}
}

func (s *Server) reclaim(ctx context.Context, uid uuid.UUID) error {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, q := range []string{
		`UPDATE users SET password_hash='!', google_sub=NULL WHERE id=$1`,
		`UPDATE sessions SET revoked=true WHERE user_id=$1`,
		`UPDATE email_codes SET used_at=now() WHERE user_id=$1 AND purpose<>'signin' AND used_at IS NULL`,
	} {
		if _, err := tx.Exec(ctx, q, uid); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}
