// Package api implements the HTTP + WebSocket surface used by the Within mobile app.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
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
	"within/server/internal/mail"
	"within/server/internal/media"
	"within/server/internal/places"
	"within/server/internal/push"
)

type Server struct {
	DB     *pgxpool.Pool
	Redis  *redis.Client
	Tokens auth.Tokens
	Hub    *hub.Hub
	Push   *push.Router
	Media  media.Presigner
	Google *Google     // nil disables Google sign-in
	Mail   mail.Sender // nil: emails are recorded as skipped
	// VerifySignups makes an emailed code part of signing up. On whenever email is configured.
	VerifySignups bool
	// MailDomain sends each kind of mail from its own address (noreply@, hello@, info@); empty uses the sender's one.
	MailDomain string
	Places     *places.Client
	// Calls reaches the media server; nil switches calling off.
	Calls CallEngine
	// GoogleWebClientID is handed to the Android app at run time, so adding it needs no new build.
	GoogleWebClientID string
	// GIF holds the GIPHY keys; with none set, GIF search is off.
	GIF GIFKeys
	// TrafficKey is the TomTom key for live traffic tiles on the Android map; empty switches the layer off.
	// TrafficBase replaces TomTom's address in tests.
	TrafficKey, TrafficBase string

	// PublicURL is the address people reach the server at (links in emails and share pages).
	PublicURL string
	// AdminEmails get admin rights once their email address is verified.
	AdminEmails []string
	// AdminMFA makes every admin call need the second step (emailed code or security key). AdminPath moves the console page to a
	// secret address, and AdminNets limits it to those networks. All are off by default.
	AdminMFA  bool
	AdminPath string
	AdminNets []*net.IPNet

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
	// MailInterval spaces outgoing emails (SES sandbox allows one per second).
	MailInterval time.Duration

	autoFrom, autoTo int // local hours automatic notifications may be sent in

	pubq  chan []byte
	pushq chan pushJob
	// matesBypass: users whose sharing cache must not be used because an invalidation failed (user id -> until).
	matesBypass sync.Map
	bg          sync.WaitGroup
}

