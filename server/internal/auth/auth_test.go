package auth

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestPasswordRoundTrip(t *testing.T) {
	h, err := HashPassword("correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if !CheckPassword("correct horse", h) || CheckPassword("wrong", h) || CheckPassword("x", "garbage") {
		t.Fatal("password check misbehaves")
	}
}

func TestAccessTokenExpiryAndTamper(t *testing.T) {
	tk := Tokens{Secret: []byte("0123456789abcdef0123456789abcdef")}
	u, s := uuid.New(), uuid.New()
	good, _ := tk.Access(u, s, time.Minute)
	gu, gs, err := tk.ParseAccess(good)
	if err != nil || gu != u || gs != s {
		t.Fatalf("parse good: %v", err)
	}
	old, _ := tk.Access(u, s, -time.Minute)
	if _, _, err := tk.ParseAccess(old); err == nil {
		t.Fatal("expired token accepted")
	}
	other := Tokens{Secret: []byte("ffffffffffffffffffffffffffffffff")}
	if _, _, err := other.ParseAccess(good); err == nil {
		t.Fatal("token with wrong secret accepted")
	}
}

func TestRefreshEmbedsSession(t *testing.T) {
	s := uuid.New()
	tok, h := NewRefresh(s)
	got, err := SessionFromRefresh(tok)
	if err != nil || got != s || string(HashRefresh(tok)) != string(h) {
		t.Fatal("refresh token round trip failed")
	}
}
