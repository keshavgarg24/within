package api

import (
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Emoji Kitchen: the mashups Google's keyboard makes by combining two emoji. The pictures are served by Google; the list of
// which pairs exist is a large public file, read once a week and kept in memory in a compact form (a few megabytes).

var kitchenIndexURL = "https://raw.githubusercontent.com/xsalazar/emoji-kitchen-backend/main/app/metadata.json"

const kitchenPrefix = "https://www.gstatic.com/android/keyboard/emojikitchen/"

var kitchenPathRe = regexp.MustCompile(`^\d{8}/u[0-9a-f-]{3,40}/u[0-9a-f-]{3,40}_u[0-9a-f-]{3,40}\.png$`)
var kitchenCPRe = regexp.MustCompile(`^[0-9a-f]{3,6}(-[0-9a-f]{2,6}){0,6}$`)

type kitchenPair struct{ With, Path string }

type kitchenIdx struct {
	mu      sync.RWMutex
	loaded  time.Time
	loading bool
	by      map[string][]kitchenPair
	known   []string
}

var kitchen kitchenIdx

func (k *kitchenIdx) ready() bool {
	k.mu.RLock()
	defer k.mu.RUnlock()
	return len(k.by) > 0 && time.Since(k.loaded) < 8*24*time.Hour
}

// ensure starts a background load when the list is missing or stale; callers answer "preparing" until it is there.
func (k *kitchenIdx) ensure() {
	k.mu.Lock()
	if k.loading || (len(k.by) > 0 && time.Since(k.loaded) < 7*24*time.Hour) {
		k.mu.Unlock()
		return
	}
	k.loading = true
	k.mu.Unlock()
	go func() {
		by, known, err := fetchKitchen(context.Background())
		k.mu.Lock()
		defer k.mu.Unlock()
		k.loading = false
		if err == nil && len(by) > 0 {
			k.by, k.known, k.loaded = by, known, time.Now()
		}
	}()
}

func fetchKitchen(ctx context.Context) (map[string][]kitchenPair, []string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, kitchenIndexURL, nil)
	if err != nil {
		return nil, nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, nil, &httpErr{503, "the mashup list is not available"}
	}
	dec := json.NewDecoder(res.Body)
	if _, err := dec.Token(); err != nil { // {
		return nil, nil, err
	}
	by := map[string][]kitchenPair{}
	seen := map[string]bool{}
	var known []string
	add := func(l, r, path string) {
		key := l + "|" + r + "|" + path
		if seen[key] {
			return
		}
		seen[key] = true
		by[l] = append(by[l], kitchenPair{With: r, Path: path})
	}
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, nil, err
		}
		switch keyTok.(string) {
		case "knownSupportedEmoji":
			if err := dec.Decode(&known); err != nil {
				return nil, nil, err
			}
		case "data":
			if _, err := dec.Token(); err != nil { // {
				return nil, nil, err
			}
			for dec.More() {
				if _, err := dec.Token(); err != nil { // the emoji's own code
					return nil, nil, err
				}
				var e struct {
					Combinations map[string][]struct {
						GStaticURL string `json:"gStaticUrl"`
						Left       string `json:"leftEmojiCodepoint"`
						Right      string `json:"rightEmojiCodepoint"`
						IsLatest   bool   `json:"isLatest"`
					} `json:"combinations"`
				}
				if err := dec.Decode(&e); err != nil {
					return nil, nil, err
				}
				for _, combos := range e.Combinations {
					for _, c := range combos {
						path := strings.TrimPrefix(c.GStaticURL, kitchenPrefix)
						if !c.IsLatest || path == c.GStaticURL || !kitchenPathRe.MatchString(path) || !kitchenCPRe.MatchString(c.Left) || !kitchenCPRe.MatchString(c.Right) {
							continue
						}
						add(c.Left, c.Right, path)
						add(c.Right, c.Left, path)
					}
				}
			}
			if _, err := dec.Token(); err != nil { // }
				return nil, nil, err
			}
		default:
			var skip json.RawMessage
			if err := dec.Decode(&skip); err != nil {
				return nil, nil, err
			}
		}
	}
	for k := range by {
		sort.Slice(by[k], func(i, j int) bool { return by[k][i].Path < by[k][j].Path })
	}
	return by, known, nil
}

type kitchenOut struct {
	ID   string `json:"id"`
	With string `json:"with"`
}

// kitchenStarters lists the emoji a mashup can start from (those with the most combinations first).
func (s *Server) kitchenStarters(w http.ResponseWriter, r *http.Request) error {
	kitchen.ensure()
	if !kitchen.ready() {
		return &httpErr{503, "preparing the mashups: try again in a minute"}
	}
	kitchen.mu.RLock()
	out := make([]string, 0, len(kitchen.known))
	for _, cp := range kitchen.known {
		if len(kitchen.by[cp]) > 0 && kitchenCPRe.MatchString(cp) {
			out = append(out, cp)
		}
	}
	kitchen.mu.RUnlock()
	w.Header().Set("Cache-Control", "private, max-age=86400")
	writeJSON(w, 200, out)
	return nil
}

// kitchenFor lists every mashup that includes one emoji.
func (s *Server) kitchenFor(w http.ResponseWriter, r *http.Request) error {
	cp := strings.ToLower(r.PathValue("cp"))
	if !kitchenCPRe.MatchString(cp) {
		return bad("not an emoji")
	}
	kitchen.ensure()
	if !kitchen.ready() {
		return &httpErr{503, "preparing the mashups: try again in a minute"}
	}
	kitchen.mu.RLock()
	list := kitchen.by[cp]
	out := make([]kitchenOut, 0, len(list))
	for _, p := range list {
		out = append(out, kitchenOut{ID: p.Path, With: p.With})
	}
	kitchen.mu.RUnlock()
	w.Header().Set("Cache-Control", "private, max-age=86400")
	writeJSON(w, 200, out)
	return nil
}

// WarmKitchen starts reading the mashup list. The server calls it once at start-up (not the tests, which must not download it).
func WarmKitchen() { kitchen.ensure() }
