package api

import (
	"bytes"
	"context"
	"net"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"within/server/internal/auth"
)

const (
	accessTTL  = 15 * time.Minute
	refreshTTL = 90 * 24 * time.Hour
)

var usernameRe = regexp.MustCompile(`^[a-z0-9_.]{3,24}$`)

type userDTO struct {
	ID           uuid.UUID `json:"id"`
	Email        string    `json:"email,omitempty"`
	Username     string    `json:"username"`
	DisplayName  string    `json:"display_name"`
	Bio          string    `json:"bio"`
	Status       string    `json:"status"`
	AvatarKey    *string   `json:"avatar_key"`
	Discoverable *bool     `json:"discoverable,omitempty"`
	Phone        string    `json:"phone,omitempty"` // only to yourself and your circle members
}

type authResp struct {
	AccessToken  string  `json:"access_token"`
	RefreshToken string  `json:"refresh_token"`
	ExpiresIn    int     `json:"expires_in"`
	User         userDTO `json:"user"`
}

// clientIP returns the caller's address. Behind exactly one trusted proxy (CloudFront) the rightmost
// X-Forwarded-For entry is the one that proxy appended; anything to its left is client-controlled.
func (s *Server) clientIP(r *http.Request) string {
	if s.TrustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			return strings.TrimSpace(parts[len(parts)-1])
		}
	}
	h, _, _ := net.SplitHostPort(r.RemoteAddr)
	return h
}

func (s *Server) newSession(ctx context.Context, u userDTO, device string) (authResp, error) {
	sid := uuid.New()
	refresh, hash := auth.NewRefresh(sid)
	if _, err := s.DB.Exec(ctx,
		`INSERT INTO sessions(id,user_id,refresh_hash,device_name,expires_at) VALUES($1,$2,$3,$4,$5)`,
		sid, u.ID, hash, clip(device, 80), time.Now().Add(refreshTTL)); err != nil {
		return authResp{}, err
	}
	access, err := s.Tokens.Access(u.ID, sid, accessTTL)
	if err != nil {
		return authResp{}, err
	}
	return authResp{AccessToken: access, RefreshToken: refresh, ExpiresIn: int(accessTTL.Seconds()), User: u}, nil
}

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func (s *Server) register(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email, Password, Username, DisplayName string
		DeviceName                             string
	}
	var raw struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		DeviceName  string `json:"device_name"`
	}
	if err := decode(w, r, &raw); err != nil {
		return err
	}
	in.Email, in.Password, in.Username, in.DisplayName, in.DeviceName =
		strings.ToLower(strings.TrimSpace(raw.Email)), raw.Password, strings.ToLower(strings.TrimSpace(raw.Username)),
		clip(raw.DisplayName, 60), raw.DeviceName
	regLimit := s.RegLimitPerHour
	if regLimit <= 0 {
		regLimit = 10
	}
	if !s.allow("reg:"+s.clientIP(r), regLimit, time.Hour) {
		return tooMany()
	}
	if _, err := mail.ParseAddress(in.Email); err != nil || len(in.Email) > 254 {
		return bad("invalid email")
	}
	if len(in.Password) < 8 || len(in.Password) > 128 {
		return bad("password must be 8-128 characters")
	}
	if !usernameRe.MatchString(in.Username) {
		return bad("username must be 3-24 chars: a-z, 0-9, _ or .")
	}
	if in.DisplayName == "" {
		in.DisplayName = in.Username
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		return err
	}
	u := userDTO{ID: uuid.New(), Email: in.Email, Username: in.Username, DisplayName: in.DisplayName}
	_, err = s.DB.Exec(r.Context(),
		`INSERT INTO users(id,email,password_hash,username,display_name) VALUES($1,$2,$3,$4,$5)`,
		u.ID, u.Email, hash, u.Username, u.DisplayName)
	if err != nil {
		if pe, ok := err.(*pgconn.PgError); ok && pe.Code == "23505" {
			if strings.Contains(pe.ConstraintName, "username") {
				return conflict("username is taken")
			}
			return conflict("email is already registered")
		}
		return err
	}
	resp, err := s.newSession(r.Context(), u, in.DeviceName)
	if err != nil {
		return err
	}
	s.audit(r, &u.ID, "register", nil)
	writeJSON(w, 201, resp)
	return nil
}

// dummyHash lets login spend the same time whether or not the email exists.
var dummyHash, _ = auth.HashPassword("not-a-real-password")

