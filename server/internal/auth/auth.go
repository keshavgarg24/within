// Package auth handles password hashing, access JWTs and refresh-token primitives.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"golang.org/x/crypto/argon2"
)

const (
	argonTime    = 2
	argonMemory  = 32 * 1024 // 32 MiB: safe on a small instance
	argonThreads = 2
	argonKeyLen  = 32
)

// hashSlots bounds concurrent argon2 runs: each needs 32 MiB, so an unbounded burst of logins could exhaust memory.
var hashSlots = make(chan struct{}, max(2, runtime.NumCPU()))

func acquireHashSlot() func() {
	hashSlots <- struct{}{}
	return func() { <-hashSlots }
}

// HashPassword returns an argon2id encoded hash.
func HashPassword(pw string) (string, error) {
	defer acquireHashSlot()()
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(pw), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, argonMemory, argonTime, argonThreads,
		base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(key)), nil
}

// CheckPassword verifies pw against an encoded hash in constant time.
func CheckPassword(pw, enc string) bool {
	defer acquireHashSlot()()
	parts := strings.Split(enc, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var v, m, t, p int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &v); err != nil {
		return false
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &m, &t, &p); err != nil {
		return false
	}
	salt, err1 := base64.RawStdEncoding.DecodeString(parts[4])
	want, err2 := base64.RawStdEncoding.DecodeString(parts[5])
	if err1 != nil || err2 != nil || m <= 0 || t <= 0 || p <= 0 || m > 256*1024 {
		return false
	}
	got := argon2.IDKey([]byte(pw), salt, uint32(t), uint32(m), uint8(p), uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// Tokens issues and parses short-lived access JWTs.
type Tokens struct{ Secret []byte }

type claims struct {
	jwt.RegisteredClaims
	SID string `json:"sid"`
}

func (t Tokens) Access(user, session uuid.UUID, ttl time.Duration) (string, error) {
	now := time.Now()
	c := claims{RegisteredClaims: jwt.RegisteredClaims{
		Subject:   user.String(),
		IssuedAt:  jwt.NewNumericDate(now),
		ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
	}, SID: session.String()}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, c).SignedString(t.Secret)
}

func (t Tokens) ParseAccess(s string) (user, session uuid.UUID, err error) {
	var c claims
	tok, err := jwt.ParseWithClaims(s, &c, func(*jwt.Token) (any, error) { return t.Secret, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	if err != nil || !tok.Valid {
		return uuid.Nil, uuid.Nil, errors.New("invalid token")
	}
	if user, err = uuid.Parse(c.Subject); err != nil {
		return uuid.Nil, uuid.Nil, errors.New("invalid token")
	}
	if session, err = uuid.Parse(c.SID); err != nil {
		return uuid.Nil, uuid.Nil, errors.New("invalid token")
	}
	return user, session, nil
}

// NewRefresh returns "<sessionID>.<secret>" and the hash to store.
func NewRefresh(session uuid.UUID) (token string, hash []byte) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	token = session.String() + "." + base64.RawURLEncoding.EncodeToString(b)
	return token, HashRefresh(token)
}

func HashRefresh(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

// SessionFromRefresh extracts the session id embedded in a refresh token.
func SessionFromRefresh(token string) (uuid.UUID, error) {
	i := strings.IndexByte(token, '.')
	if i < 0 {
		return uuid.Nil, errors.New("bad refresh token")
	}
	return uuid.Parse(token[:i])
}
