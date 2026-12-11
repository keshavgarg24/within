package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

// The catalogue of Google's Noto Animated Emoji (CC BY 4.0). The server reads the published index and keeps it, so
// the app carries no list of its own and gains new ones without an update.

var animatedIndex = "https://googlefonts.github.io/noto-emoji-animation/data/api.json"

var codepointRe = regexp.MustCompile(`^[0-9a-f]{3,6}(_[0-9a-f]{3,6}){0,9}$`)

type animatedItem struct {
	ID   string `json:"id"`
	Tags string `json:"tags"`
}

type animatedGroup struct {
	Name  string         `json:"name"`
	Items []animatedItem `json:"items"`
}

func fetchAnimated(ctx context.Context) ([]animatedGroup, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, animatedIndex, nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var body struct {
		Icons []struct {
			Codepoint  string   `json:"codepoint"`
			Categories []string `json:"categories"`
			Tags       []string `json:"tags"`
		} `json:"icons"`
	}
	if res.StatusCode != http.StatusOK {
		return nil, &httpErr{503, "the sticker list is not available"}
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&body); err != nil {
		return nil, err
	}
	var out []animatedGroup
	for _, i := range body.Icons { // already ordered by popularity
		if !codepointRe.MatchString(i.Codepoint) || len(i.Categories) == 0 {
			continue
		}
		name := clip(i.Categories[0], 40)
		at := slices.IndexFunc(out, func(g animatedGroup) bool { return g.Name == name })
		if at < 0 {
			out, at = append(out, animatedGroup{Name: name}), len(out)
		}
		out[at].Items = append(out[at].Items, animatedItem{ID: i.Codepoint, Tags: clip(strings.ReplaceAll(strings.Join(i.Tags, " "), ":", ""), 80)})
	}
	return out, nil
}

func (s *Server) animatedStickers(w http.ResponseWriter, r *http.Request) error {
	var out []animatedGroup
	if !s.cacheGet("animated", &out) {
		fresh, err := fetchAnimated(r.Context())
		if err != nil || len(fresh) == 0 {
			if !s.cacheGet("animated:old", &out) {
				return &httpErr{503, "the sticker list is not available just now"}
			}
		} else {
			out = fresh
			s.cacheSet("animated", out, 7*24*time.Hour)
			s.cacheSet("animated:old", out, 90*24*time.Hour)
		}
	}
	w.Header().Set("Cache-Control", "private, max-age=86400")
	writeJSON(w, 200, out)
	return nil
}
