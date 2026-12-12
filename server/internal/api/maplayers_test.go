package api_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestTrafficTilesAreSignedHideTheKeyAndAreCached(t *testing.T) {
	e := newEnv(t)
	u := e.register("trf")
	var upstream atomic.Int32
	var sawKey atomic.Bool
	tomtom := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstream.Add(1)
		sawKey.Store(r.URL.Query().Get("key") == "secret-tomtom-key")
		w.Header().Set("Content-Type", "image/png")
		w.Write([]byte("\x89PNG-tile"))
	}))
	defer tomtom.Close()

	// without a key the layer is simply off
	var off struct{ Traffic *string }
	u.mustCall("GET", "/v1/map/layers", nil, 200, &off)
	if off.Traffic != nil {
		t.Fatal("traffic offered without a key")
	}

	e.srv.TrafficKey, e.srv.TrafficBase = "secret-tomtom-key", tomtom.URL
	var on struct {
		Traffic   string
		ExpiresIn int `json:"expires_in"`
	}
	u.mustCall("GET", "/v1/map/layers", nil, 200, &on)
	if !strings.Contains(on.Traffic, "/map/traffic/") || !strings.HasSuffix(on.Traffic, "/{z}/{x}/{y}.png") || strings.Contains(on.Traffic, "secret-tomtom-key") {
		t.Fatalf("bad template %q", on.Traffic)
	}
	get := func(path string) (int, string) {
		resp, err := http.Get(e.ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(b)
	}
	tile := strings.NewReplacer("{z}", "12", "{x}", "2926", "{y}", "1707").Replace(on.Traffic[strings.Index(on.Traffic, "/map/traffic/"):])
	if c, body := get(tile); c != 200 || !strings.HasPrefix(body, "\x89PNG") {
		t.Fatalf("tile: %d %q", c, body)
	}
	if !sawKey.Load() {
		t.Fatal("the key never reached TomTom")
	}
	get(tile)
	if upstream.Load() != 1 {
		t.Fatalf("second request should come from the cache, upstream saw %d", upstream.Load())
	}
	// forged, expired, malformed and out-of-range requests never reach TomTom
	for _, bad := range []string{"/map/traffic/x.y/12/1/1.png", "/map/traffic/" + "9999999999.AAAA" + "/12/1/1.png", "/map/traffic/" + "1.AAAA" + "/12/1/1.png"} {
		if c, _ := get(bad); c != 404 {
			t.Fatalf("%s -> %d", bad, c)
		}
	}
	good := tile[:strings.Index(tile[len("/map/traffic/"):], "/")+len("/map/traffic/")]
	for _, bad := range []string{good + "/12/99999/1.png", good + "/30/1/1.png", good + "/a/b/c.png"} {
		if c, _ := get(bad); c != 400 {
			t.Fatalf("%s -> %d", bad, c)
		}
	}
	if upstream.Load() != 1 {
		t.Fatalf("a refused request reached TomTom (%d calls)", upstream.Load())
	}
	_ = time.Second
}
