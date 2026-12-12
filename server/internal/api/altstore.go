package api

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"
)

// The AltStore / SideStore "source" for the iPhone app. Apple only allows wide distribution through the App Store, which
// needs a paid developer account. Until then, people who use AltStore or SideStore can add this address as a source and
// install and update Within from the signed-by-you-on-your-phone file published on GitHub. Push notifications and a few
// other features need a paid account and do not work for apps installed this way.

const defaultIPA = "https://github.com/keshavgarg24/within/releases/latest/download/within-ios.ipa"

func (s *Server) altSource(w http.ResponseWriter, r *http.Request) {
	cfg := s.appConfig(r.Context())
	size, _ := strconv.Atoi(cfg["ios_ipa_size"])
	version := firstOf(cfg["ios_version"], firstOf(cfg["android_version"], "1.0.0"))
	base := s.PublicURL
	out := map[string]any{
		"name": "Within", "identifier": "com.keshavgarg.within.source", "subtitle": "A private map, chat and safety app for your people",
		"description": "Install Within on your iPhone without the App Store.", "sourceURL": base + "/altstore.json", "website": base,
		"iconURL": base + "/site/icon.png", "tintColor": "a63d60",
		"apps": []any{map[string]any{
			"name": "Within", "bundleIdentifier": "com.keshavgarg.within", "developerName": "Keshav Garg",
			"subtitle": "Your people, close and private", "iconURL": base + "/site/icon.png", "tintColor": "a63d60",
			"localizedDescription": "See where your family and friends are, chat, call and keep each other safe. Free and ad-free. Installed this way, push notifications and a few Apple-only features are not available.",
			"versions": []any{map[string]any{
				"version": version, "date": time.Now().UTC().Format("2006-01-02"), "size": size, "minOSVersion": "16.0",
				"downloadURL": firstOf(cfg["ios_ipa_url"], defaultIPA),
			}},
		}},
		"news": []any{},
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=600")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	json.NewEncoder(w).Encode(out)
}
