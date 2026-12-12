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

// OpenMoji's extra pictures (beyond the Unicode emoji): hundreds of everyday objects, signs and small scenes, CC BY-SA 4.0.
// Company logos are left out.
var openmojiIndex = "https://cdn.jsdelivr.net/gh/hfg-gmuend/openmoji@15.1.0/data/openmoji.json"

func fetchOpenMojiExtras(ctx context.Context) ([]animatedGroup, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, openmojiIndex, nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, &httpErr{503, "the sticker list is not available"}
	}
	var all []struct {
		Hexcode    string `json:"hexcode"`
		Annotation string `json:"annotation"`
		Group      string `json:"group"`
		Subgroups  string `json:"subgroups"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 6<<20)).Decode(&all); err != nil {
		return nil, err
	}
	var out []animatedGroup
	for _, e := range all {
		if e.Group != "extras-openmoji" || e.Subgroups == "brand" || !regexp.MustCompile(`^[0-9A-F]{4,6}$`).MatchString(e.Hexcode) {
			continue
		}
		name := strings.ReplaceAll(strings.Title(strings.ReplaceAll(e.Subgroups, "-", " ")), "Ui Element", "Symbols")
		at := slices.IndexFunc(out, func(g animatedGroup) bool { return g.Name == name })
		if at < 0 {
			out, at = append(out, animatedGroup{Name: name}), len(out)
		}
		out[at].Items = append(out[at].Items, animatedItem{ID: strings.ToLower(e.Hexcode), Tags: clip(strings.ToLower(e.Annotation), 80)})
	}
	return out, nil
}

func (s *Server) openmojiExtras(w http.ResponseWriter, r *http.Request) error {
	var out []animatedGroup
	if !s.cacheGet("omx", &out) {
		fresh, err := fetchOpenMojiExtras(r.Context())
		if err != nil || len(fresh) == 0 {
			if !s.cacheGet("omx:old", &out) {
				return &httpErr{503, "the sticker list is not available just now"}
			}
		} else {
			out = fresh
			s.cacheSet("omx", out, 7*24*time.Hour)
			s.cacheSet("omx:old", out, 90*24*time.Hour)
		}
	}
	w.Header().Set("Cache-Control", "private, max-age=86400")
	writeJSON(w, 200, out)
	return nil
}

// Microsoft's Fluent Emoji, the animated 3D set (MIT): another thousand-odd animated stickers beyond Noto's. The list is
// read from the published repository once a week; each picture is served by the CDN and kept on the phone.
var fluentIndex = "https://data.jsdelivr.com/v1/packages/gh/microsoft/fluentui-emoji-animated@main?structure=flat"

var fluentNameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 \-]{1,38}$`)

func fetchFluent(ctx context.Context) ([]animatedGroup, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fluentIndex, nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, &httpErr{503, "the sticker list is not available"}
	}
	var body struct {
		Files []struct {
			Name string `json:"name"`
		} `json:"files"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(&body); err != nil {
		return nil, err
	}
	buckets := [][]animatedItem{nil, nil, nil, nil}
	for _, f := range body.Files {
		// only the default skin tone: /assets/<Name>/animated/<name>_animated.png
		parts := strings.Split(strings.TrimPrefix(f.Name, "/"), "/")
		if len(parts) != 4 || parts[0] != "assets" || parts[2] != "animated" || !fluentNameRe.MatchString(parts[1]) {
			continue
		}
		if parts[3] != strings.ToLower(strings.ReplaceAll(parts[1], " ", "_"))+"_animated.png" {
			continue
		}
		b := 3
		switch c := strings.ToUpper(parts[1][:1]); {
		case c < "G":
			b = 0
		case c < "N":
			b = 1
		case c < "T":
			b = 2
		}
		buckets[b] = append(buckets[b], animatedItem{ID: parts[1], Tags: strings.ToLower(parts[1])})
	}
	var out []animatedGroup
	for i, name := range []string{"A to F", "G to M", "N to S", "T to Z"} {
		if len(buckets[i]) > 0 {
			out = append(out, animatedGroup{Name: name, Items: buckets[i]})
		}
	}
	return out, nil
}

func (s *Server) fluentStickers(w http.ResponseWriter, r *http.Request) error {
	var out []animatedGroup
	if !s.cacheGet("fluent", &out) {
		fresh, err := fetchFluent(r.Context())
		if err != nil || len(fresh) == 0 {
			if !s.cacheGet("fluent:old", &out) {
				return &httpErr{503, "the sticker list is not available just now"}
			}
		} else {
			out = fresh
			s.cacheSet("fluent", out, 7*24*time.Hour)
			s.cacheSet("fluent:old", out, 90*24*time.Hour)
		}
	}
	w.Header().Set("Cache-Control", "private, max-age=86400")
	writeJSON(w, 200, out)
	return nil
}
