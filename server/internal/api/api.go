// Package api implements the HTTP + WebSocket surface used by the Within mobile app.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"within/server/internal/auth"
	"within/server/internal/hub"
	"within/server/internal/media"
	"within/server/internal/push"
)

type Server struct {
	DB     *pgxpool.Pool
	Redis  *redis.Client
	Tokens auth.Tokens
	Hub    *hub.Hub
	Push   *push.Router
	Media  media.Presigner
	Google *Google // nil disables Google sign-in

	// Inst identifies this process on the Redis bus so it ignores its own broadcasts.
	Inst string
	// OriginSecret, when set, must be presented in X-Origin-Secret on every request except /healthz
	// (CloudFront injects it; direct hits on the instance are refused).
	OriginSecret string
	// TrustProxy: the rightmost X-Forwarded-For entry is the client address (we sit behind exactly one proxy).
	TrustProxy bool
	// RegLimitPerHour caps registrations per client IP (default 10; raise only for load tests).
	RegLimitPerHour int
	// RetentionDays bounds how long raw location history is kept (default 400).
	RetentionDays int

	pubq chan []byte
	// matesBypass: users whose sharing cache must not be used because an invalidation failed (user id -> until).
	matesBypass sync.Map
	bg          sync.WaitGroup
}

func New(db *pgxpool.Pool, rdb *redis.Client, secret []byte, h *hub.Hub, p *push.Router, m media.Presigner) *Server {
	s := &Server{DB: db, Redis: rdb, Tokens: auth.Tokens{Secret: secret}, Hub: h, Push: p, Media: m, Inst: uuid.NewString(), pubq: make(chan []byte, 8192)}
	if p != nil {
		p.OnBadToken = func(tok string) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			s.DB.Exec(ctx, `DELETE FROM devices WHERE push_token=$1`, tok)
			s.DB.Exec(ctx, `DELETE FROM activity_tokens WHERE token=$1`, tok)
		}
	}
	return s
}

// Wait blocks until background push deliveries finish (used by tests and shutdown).
func (s *Server) Wait() { s.bg.Wait() }

// ---- errors and helpers ----

type httpErr struct {
	code int
	msg  string
}

func (e *httpErr) Error() string { return e.msg }

func bad(m string) error      { return &httpErr{400, m} }
func unauthorized() error     { return &httpErr{401, "unauthorized"} }
func forbidden() error        { return &httpErr{403, "forbidden"} }
func notFound() error         { return &httpErr{404, "not found"} }
func conflict(m string) error { return &httpErr{409, m} }
func tooMany() error          { return &httpErr{429, "too many requests"} }

type handlerFunc func(http.ResponseWriter, *http.Request) error

type ctxKey int

const (
	keyUser ctxKey = iota
	keySession
)

func userID(r *http.Request) uuid.UUID    { return r.Context().Value(keyUser).(uuid.UUID) }
func sessionID(r *http.Request) uuid.UUID { return r.Context().Value(keySession).(uuid.UUID) }

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func decode(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		return bad("invalid JSON body")
	}
	return nil
}

func (s *Server) wrap(f handlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("panic", "path", r.URL.Path, "panic", rec, "stack", string(debug.Stack()))
				writeJSON(w, 500, map[string]string{"error": "internal error"})
			}
		}()
		if err := f(w, r); err != nil {
			var he *httpErr
			if errors.As(err, &he) {
				writeJSON(w, he.code, map[string]string{"error": he.msg})
				return
			}
			if errors.Is(err, pgx.ErrNoRows) {
				writeJSON(w, 404, map[string]string{"error": "not found"})
				return
			}
			slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
			writeJSON(w, 500, map[string]string{"error": "internal error"})
		}
	}
}

// authed requires a valid access token whose session has not been revoked.
func (s *Server) authed(f handlerFunc) http.HandlerFunc {
	return s.wrap(func(w http.ResponseWriter, r *http.Request) error {
		ctx, err := s.authenticate(r)
		if err != nil {
			return err
		}
		return f(w, r.WithContext(ctx))
	})
}

func (s *Server) authenticate(r *http.Request) (context.Context, error) {
	h := r.Header.Get("Authorization")
	if !strings.HasPrefix(h, "Bearer ") {
		return nil, unauthorized()
	}
	uid, sid, err := s.Tokens.ParseAccess(strings.TrimPrefix(h, "Bearer "))
	if err != nil {
		return nil, unauthorized()
	}
	if !s.sessionKnownGood(sid) {
		var ok bool
		err := s.DB.QueryRow(r.Context(),
			`SELECT NOT revoked AND expires_at > now() FROM sessions WHERE id=$1 AND user_id=$2`, sid, uid).Scan(&ok)
		if err != nil || !ok {
			s.forgetSession(sid)
			return nil, unauthorized()
		}
		s.markSessionGood(sid)
	}
	ctx := context.WithValue(r.Context(), keyUser, uid)
	return context.WithValue(ctx, keySession, sid), nil
}

func secure(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Strict-Transport-Security", "max-age=63072000")
		next.ServeHTTP(w, r)
	})
}

func logRequest(id string, r *http.Request, code int, d time.Duration) {
	slog.Info("req", "id", id, "m", r.Method, "p", r.URL.Path, "s", code, "ms", d.Milliseconds())
}

func ids(u []uuid.UUID) []string {
	out := make([]string, len(u))
	for i, x := range u {
		out[i] = x.String()
	}
	return out
}

// Janitor runs periodic cleanups until ctx ends. Media objects themselves are removed by the S3 lifecycle rule
// on the snap/ prefix (see deploy).
func (s *Server) Janitor(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.cleanup(ctx)
		}
	}
}

func (s *Server) cleanup(ctx context.Context) {
	retention := s.RetentionDays
	if retention <= 0 {
		retention = 400
	}
	for _, q := range []string{
		`DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at < now() - interval '1 day'`,
		`DELETE FROM stories WHERE expires_at < now() - interval '1 day'`,
		`DELETE FROM sessions WHERE expires_at < now() - interval '7 days'`,
		`DELETE FROM notifications WHERE created_at < now() - interval '90 days'`,
		`DELETE FROM gatherings WHERE starts_at < now() - interval '90 days'`,
		`DELETE FROM journeys WHERE started_at < now() - interval '30 days'`,
		`DELETE FROM activity_tokens WHERE updated_at < now() - interval '30 days'`,
		`DELETE FROM audit_log WHERE created_at < now() - interval '365 days'`,
		fmt.Sprintf(`DELETE FROM locations WHERE ts < now() - interval '%d days'`, retention),
	} {
		if tag, err := s.DB.Exec(ctx, q); err != nil {
			slog.Warn("janitor query failed", "err", err)
		} else if tag.RowsAffected() > 0 {
			slog.Info("janitor", "removed", tag.RowsAffected())
		}
	}
}