func New(db *pgxpool.Pool, rdb *redis.Client, secret []byte, h *hub.Hub, p *push.Router, m media.Presigner) *Server {
	s := &Server{autoFrom: 10, autoTo: 19, DB: db, Redis: rdb, Tokens: auth.Tokens{Secret: secret}, Hub: h, Push: p, Media: m, Inst: uuid.NewString(), pubq: make(chan []byte, 8192), pushq: make(chan pushJob, 4096),
		PublicURL: "http://localhost:8080", Places: places.NewClient(nil)}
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

// decodeOptional reads a JSON body if there is one; an empty body is fine.
func decodeOptional(r *http.Request, v any) error {
	if r.Body == nil || r.ContentLength == 0 {
		return nil
	}
	return json.NewDecoder(r.Body).Decode(v)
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

// authState is what the server knows about a session beyond "it exists".
type authState struct {
	Scope   string `json:"s"`
	Pending bool   `json:"d"` // account is scheduled for deletion
	Admin   bool   `json:"a"`
}

const (
	keyScope ctxKey = iota + 10
	keyPending
	keyAdmin
)

func scopeOf(r *http.Request) string { v, _ := r.Context().Value(keyScope).(string); return v }
func pendingOf(r *http.Request) bool { v, _ := r.Context().Value(keyPending).(bool); return v }
func isAdmin(r *http.Request) bool   { v, _ := r.Context().Value(keyAdmin).(bool); return v }

// authed requires a full-scope session. Accounts scheduled for deletion get 423 until they restore.
func (s *Server) authed(f handlerFunc) http.HandlerFunc {
	return s.guard(func(w http.ResponseWriter, r *http.Request) error {
		if scopeOf(r) != "full" {
			return forbidden()
		}
		if pendingOf(r) {
			return &httpErr{423, "account_pending_deletion"}
		}
		return f(w, r)
	})
}

// authedPending is authed for the few routes a pending-deletion account may still use (read itself, restore, sign out).
func (s *Server) authedPending(f handlerFunc) http.HandlerFunc {
	return s.guard(func(w http.ResponseWriter, r *http.Request) error {
		if scopeOf(r) != "full" {
			return forbidden()
		}
		return f(w, r)
	})
}

// siriAuthed also accepts the narrow token Siri uses.
func (s *Server) siriAuthed(f handlerFunc) http.HandlerFunc {
	return s.guard(func(w http.ResponseWriter, r *http.Request) error {
		if pendingOf(r) {
			return &httpErr{423, "account_pending_deletion"}
		}
		return f(w, r)
	})
}

// admin requires an administrator on a full-scope session.
func (s *Server) admin(f handlerFunc) http.HandlerFunc {
	return s.authed(func(w http.ResponseWriter, r *http.Request) error {
		if !isAdmin(r) || !s.adminNetworkOK(r) {
			return forbidden()
		}
		if s.AdminMFA && !s.mfaDone(r) {
			return &httpErr{403, "mfa_required"}
		}
		return f(w, r)
	})
}

func (s *Server) guard(f handlerFunc) http.HandlerFunc {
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
	st, ok := s.sessionState(sid)
	if !ok {
		var live, suspended bool
		err := s.DB.QueryRow(r.Context(),
			`SELECT NOT s.revoked AND s.expires_at > now(), s.scope, u.deletion_due_at IS NOT NULL, u.suspended_at IS NOT NULL, u.is_admin
			 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.user_id=$2`, sid, uid).
			Scan(&live, &st.Scope, &st.Pending, &suspended, &st.Admin)
		if err != nil || !live {
			s.forgetSession(sid)
			return nil, unauthorized()
		}
		if suspended {
			return nil, &httpErr{403, "account_suspended"}
		}
		s.storeSessionState(sid, st)
	}
	s.touch(uid)
	ctx := context.WithValue(r.Context(), keyUser, uid)
	ctx = context.WithValue(ctx, keySession, sid)
	ctx = context.WithValue(ctx, keyScope, st.Scope)
	ctx = context.WithValue(ctx, keyPending, st.Pending)
	return context.WithValue(ctx, keyAdmin, st.Admin), nil
}

// touch records activity at most every five minutes per person.
func (s *Server) touch(uid uuid.UUID) {
	rc, cancel := rctx()
	defer cancel()
	if ok, _ := s.Redis.SetNX(rc, "seen:"+uid.String(), 1, 5*time.Minute).Result(); ok {
		s.bg.Add(1)
		go func() {
			defer s.bg.Done()
			ctx, c := context.WithTimeout(context.Background(), 5*time.Second)
			defer c()
			s.DB.Exec(ctx, `UPDATE users SET last_seen_at=now() WHERE id=$1`, uid)
		}()
	}
}

// forgetUserSessions drops every cached session of a person (after a suspension, deletion request or role change).
func (s *Server) forgetUserSessions(ctx context.Context, uid uuid.UUID) {
	s.Hub.KickUser(uid)
	rows, err := s.DB.Query(ctx, `SELECT id FROM sessions WHERE user_id=$1`, uid)
	if err != nil {
		return
	}
	var keys []string
	for rows.Next() {
		var id uuid.UUID
		if rows.Scan(&id) == nil {
			keys = append(keys, "sess:"+id.String())
		}
	}
	rows.Close()
	s.cacheDel(keys...)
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
	path := r.URL.Path
	if strings.Contains(r.Pattern, "{token}") { // never write a live-location link token to the logs
		path = r.Pattern
	}
	slog.Info("req", "id", id, "m", r.Method, "p", path, "s", code, "ms", d.Milliseconds())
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
		`DELETE FROM push_log WHERE created_at < now() - interval '30 days'`,
		`DELETE FROM email_codes WHERE created_at < now() - interval '2 days'`,
		`DELETE FROM sent_markers WHERE sent_at < now() - interval '120 days'`,
		`DELETE FROM email_outbox WHERE created_at < now() - interval '90 days' AND status <> 'queued'`,
		`DELETE FROM share_links WHERE expires_at < now() - interval '7 days'`,
		`DELETE FROM meetups WHERE expires_at < now() - interval '30 days'`,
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
