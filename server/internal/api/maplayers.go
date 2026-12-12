package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Live traffic for the Android map. Apple Maps has its own traffic on iPhone; on Android the app draws TomTom's free
// traffic tiles (a free account, no card, a daily allowance). The TomTom key stays on the server: the app is given an
// address with a short-lived signed token, and this server fetches the tile, keeps it for a minute, and passes it on.
// With no TOMTOM_API_KEY the layer is simply off and the app hides its switch.

const (
	trafficTokenTTL = 6 * time.Hour
	trafficTileTTL  = 60 * time.Second
	trafficMaxTile  = 512 << 10
	trafficBase     = "https://api.tomtom.com"
)

// trafficToken is "<expiry>.<signature>": proof that a signed-in person asked for traffic tiles recently.
func (s *Server) trafficToken(exp time.Time) string {
	e := strconv.FormatInt(exp.Unix(), 10)
	return e + "." + s.trafficSig(e)
}

func (s *Server) trafficSig(exp string) string {
	m := hmac.New(sha256.New, s.Tokens.Secret)
	m.Write([]byte("map-traffic:" + exp))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (s *Server) trafficTokenOK(tok string) bool {
	exp, sig, ok := strings.Cut(tok, ".")
	if !ok {
		return false
	}
	at, err := strconv.ParseInt(exp, 10, 64)
	if err != nil || time.Now().Unix() > at || at > time.Now().Add(trafficTokenTTL+time.Minute).Unix() {
		return false
	}
	return hmac.Equal([]byte(sig), []byte(s.trafficSig(exp)))
}

// mapLayers tells the app which optional map layers exist and where to load them from.
func (s *Server) mapLayers(w http.ResponseWriter, r *http.Request) error {
	out := map[string]any{"traffic": nil, "expires_in": 3600}
	if s.TrafficKey != "" {
		out["traffic"] = s.PublicURL + "/map/traffic/" + s.trafficToken(time.Now().Add(trafficTokenTTL)) + "/{z}/{x}/{y}.png"
		out["expires_in"] = int(trafficTokenTTL.Seconds())
	}
	writeJSON(w, 200, out)
	return nil
}

func tileCoord(z, x, y string) (int, int, int, bool) {
	zi, e1 := strconv.Atoi(z)
	xi, e2 := strconv.Atoi(x)
	yi, e3 := strconv.Atoi(strings.TrimSuffix(y, ".png"))
	if e1 != nil || e2 != nil || e3 != nil || zi < 0 || zi > 22 || xi < 0 || yi < 0 {
		return 0, 0, 0, false
	}
	n := 1 << zi
	if xi >= n || yi >= n {
		return 0, 0, 0, false
	}
	return zi, xi, yi, true
}

// trafficTile serves one traffic tile. No sign-in is possible here (the map engine cannot send headers), so the signed
// token is the check, plus a per-address limit so a leaked link cannot burn the daily allowance.
func (s *Server) trafficTile(w http.ResponseWriter, r *http.Request) {
	if s.TrafficKey == "" || !s.trafficTokenOK(r.PathValue("token")) {
		http.NotFound(w, r)
		return
	}
	z, x, y, ok := tileCoord(r.PathValue("z"), r.PathValue("x"), r.PathValue("y"))
	if !ok {
		http.Error(w, "bad tile", http.StatusBadRequest)
		return
	}
	if !s.allow("traffic:"+s.clientIP(r), 1200, time.Minute) {
		http.Error(w, "slow down", http.StatusTooManyRequests)
		return
	}
	key := fmt.Sprintf("traf:%d/%d/%d", z, x, y)
	rc, cancel := rctx()
	cached, err := s.Redis.Get(rc, key).Bytes()
	cancel()
	if err == nil && len(cached) > 0 {
		sendTile(w, cached)
		return
	}
	base := s.TrafficBase
	if base == "" {
		base = trafficBase
	}
	url := fmt.Sprintf("%s/traffic/map/4/tile/flow/relative/%d/%d/%d.png?tileSize=256&key=%s", base, z, x, y, s.TrafficKey)
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, url, nil)
	if err != nil {
		http.Error(w, "unavailable", http.StatusBadGateway)
		return
	}
	resp, err := (&http.Client{Timeout: 6 * time.Second}).Do(req)
	if err != nil {
		// the error text would contain the address, and with it the key: log only that it failed
		slog.Warn("traffic tile fetch failed", "z", z)
		http.Error(w, "unavailable", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		slog.Warn("traffic tile upstream status", "status", resp.StatusCode)
		http.Error(w, "unavailable", http.StatusBadGateway)
		return
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, trafficMaxTile+1))
	if err != nil || len(body) == 0 || len(body) > trafficMaxTile {
		http.Error(w, "unavailable", http.StatusBadGateway)
		return
	}
	wc, wcancel := rctx()
	s.Redis.Set(wc, key, body, trafficTileTTL)
	wcancel()
	sendTile(w, body)
}

func sendTile(w http.ResponseWriter, b []byte) {
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=60")
	w.Write(b)
}