func (s *Server) login(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Email      string `json:"email"`
		Password   string `json:"password"`
		DeviceName string `json:"device_name"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if !s.allow("login:"+s.clientIP(r), 30, 10*time.Minute) || !s.allow("loginu:"+email, 10, 10*time.Minute) {
		return tooMany()
	}
	var u userDTO
	var hash string
	err := s.DB.QueryRow(r.Context(),
		`SELECT id,email,username,display_name,bio,status,avatar_key,password_hash FROM users WHERE email=$1`, email).
		Scan(&u.ID, &u.Email, &u.Username, &u.DisplayName, &u.Bio, &u.Status, &u.AvatarKey, &hash)
	if err != nil {
		auth.CheckPassword(in.Password, dummyHash)
		return &httpErr{401, "invalid email or password"}
	}
	if !auth.CheckPassword(in.Password, hash) {
		s.audit(r, &u.ID, "login_failed", nil)
		return &httpErr{401, "invalid email or password"}
	}
	resp, err := s.newSession(r.Context(), u, in.DeviceName)
	if err != nil {
		return err
	}
	writeJSON(w, 200, resp)
	return nil
}

// refresh rotates the refresh token. Presenting an already-rotated token means it leaked: revoke the session.
func (s *Server) refresh(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		RefreshToken string `json:"refresh_token"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	sid, err := auth.SessionFromRefresh(in.RefreshToken)
	if err != nil {
		return unauthorized()
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	var uid uuid.UUID
	var cur, prev []byte
	var revoked bool
	var exp time.Time
	err = tx.QueryRow(r.Context(),
		`SELECT user_id,refresh_hash,prev_hash,revoked,expires_at FROM sessions WHERE id=$1 FOR UPDATE`, sid).
		Scan(&uid, &cur, &prev, &revoked, &exp)
	if err != nil || revoked || time.Now().After(exp) {
		return unauthorized()
	}
	got := auth.HashRefresh(in.RefreshToken)
	if prev != nil && bytes.Equal(got, prev) {
		tx.Exec(r.Context(), `UPDATE sessions SET revoked=true WHERE id=$1`, sid)
		tx.Commit(r.Context())
		s.forgetSession(sid)
		return unauthorized()
	}
	if !bytes.Equal(got, cur) {
		return unauthorized()
	}
	newTok, newHash := auth.NewRefresh(sid)
	if _, err := tx.Exec(r.Context(),
		`UPDATE sessions SET refresh_hash=$2, prev_hash=$3, last_used_at=now(), expires_at=$4 WHERE id=$1`,
		sid, newHash, cur, time.Now().Add(refreshTTL)); err != nil {
		return err
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	access, err := s.Tokens.Access(uid, sid, accessTTL)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"access_token": access, "refresh_token": newTok, "expires_in": int(accessTTL.Seconds())})
	return nil
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) error {
	sid := sessionID(r)
	s.DB.Exec(r.Context(), `UPDATE sessions SET revoked=true WHERE id=$1`, sid)
	s.forgetSession(sid)
	w.WriteHeader(204)
	return nil
}

func (s *Server) listSessions(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(),
		`SELECT id,device_name,created_at,last_used_at FROM sessions WHERE user_id=$1 AND NOT revoked AND expires_at>now() ORDER BY last_used_at DESC`, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	type row struct {
		ID         uuid.UUID `json:"id"`
		DeviceName string    `json:"device_name"`
		CreatedAt  time.Time `json:"created_at"`
		LastUsedAt time.Time `json:"last_used_at"`
		Current    bool      `json:"current"`
	}
	out := []row{}
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.ID, &x.DeviceName, &x.CreatedAt, &x.LastUsedAt); err != nil {
			return err
		}
		x.Current = x.ID == sessionID(r)
		out = append(out, x)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) revokeSession(w http.ResponseWriter, r *http.Request) error {
	sid, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		return bad("bad session id")
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE sessions SET revoked=true WHERE id=$1 AND user_id=$2`, sid, userID(r))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	s.forgetSession(sid)
	w.WriteHeader(204)
	return nil
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Old string `json:"old_password"`
		New string `json:"new_password"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if len(in.New) < 8 || len(in.New) > 128 {
		return bad("password must be 8-128 characters")
	}
	if !s.allow("pw:"+userID(r).String(), 10, time.Hour) {
		return tooMany()
	}
	var hash string
	if err := s.DB.QueryRow(r.Context(), `SELECT password_hash FROM users WHERE id=$1`, userID(r)).Scan(&hash); err != nil {
		return err
	}
	if !auth.CheckPassword(in.Old, hash) {
		return &httpErr{403, "current password is incorrect"}
	}
	nh, err := auth.HashPassword(in.New)
	if err != nil {
		return err
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	if _, err := tx.Exec(r.Context(), `UPDATE users SET password_hash=$2 WHERE id=$1`, userID(r), nh); err != nil {
		return err
	}
	// Sign out every other device.
	rows, err := tx.Query(r.Context(),
		`UPDATE sessions SET revoked=true WHERE user_id=$1 AND id<>$2 AND NOT revoked RETURNING id`, userID(r), sessionID(r))
	if err != nil {
		return err
	}
	var revoked []uuid.UUID
	for rows.Next() {
		var id uuid.UUID
		rows.Scan(&id)
		revoked = append(revoked, id)
	}
	rows.Close()
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	for _, id := range revoked {
		s.forgetSession(id)
	}
	uid := userID(r)
	s.audit(r, &uid, "password_changed", nil)
	w.WriteHeader(204)
	return nil
}
