package api

import (
	"net/http"
	"strings"
)

// Read-only mode is the switch used while the service is moved to another AWS account. While it is on, everything that
// only reads keeps working (the map, chats, the feed), and anything that writes is turned away with a short "try again
// shortly". The apps keep what they could not send (messages, locations) and send it again, so nothing is lost and nobody
// sees an outage. Sign-in and the admin console stay open, so the switch can always be turned off again.
//
// It is the console setting "read_only" = "on".

func (s *Server) readOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			next.ServeHTTP(w, r)
			return
		}
		p := r.URL.Path
		if !strings.HasPrefix(p, "/v1/") || strings.HasPrefix(p, "/v1/admin") || strings.HasPrefix(p, "/v1/auth/") {
			next.ServeHTTP(w, r)
			return
		}
		if s.appConfig(r.Context())["read_only"] == "on" {
			w.Header().Set("Retry-After", "20")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusServiceUnavailable)
			w.Write([]byte(`{"error":"read_only"}`))
			return
		}
		next.ServeHTTP(w, r)
	})
}
