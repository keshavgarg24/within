package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

// Redis-backed building blocks: rate limiting, session cache, presence, cross-instance fan-out, small caches.

const (
	chanWS      = "within:ws"
	sessTTL     = 60 * time.Second
	matesTTL    = 30 * time.Second // bounds staleness even if an invalidation is ever lost
	placesTTL   = 5 * time.Minute
	nameTTL     = 10 * time.Minute
	presenceTTL = 90 * time.Second
	redisBudget = 250 * time.Millisecond // every Redis call is bounded; Redis trouble must not stall requests
)

func rctx() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), redisBudget)
}

var allowScript = redis.NewScript(`
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return n`)

// allow is a shared fixed-window limiter. If Redis is unavailable it fails open (availability over strictness)
// and logs, because the per-account argon2 cost still bounds brute force.
func (s *Server) allow(key string, max int, per time.Duration) bool {
	ctx, cancel := rctx()
	defer cancel()
	n, err := allowScript.Run(ctx, s.Redis, []string{"rl:" + key}, per.Milliseconds()).Int()
	if err != nil {
		slog.Warn("rate limiter unavailable", "err", err)
		return true
	}
	return n <= max
}

// ---- session cache (shared, so revocation is immediate on every instance) ----

func (s *Server) sessionState(sid uuid.UUID) (authState, bool) {
	var st authState
	if !s.cacheGet("sess:"+sid.String(), &st) {
		return st, false
	}
	return st, true
}

func (s *Server) storeSessionState(sid uuid.UUID, st authState) {
	s.cacheSet("sess:"+sid.String(), st, sessTTL)
}

func (s *Server) forgetSession(sid uuid.UUID) {
	s.Hub.KickSession(sid)
	ctx, cancel := rctx()
	defer cancel()
	s.Redis.Del(ctx, "sess:"+sid.String())
}

// ---- presence: which users are connected / looking at the app, across all instances ----

func (s *Server) connAlive(uid uuid.UUID, conn string, foreground bool) {
	ctx, cancel := rctx()
	defer cancel()
	exp := float64(time.Now().Add(presenceTTL).UnixMilli())
	u := uid.String()
	p := s.Redis.Pipeline()
	p.ZAdd(ctx, "conn:"+u, redis.Z{Score: exp, Member: conn})
	p.Expire(ctx, "conn:"+u, 5*time.Minute)
	if foreground {
		p.ZAdd(ctx, "fg:"+u, redis.Z{Score: exp, Member: conn})
		p.Expire(ctx, "fg:"+u, 5*time.Minute)
	} else {
		p.ZRem(ctx, "fg:"+u, conn)
	}
	p.Exec(ctx)
}

func (s *Server) connGone(uid uuid.UUID, conn string) {
	ctx, cancel := rctx()
	defer cancel()
	u := uid.String()
	p := s.Redis.Pipeline()
	p.ZRem(ctx, "conn:"+u, conn)
	p.ZRem(ctx, "fg:"+u, conn)
	p.Exec(ctx)
}

// presenceOf returns, per user, whether they have any live connection (online) / a visible app (foreground).
func (s *Server) presenceOf(users []uuid.UUID, prefix string) map[uuid.UUID]bool {
	out := make(map[uuid.UUID]bool, len(users))
	if len(users) == 0 {
		return out
	}
	ctx, cancel := rctx()
	defer cancel()
	now := strconv.FormatInt(time.Now().UnixMilli(), 10)
	p := s.Redis.Pipeline()
	cmds := make([]*redis.IntCmd, len(users))
	for i, u := range users {
		cmds[i] = p.ZCount(ctx, prefix+u.String(), now, "+inf")
	}
	if _, err := p.Exec(ctx); err != nil {
		return out // unknown: treat as not present so a push still goes out
	}
	for i, u := range users {
		out[u] = cmds[i].Val() > 0
	}
	return out
}

func (s *Server) onlineMap(users []uuid.UUID) map[uuid.UUID]bool { return s.presenceOf(users, "conn:") }
func (s *Server) foregroundMap(users []uuid.UUID) map[uuid.UUID]bool {
	return s.presenceOf(users, "fg:")
}

// ---- cross-instance fan-out ----

type busMsg struct {
	Inst  string          `json:"i"`
	Users []string        `json:"u"`
	Frame json.RawMessage `json:"f"`
}

// publish queues a frame for other instances. It never blocks the caller: local delivery has already happened,
// and if Redis is slow the queue drops frames (clients resync on reconnect) rather than stalling requests.
func (s *Server) publish(users []uuid.UUID, frame []byte) {
	b, err := json.Marshal(busMsg{Inst: s.Inst, Users: ids(users), Frame: frame})
	if err != nil {
		return
	}
	select {
	case s.pubq <- b:
	default:
		mBusDropped.Inc()
	}
}

