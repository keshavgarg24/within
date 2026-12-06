// Command loadtest simulates families using Within: live sockets, a location stream, chat and REST reads.
//
//	go run ./cmd/loadtest -url https://host -users 1000 -dur 60s
//
// The server must allow bulk registration (REG_LIMIT_PER_HOUR). Origin lock: pass -origin-secret.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

var (
	base    = flag.String("url", "http://127.0.0.1:8080", "server base URL")
	users   = flag.Int("users", 500, "virtual users")
	family  = flag.Int("family", 5, "users per circle")
	dur     = flag.Duration("dur", 30*time.Second, "steady-state duration")
	locRate = flag.Float64("locrate", 1, "location updates per user per second")
	msgRate = flag.Float64("msgrate", 0.2, "chat messages per user per second")
	restPS  = flag.Int("rest", 50, "REST reads per second across all users")
	secret  = flag.String("origin-secret", "", "X-Origin-Secret header value")
	workers = flag.Int("workers", 32, "setup concurrency")
)

type stats struct {
	mu sync.Mutex
	v  []float64
}

func (s *stats) add(d time.Duration) {
	s.mu.Lock()
	s.v = append(s.v, float64(d.Microseconds())/1000)
	s.mu.Unlock()
}

func (s *stats) report(name string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.v) == 0 {
		fmt.Printf("  %-26s no samples\n", name)
		return
	}
	sort.Float64s(s.v)
	p := func(q float64) float64 { return s.v[int(q*float64(len(s.v)-1))] }
	fmt.Printf("  %-26s n=%-8d p50=%7.1fms  p95=%7.1fms  p99=%7.1fms  max=%7.1fms\n", name, len(s.v), p(.5), p(.95), p(.99), s.v[len(s.v)-1])
}

var (
	client = &http.Client{Timeout: 20 * time.Second, Transport: &http.Transport{MaxIdleConnsPerHost: 256, MaxConnsPerHost: 0}}

	locLat, msgAck, msgDeliv, restMembers, restRooms, regLat stats
	locSent, locRecv, msgSent, msgRecv, errs, restErrs       atomic.Int64
)

type vu struct {
	id, token, circle, room string
	mates                   int
	conn                    *websocket.Conn
	n                       int
}

func call(method, path, token string, body any, out any) (int, error) {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, *base+path, rd)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if *secret != "" {
		req.Header.Set("X-Origin-Secret", *secret)
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if out != nil {
		json.NewDecoder(resp.Body).Decode(out)
	} else {
		io.Copy(io.Discard, resp.Body)
	}
	return resp.StatusCode, nil
}

func parallel(n, workers int, f func(i int)) {
	var wg sync.WaitGroup
	ch := make(chan int)
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range ch {
				f(i)
			}
		}()
	}
	for i := 0; i < n; i++ {
		ch <- i
	}
	close(ch)
	wg.Wait()
}

func main() {
	flag.Parse()
	run := fmt.Sprint(time.Now().UnixNano() % 1e9)
	vus := make([]*vu, *users)
	fmt.Printf("== setup: registering %d users (%s)\n", *users, *base)
	t0 := time.Now()
	parallel(*users, *workers, func(i int) {
		var r struct {
			AccessToken string `json:"access_token"`
			User        struct{ ID string }
		}
		s := time.Now()
		code, err := call("POST", "/v1/auth/register", "", map[string]string{
			"email": fmt.Sprintf("lt%s_%d@load.test", run, i), "password": "loadtest-password",
			"username": fmt.Sprintf("lt%s_%d", run, i), "display_name": fmt.Sprintf("LT %d", i)}, &r)
		if err != nil || code != 201 {
			fmt.Fprintf(os.Stderr, "register %d failed: %d %v\n", i, code, err)
			os.Exit(1)
		}
		regLat.add(time.Since(s))
		vus[i] = &vu{id: r.User.ID, token: r.AccessToken}
	})
	fmt.Printf("   registered in %s\n", time.Since(t0).Round(time.Millisecond))

	nfam := (*users + *family - 1) / *family
	parallel(nfam, *workers, func(f int) {
		lo, hi := f**family, min((f+1)**family, *users)
		var c struct {
			ID, RoomID string
			InviteCode string `json:"invite_code"`
			RoomIDx    string `json:"room_id"`
		}
		if code, err := call("POST", "/v1/circles", vus[lo].token, map[string]string{"name": fmt.Sprintf("Fam %d", f)}, &c); err != nil || code != 201 {
			fmt.Fprintln(os.Stderr, "create circle failed", code, err)
			os.Exit(1)
		}
		for i := lo; i < hi; i++ {
			vus[i].circle, vus[i].room, vus[i].mates = c.ID, c.RoomIDx, hi-lo-1
			if i > lo {
				if code, err := call("POST", "/v1/circles/join", vus[i].token, map[string]string{"code": c.InviteCode}, nil); err != nil || code != 200 {
					fmt.Fprintln(os.Stderr, "join failed", code, err)
					os.Exit(1)
				}
			}
		}
	})
	fmt.Printf("   %d circles formed\n", nfam)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	wsBase := "ws" + strings.TrimPrefix(*base, "http")
	var connected atomic.Int64
	parallel(*users, *workers, func(i int) {
		hdr := http.Header{"Authorization": {"Bearer " + vus[i].token}}
		if *secret != "" {
			hdr.Set("X-Origin-Secret", *secret)
		}
		dctx, dc := context.WithTimeout(ctx, 15*time.Second)
		defer dc()
		c, _, err := websocket.Dial(dctx, wsBase+"/v1/ws", &websocket.DialOptions{HTTPHeader: hdr})
		if err != nil {
			errs.Add(1)
			return
		}
		c.SetReadLimit(1 << 20)
		vus[i].conn = c
		connected.Add(1)
		go reader(ctx, vus[i])
	})
	fmt.Printf("   %d/%d sockets connected\n", connected.Load(), *users)

	fmt.Printf("== steady state: %s, %.1f loc/s and %.2f msg/s per user, %d REST/s\n", *dur, *locRate, *msgRate, *restPS)
	end := time.Now().Add(*dur)
	var wg sync.WaitGroup
	for _, v := range vus {
		if v.conn == nil {
			continue
		}
		wg.Add(1)
		go func(v *vu) {
			defer wg.Done()
			sender(ctx, v, end)
		}(v)
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		restLoad(vus, end)
	}()
	wg.Wait()
	time.Sleep(2 * time.Second) // let in-flight frames land

	fmt.Println("== results")
	regLat.report("register (argon2)")
	locLat.report("location -> mates (e2e)")
	msgAck.report("chat send -> ack")
	msgDeliv.report("chat send -> delivered")
	restMembers.report("GET circle members")
	restRooms.report("GET rooms")
	expectLoc := int64(0)
	for _, v := range vus {
		if v.conn != nil {
			expectLoc += int64(v.n) * int64(v.mates)
		}
	}
	fmt.Printf("  location frames: sent %d, delivered %d of %d expected (%.2f%%)\n",
		locSent.Load(), locRecv.Load(), expectLoc, 100*float64(locRecv.Load())/float64(max(expectLoc, 1)))
	fmt.Printf("  chat: sent %d, deliveries %d;  socket/send errors %d;  REST errors %d\n", msgSent.Load(), msgRecv.Load(), errs.Load(), restErrs.Load())
	for _, v := range vus {
		if v.conn != nil {
			v.conn.Close(websocket.StatusNormalClosure, "")
		}
	}
	if errs.Load() > 0 || restErrs.Load() > 0 {
		os.Exit(2)
	}
}

