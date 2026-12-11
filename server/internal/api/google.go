package api

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const googleJWKS = "https://www.googleapis.com/oauth2/v3/certs"

// Google verifies Google ID tokens (Sign in with Google) against Google's published signing keys.
type Google struct {
	Audiences map[string]bool // accepted OAuth client IDs (iOS, Android, web)
	JWKSURL   string
	Client    *http.Client

	mu      sync.Mutex
	keys    map[string]*rsa.PublicKey
	fetched time.Time
}

func NewGoogle(clientIDs []string) *Google {
	a := map[string]bool{}
	for _, id := range clientIDs {
		if id = strings.TrimSpace(id); id != "" {
			a[id] = true
		}
	}
	return &Google{Audiences: a, JWKSURL: googleJWKS, Client: &http.Client{Timeout: 5 * time.Second}}
}

type googleClaims struct {
	Sub, Email, Name string
	EmailVerified    bool
}

func (g *Google) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if k, ok := g.keys[kid]; ok && time.Since(g.fetched) < time.Hour {
		return k, nil
	}
	if time.Since(g.fetched) < time.Minute && g.keys != nil { // do not hammer Google on unknown kids
		return nil, errors.New("unknown signing key")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.JWKSURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := g.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var set struct {
		Keys []struct{ Kid, Kty, N, E string } `json:"keys"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(resp.Body).Decode(&set) != nil {
		return nil, errors.New("could not fetch Google keys")
	}
	keys := map[string]*rsa.PublicKey{}
	for _, k := range set.Keys {
		if k.Kty != "RSA" {
			continue
		}
		n, err1 := base64.RawURLEncoding.DecodeString(k.N)
		e, err2 := base64.RawURLEncoding.DecodeString(k.E)
		if err1 != nil || err2 != nil {
			continue
		}
		keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(new(big.Int).SetBytes(e).Int64())}
	}
	g.keys, g.fetched = keys, time.Now()
	if k, ok := keys[kid]; ok {
		return k, nil
	}
	return nil, errors.New("unknown signing key")
}

// Verify checks signature, issuer, audience, expiry and that Google verified the email.
func (g *Google) Verify(ctx context.Context, idToken string) (googleClaims, error) {
	var out googleClaims
	if len(g.Audiences) == 0 {
		return out, errors.New("google sign-in is not configured")
	}
	claims := jwt.MapClaims{}
	_, err := jwt.ParseWithClaims(idToken, claims, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		return g.key(ctx, kid)
	}, jwt.WithValidMethods([]string{"RS256"}), jwt.WithExpirationRequired(), jwt.WithLeeway(30*time.Second))
	if err != nil {
		return out, errors.New("invalid Google token")
	}
	if iss, _ := claims["iss"].(string); iss != "https://accounts.google.com" && iss != "accounts.google.com" {
		return out, errors.New("invalid Google token")
	}
	aud, _ := claims["aud"].(string)
	if !g.Audiences[aud] {
		return out, errors.New("invalid Google token")
	}
	out.Sub, _ = claims["sub"].(string)
	out.Email, _ = claims["email"].(string)
	out.Name, _ = claims["name"].(string)
	switch v := claims["email_verified"].(type) {
	case bool:
		out.EmailVerified = v
	case string:
		out.EmailVerified = v == "true"
	}
	out.Email = strings.ToLower(strings.TrimSpace(out.Email))
	if out.Sub == "" || out.Email == "" || !out.EmailVerified {
		return out, errors.New("Google account email is not verified")
	}
	return out, nil
}

var nonUsername = regexp.MustCompile(`[^a-z0-9_.]`)

func usernameFromEmail(email string) string {
	local := strings.SplitN(email, "@", 2)[0]
	local = nonUsername.ReplaceAllString(strings.ToLower(local), "")
	if len(local) < 3 {
		local += "user"
	}
	if len(local) > 18 {
		local = local[:18]
	}
	n, _ := rand.Int(rand.Reader, big.NewInt(10000))
	return fmt.Sprintf("%s%04d", local, n.Int64())
}

func (s *Server) audit(r *http.Request, uid *uuid.UUID, kind string, data map[string]any) {
	b, _ := json.Marshal(data)
	s.DB.Exec(r.Context(), `INSERT INTO audit_log(user_id,kind,ip,data) VALUES($1,$2,$3,$4)`, uid, kind, s.clientIP(r), b)
}

// googleAuth signs in (or signs up) with a Google ID token obtained by the app.
//
// If an account with the same email exists but was created with a password, the email was never verified, so it
// might belong to someone else (pre-registration attack). Google proves ownership, so the password is disabled
// and old sessions are revoked: the Google user takes the account over.
func (s *Server) googleAuth(w http.ResponseWriter, r *http.Request) error {
	if s.Google == nil || len(s.Google.Audiences) == 0 {
		return &httpErr{503, "google sign-in is not configured"}
	}
	var in struct {
		IDToken    string `json:"id_token"`
		DeviceName string `json:"device_name"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if !s.allow("google:"+s.clientIP(r), 30, 10*time.Minute) {
		return tooMany()
	}
	gc, err := s.Google.Verify(r.Context(), in.IDToken)
	if err != nil {
		return &httpErr{401, err.Error()}
	}

	var u userDTO
	created := false
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	var revoked []uuid.UUID
	cols := `id,email,username,display_name,bio,status,avatar_key`
	err = tx.QueryRow(r.Context(), `SELECT `+cols+` FROM users WHERE google_sub=$1`, gc.Sub).
		Scan(&u.ID, &u.Email, &u.Username, &u.DisplayName, &u.Bio, &u.Status, &u.AvatarKey)
	if err == pgx.ErrNoRows {
		err = tx.QueryRow(r.Context(), `SELECT `+cols+` FROM users WHERE email=$1 FOR UPDATE`, gc.Email).
			Scan(&u.ID, &u.Email, &u.Username, &u.DisplayName, &u.Bio, &u.Status, &u.AvatarKey)
		if err == nil {
			// An address nobody ever proved may have been set up by a stranger, so linking Google to it removes their
			// password and sessions. An account whose address was already confirmed belongs to its owner: it keeps both.
			var proved bool
			if err := tx.QueryRow(r.Context(), `SELECT email_verified FROM users WHERE id=$1`, u.ID).Scan(&proved); err != nil {
				return err
			}
			if _, err := tx.Exec(r.Context(), `UPDATE users SET google_sub=$2, email_verified=true, password_hash=CASE WHEN $3 THEN password_hash ELSE '!' END WHERE id=$1`, u.ID, gc.Sub, proved); err != nil {
				return err
			}
			rows, err := tx.Query(r.Context(), `UPDATE sessions SET revoked=true WHERE user_id=$1 AND NOT revoked AND NOT $2 RETURNING id`, u.ID, proved)
			if err != nil {
				return err
			}
			for rows.Next() {
				var id uuid.UUID
				rows.Scan(&id)
				revoked = append(revoked, id)
			}
			rows.Close()
		} else if err == pgx.ErrNoRows {
			name := clip(gc.Name, 60)
			if name == "" {
				name = strings.SplitN(gc.Email, "@", 2)[0]
			}
			u = userDTO{ID: uuid.New(), Email: gc.Email, DisplayName: name}
			for attempt := 0; ; attempt++ {
				u.Username = usernameFromEmail(gc.Email)
				_, err = tx.Exec(r.Context(), `SAVEPOINT ins`)
				if err == nil {
					_, err = tx.Exec(r.Context(), `INSERT INTO users(id,email,password_hash,username,display_name,google_sub,email_verified)
						VALUES($1,$2,'!',$3,$4,$5,true)`, u.ID, u.Email, u.Username, u.DisplayName, gc.Sub)
				}
				if err == nil {
					break
				}
				if pe, ok := err.(*pgconn.PgError); ok && pe.Code == "23505" && attempt < 5 && strings.Contains(pe.ConstraintName, "username") {
					tx.Exec(r.Context(), `ROLLBACK TO SAVEPOINT ins`)
					continue
				}
				return err
			}
			created = true
		} else {
			return err
		}
	} else if err != nil {
		return err
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	for _, id := range revoked {
		s.forgetSession(id)
	}
	resp, err := s.newSession(r, u, in.DeviceName)
	if err != nil {
		return err
	}
	s.audit(r, &u.ID, "google_login", map[string]any{"created": created, "takeover": len(revoked) > 0})
	code := 200
	if created {
		code, resp.Created = 201, true
	}
	writeJSON(w, code, resp)
	return nil
}