// publishLoop drains the queue, pipelining bursts into one Redis round trip.
func (s *Server) publishLoop(ctx context.Context) {
	for {
		var first []byte
		select {
		case <-ctx.Done():
			return
		case first = <-s.pubq:
		}
		batch := [][]byte{first}
	drain:
		for len(batch) < 200 {
			select {
			case b := <-s.pubq:
				batch = append(batch, b)
			default:
				break drain
			}
		}
		rc, cancel := context.WithTimeout(ctx, 2*time.Second)
		p := s.Redis.Pipeline()
		for _, b := range batch {
			p.Publish(rc, chanWS, b)
		}
		if _, err := p.Exec(rc); err != nil {
			slog.Warn("publish failed", "err", err, "frames", len(batch))
		}
		cancel()
	}
}

// Start runs background loops (cross-instance subscription, janitor) until ctx is cancelled.
// background runs work that should not delay the response; Wait covers it.
func (s *Server) background(f func(ctx context.Context)) {
	s.bg.Add(1)
	go func() {
		defer s.bg.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		f(ctx)
	}()
}

func (s *Server) Start(ctx context.Context) {
	ready := make(chan struct{})
	go s.subscribe(ctx, ready)
	go s.publishLoop(ctx)
	<-ready
	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go s.pushWorker(ctx, &wg)
	}
	go s.mailLoop(ctx)
	go s.Scheduler(ctx)
	go s.scheduledLoop(ctx)
	go s.callReaperLoop(ctx)
	for _, e := range s.AdminEmails {
		s.maybeGrantAdmin(ctx, e)
	}
}

func (s *Server) subscribe(ctx context.Context, ready chan struct{}) {
	signalled := false
	for ctx.Err() == nil {
		ps := s.Redis.Subscribe(ctx, chanWS)
		if _, err := ps.Receive(ctx); err != nil {
			ps.Close()
			if !signalled {
				close(ready)
				signalled = true
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
			}
			continue
		}
		if !signalled {
			close(ready)
			signalled = true
		}
		for msg := range ps.Channel() {
			var m busMsg
			if json.Unmarshal([]byte(msg.Payload), &m) != nil || m.Inst == s.Inst {
				continue
			}
			for _, u := range m.Users {
				if id, err := uuid.Parse(u); err == nil {
					s.Hub.Send(id, m.Frame)
				}
			}
		}
		ps.Close()
	}
}

// ---- small JSON caches ----

func (s *Server) cacheGet(key string, v any) bool {
	ctx, cancel := rctx()
	defer cancel()
	b, err := s.Redis.Get(ctx, key).Bytes()
	return err == nil && json.Unmarshal(b, v) == nil
}

func (s *Server) cacheSet(key string, v any, ttl time.Duration) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	ctx, cancel := rctx()
	defer cancel()
	s.Redis.Set(ctx, key, b, ttl)
}

func (s *Server) cacheDel(keys ...string) {
	if len(keys) == 0 {
		return
	}
	ctx, cancel := rctx()
	defer cancel()
	s.Redis.Del(ctx, keys...)
}

// invalidateCircle drops the per-user caches (sharing mates, geofence places) of every member of a circle,
// plus any extra users (e.g. someone who just left).
func (s *Server) invalidateCircle(ctx context.Context, cid uuid.UUID, extra ...uuid.UUID) {
	users := map[uuid.UUID]bool{}
	for _, u := range extra {
		users[u] = true
	}
	if rows, err := s.DB.Query(ctx, `SELECT user_id FROM circle_members WHERE circle_id=$1`, cid); err == nil {
		for rows.Next() {
			var u uuid.UUID
			if rows.Scan(&u) == nil {
				users[u] = true
			}
		}
		rows.Close()
	}
	rc, cancel := rctx()
	defer cancel()
	p := s.Redis.Pipeline()
	for u := range users {
		p.Incr(rc, "mgen:"+u.String())
		p.Expire(rc, "mgen:"+u.String(), 7*24*time.Hour)
		p.Del(rc, "gf:"+u.String())
	}
	if _, err := p.Exec(rc); err != nil {
		// The generation could not be bumped, so cached sharing lists may be stale. Fail closed: on this instance,
		// skip the cache for these users until their entries would have expired anyway.
		slog.Error("sharing cache invalidation failed", "err", err)
		until := time.Now().Add(matesTTL + time.Second)
		for u := range users {
			s.matesBypass.Store(u, until)
		}
	}
}

// matesGen returns the current generation of a user's sharing-mates cache. ok=false means the generation could not
// be determined (Redis error): the caller must not use or fill the cache. A missing key is generation "0".
func (s *Server) matesGen(u uuid.UUID) (gen string, ok bool) {
	if until, found := s.matesBypass.Load(u); found {
		if time.Now().Before(until.(time.Time)) {
			return "", false
		}
		s.matesBypass.Delete(u)
	}
	rc, cancel := rctx()
	defer cancel()
	v, err := s.Redis.Get(rc, "mgen:"+u.String()).Result()
	if err == redis.Nil {
		return "0", true
	}
	if err != nil {
		return "", false
	}
	return v, true
}

func redisZ(score float64, member string) redis.Z { return redis.Z{Score: score, Member: member} }

func redisRange(min, max string) *redis.ZRangeBy { return &redis.ZRangeBy{Min: min, Max: max} }
