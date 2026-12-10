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
	// far more distinct searches than the hourly allowance
	for i := range 130 {
		if i%30 == 0 {
			e.rdb.Del(t.Context(), "rl:gif:"+a.id.String())
		}
		e.call("GET", fmt.Sprintf("/v1/gifs?q=word%d", i), a.access, nil, nil)
	}
	if n := calls.Load(); n != 90 {
		t.Fatalf("spent %d requests, the budget is 90", n)
	}
	// with the budget gone an earlier search still answers
	b.mustCall("GET", "/v1/gifs?q=happy%20birthday", nil, 200, &out)
}
