package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// GIF search through GIPHY. The server holds the keys, so they never ship inside the app and GIPHY never learns who
// searched. A GIPHY key allows 100 requests an hour, so answers are shared between everyone and kept: a repeated
// search costs nothing, and when the hour's budget is spent the last good answer is served instead of an error.

// GIFKeys are the keys registered with GIPHY, one per app. Each app uses its own; Spare covers a platform without one
// (or a key GIPHY has revoked). Keys are not combined to get past a limit, which GIPHY's terms forbid.
type GIFKeys struct{ IOS, Android, Spare string }

func (k GIFKeys) Any() bool { return k.IOS != "" || k.Android != "" || k.Spare != "" }

func (k GIFKeys) forPlatform(p string) string {
	switch {
	case p == "android" && k.Android != "":
		return k.Android
	case p == "ios" && k.IOS != "":
		return k.IOS
	case k.Spare != "":
		return k.Spare
	case k.IOS != "":
		return k.IOS
	}
	return k.Android
}

const (
	gifHourlyBudget = 90 // below GIPHY's 100, leaving room for retries
	gifPerPerson    = 15 // new searches one person may cause in an hour, so nobody can use up everyone's allowance
	gifTrendingTTL  = time.Hour
	gifSearchTTL    = 24 * time.Hour
	gifStaleTTL     = 14 * 24 * time.Hour
)

var giphyBase = "https://api.giphy.com"

type gifDTO struct {
	ID      string `json:"id"`
	URL     string `json:"url"`
	Preview string `json:"preview"`
	W       int    `json:"w"`
	H       int    `json:"h"`
}

// spendGIFBudget takes one request from the key's allowance for this hour.
func (s *Server) spendGIFBudget(key string) bool {
	sum := sha256.Sum256([]byte(key))
	name := "gifbudget:" + hex.EncodeToString(sum[:6]) + ":" + strconv.FormatInt(time.Now().Unix()/3600, 10)
	ctx, cancel := rctx()
	defer cancel()
	n, err := s.Redis.Incr(ctx, name).Result()
	if err != nil {
		return false // without a count we could burn the whole allowance: serve what is cached
	}
	if n == 1 {
		s.Redis.Expire(ctx, name, 2*time.Hour)
	}
	return n <= gifHourlyBudget
}

// fetchGIFs asks GIPHY for GIFs, or with kind "stickers" for its see-through animated stickers.
func fetchGIFs(ctx context.Context, key, kind, q string, offset int) ([]gifDTO, int) {
	v := url.Values{"api_key": {key}, "limit": {"24"}, "offset": {strconv.Itoa(offset)}, "rating": {"pg-13"}, "bundle": {"messaging_non_clips"}}
	endpoint := giphyBase + "/v1/" + kind + "/trending"
	if q != "" {
		endpoint = giphyBase + "/v1/" + kind + "/search"
		v.Set("q", q)
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+v.Encode(), nil)
	if err != nil {
		return nil, 0
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, 0 // the error text would contain the key: it is deliberately not logged
	}
	defer res.Body.Close()
	var body struct {
		Data []struct {
			ID     string `json:"id"`
			Images map[string]struct {
				URL    string `json:"url"`
				Webp   string `json:"webp"`
				Width  string `json:"width"`
				Height string `json:"height"`
			} `json:"images"`
		} `json:"data"`
	}
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(&body) != nil {
		return nil, res.StatusCode
	}
	out := []gifDTO{}
	for _, g := range body.Data {
		large, small := g.Images["fixed_width"], g.Images["fixed_width_small"]
		u, p := large.Webp, small.Webp
		if u == "" {
			u = large.URL
		}
		if p == "" {
			p = u
		}
		w, _ := strconv.Atoi(large.Width)
		h, _ := strconv.Atoi(large.Height)
		if u != "" {
			out = append(out, gifDTO{ID: g.ID, URL: u, Preview: p, W: w, H: h})
		}
	}
	return out, res.StatusCode
}

func (s *Server) searchGIFs(w http.ResponseWriter, r *http.Request) error {
	if !s.GIF.Any() {
		return &httpErr{503, "GIF search is not set up"}
	}
	if !s.allow("gif:"+userID(r).String(), 40, time.Minute) {
		return tooMany()
	}
	// the same words in any case or spacing are one search
	q := clip(strings.ToLower(strings.Join(strings.Fields(r.URL.Query().Get("q")), " ")), 50)
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	offset = min(max(offset, 0), 96) / 24 * 24
	kind := "gifs"
	if r.URL.Query().Get("kind") == "stickers" {
		kind = "stickers"
	}
	id := q + ":" + strconv.Itoa(offset)
	if kind == "stickers" {
		id = "st:" + id
	}

	var out []gifDTO
	if s.cacheGet("gif:"+id, &out) {
		writeJSON(w, 200, out)
		return nil
	}
	key := s.GIF.forPlatform(r.Header.Get("X-Platform"))
	status := 0
	if s.allow("giffetch:"+userID(r).String(), gifPerPerson, time.Hour) && s.spendGIFBudget(key) {
		out, status = fetchGIFs(r.Context(), key, kind, q, offset)
		if (status == http.StatusUnauthorized || status == http.StatusForbidden) && s.GIF.Spare != "" && s.GIF.Spare != key && s.spendGIFBudget(s.GIF.Spare) {
			out, status = fetchGIFs(r.Context(), s.GIF.Spare, kind, q, offset)
		}
	}
	if status == http.StatusOK {
		ttl := gifSearchTTL
		if q == "" {
			ttl = gifTrendingTTL
		}
		s.cacheSet("gif:"+id, out, ttl)
		s.cacheSet("gifold:"+id, out, gifStaleTTL)
		writeJSON(w, 200, out)
		return nil
	}
	// out of budget or GIPHY is unwell: an older answer, or failing that what was trending, beats an error
	if s.cacheGet("gifold:"+id, &out) || (kind == "gifs" && s.cacheGet("gifold::0", &out)) || (kind == "stickers" && s.cacheGet("gifold:st::0", &out)) {
		writeJSON(w, 200, out)
		return nil
	}
	return &httpErr{503, "GIF search is busy, try again in a while"}
}