type inFrame struct {
	T string `json:"t"`
	D struct {
		TS       time.Time `json:"ts"`
		ClientID string    `json:"client_id"`
	} `json:"d"`
}

func reader(ctx context.Context, v *vu) {
	for {
		_, data, err := v.conn.Read(ctx)
		if err != nil {
			return
		}
		now := time.Now()
		var f inFrame
		if json.Unmarshal(data, &f) != nil {
			continue
		}
		switch f.T {
		case "loc":
			locRecv.Add(1)
			locLat.add(now.Sub(f.D.TS))
		case "ack":
			var ns int64
			fmt.Sscan(f.D.ClientID, &ns)
			msgAck.add(now.Sub(time.Unix(0, ns)))
		case "msg":
			msgRecv.Add(1)
			if i := strings.IndexByte(f.D.ClientID, '-'); i > 0 {
				var ns int64
				fmt.Sscan(f.D.ClientID[:i], &ns)
				msgDeliv.add(now.Sub(time.Unix(0, ns)))
			}
		}
	}
}

func sender(ctx context.Context, v *vu, end time.Time) {
	time.Sleep(time.Duration(rand.Intn(1000)) * time.Millisecond) // spread start
	locTick := time.NewTicker(time.Duration(float64(time.Second) / *locRate))
	defer locTick.Stop()
	var msgC <-chan time.Time
	if *msgRate > 0 {
		t := time.NewTicker(time.Duration(float64(time.Second) / *msgRate))
		defer t.Stop()
		msgC = t.C
	}
	lat, lng := 12.9+rand.Float64()*0.1, 77.5+rand.Float64()*0.1
	seq := 0
	for time.Now().Before(end) {
		select {
		case <-locTick.C:
			lat += 0.00005
			seq++
			ts := time.Now().UTC().Truncate(time.Millisecond)
			b, _ := json.Marshal(map[string]any{"t": "loc", "d": map[string]any{"points": []map[string]any{{
				"ts": ts.Format(time.RFC3339Nano), "lat": lat, "lng": lng, "accuracy": 8, "speed": 13, "battery": 70 - seq%50, "activity": "driving"}}}})
			if err := v.conn.Write(ctx, websocket.MessageText, b); err != nil {
				errs.Add(1)
				return
			}
			v.n++
			locSent.Add(1)
		case <-msgC:
			b, _ := json.Marshal(map[string]any{"t": "msg", "d": map[string]any{"room_id": v.room, "body": "hello from the load test",
				"client_id": fmt.Sprintf("%d-%s-%d", time.Now().UnixNano(), v.id[:8], seq)}})
			if err := v.conn.Write(ctx, websocket.MessageText, b); err != nil {
				errs.Add(1)
				return
			}
			msgSent.Add(1)
		case <-ctx.Done():
			return
		}
	}
}

func restLoad(vus []*vu, end time.Time) {
	if *restPS <= 0 {
		return
	}
	t := time.NewTicker(time.Second / time.Duration(*restPS))
	defer t.Stop()
	var wg sync.WaitGroup
	for time.Now().Before(end) {
		<-t.C
		v := vus[rand.Intn(len(vus))]
		wg.Add(1)
		go func() {
			defer wg.Done()
			s := time.Now()
			if rand.Intn(2) == 0 {
				code, err := call("GET", "/v1/circles/"+v.circle+"/members", v.token, nil, nil)
				if err != nil || code != 200 {
					restErrs.Add(1)
					return
				}
				restMembers.add(time.Since(s))
			} else {
				code, err := call("GET", "/v1/rooms", v.token, nil, nil)
				if err != nil || code != 200 {
					restErrs.Add(1)
					return
				}
				restRooms.add(time.Since(s))
			}
		}()
	}
	wg.Wait()
}
