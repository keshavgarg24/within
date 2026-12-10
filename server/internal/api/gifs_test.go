package api_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"within/server/internal/api"
)

func TestGIFSearchesAreSharedAndBudgeted(t *testing.T) {
	e := newEnv(t)
	a, b, _ := family(t, e)
	var calls atomic.Int32
	giphy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		fmt.Fprint(w, `{"data":[{"id":"g1","images":{"fixed_width":{"url":"https://media.giphy.com/a.gif","width":"200","height":"100"}}}]}`)
	}))
	defer giphy.Close()
	defer api.SetGIPHYBase(giphy.URL)()
	a.mustCall("GET", "/v1/gifs", nil, 503, nil)
	e.srv.GIF = api.GIFKeys{Spare: "test-key"}

	var out []struct{ URL string }
	a.mustCall("GET", "/v1/gifs?q=Happy%20%20Birthday", nil, 200, &out)
	b.mustCall("GET", "/v1/gifs?q=happy%20birthday", nil, 200, &out)
	if calls.Load() != 1 || len(out) != 1 {
		t.Fatalf("the same search must cost one request, cost %d", calls.Load())
	}
	// one person alone can cause only a handful of new requests, however much they type
	for i := range 25 {
		e.call("GET", fmt.Sprintf("/v1/gifs?q=mine%d", i), a.access, nil, nil)
	}
	if n := calls.Load(); n != 15 {
		t.Fatalf("one person spent %d requests, the cap is 15", n)
	}
	// many people together still cannot pass the hourly allowance
	for i := range 130 {
		if i%10 == 0 { // stands in for a different person each time
			e.rdb.Del(t.Context(), "rl:gif:"+a.id.String(), "rl:giffetch:"+a.id.String())
		}
		e.call("GET", fmt.Sprintf("/v1/gifs?q=word%d", i), a.access, nil, nil)
	}
	if n := calls.Load(); n != 90 {
		t.Fatalf("spent %d requests, the budget is 90", n)
	}
	// with the budget gone an earlier search still answers
	b.mustCall("GET", "/v1/gifs?q=happy%20birthday", nil, 200, &out)
}
