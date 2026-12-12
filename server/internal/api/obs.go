package api

import (
	"crypto/subtle"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

var (
	mReqs = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "within_http_request_seconds", Help: "HTTP request latency",
		Buckets: []float64{.002, .005, .01, .025, .05, .1, .25, .5, 1, 2.5},
	}, []string{"method", "route", "status"})
	mWSConns     = prometheus.NewGauge(prometheus.GaugeOpts{Name: "within_ws_connections", Help: "Open WebSocket connections"})
	mPoints      = prometheus.NewCounter(prometheus.CounterOpts{Name: "within_location_points_total", Help: "Location points accepted"})
	mPushDropped = prometheus.NewCounter(prometheus.CounterOpts{Name: "within_push_dropped_total", Help: "Pushes dropped because the queue was full"})
	mMail        = prometheus.NewCounterVec(prometheus.CounterOpts{Name: "within_mail_total", Help: "Emails processed"}, []string{"status"})
	mJobs        = prometheus.NewCounterVec(prometheus.CounterOpts{Name: "within_job_runs_total", Help: "Background job runs"}, []string{"job", "ok"})
	mBusDropped  = prometheus.NewCounter(prometheus.CounterOpts{Name: "within_bus_dropped_total", Help: "Cross-instance frames dropped because Redis was slow"})
	mPush        = prometheus.NewCounterVec(prometheus.CounterOpts{Name: "within_push_total", Help: "Push notifications attempted"}, []string{"platform"})
)

var (
	mIngest = prometheus.NewHistogram(prometheus.HistogramOpts{Name: "within_ingest_seconds", Help: "Location ingest duration (excluding fan-out)",
		Buckets: []float64{.001, .002, .005, .01, .025, .05, .1, .25, .5, 1, 2.5}})
	mSend = prometheus.NewHistogram(prometheus.HistogramOpts{Name: "within_chat_send_seconds", Help: "Chat send duration",
		Buckets: []float64{.001, .002, .005, .01, .025, .05, .1, .25, .5, 1, 2.5}})
)

func init() {
	prometheus.MustRegister(mReqs, mWSConns, mPoints, mPush, mIngest, mSend, mBusDropped, mPushDropped, mMail, mJobs)
}

// RegisterPoolMetrics exposes database pool saturation (the first thing to check when latency rises).
func (s *Server) RegisterPoolMetrics() {
	g := func(name, help string, f func() float64) {
		prometheus.MustRegister(prometheus.NewGaugeFunc(prometheus.GaugeOpts{Name: name, Help: help}, f))
	}
	g("within_db_pool_acquired", "Connections in use", func() float64 { return float64(s.DB.Stat().AcquiredConns()) })
	g("within_db_pool_max", "Pool size", func() float64 { return float64(s.DB.Stat().MaxConns()) })
	g("within_db_pool_wait_seconds_total", "Total time spent waiting for a connection", func() float64 { return s.DB.Stat().AcquireDuration().Seconds() })
	g("within_db_pool_empty_acquires_total", "Acquires that had to wait for a free connection", func() float64 { return float64(s.DB.Stat().EmptyAcquireCount()) })
}

type ctxReqID struct{}

// Handler assembles the full HTTP stack.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /readyz", s.readyz)
	mux.Handle("GET /metrics", s.loopbackOnly(promhttp.Handler()))
	s.routes(mux)
	return s.observe(s.originGuard(secure(compress(s.readOnly(mux)))))
}

// readyz verifies the dependencies this instance needs to serve traffic.
func (s *Server) readyz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := rctx()
	defer cancel()
	if err := s.DB.Ping(r.Context()); err != nil {
		http.Error(w, "db unavailable", 503)
		return
	}
	if err := s.Redis.Ping(ctx).Err(); err != nil {
		http.Error(w, "redis unavailable", 503)
		return
	}
	w.Write([]byte("ready"))
}

// loopbackOnly restricts an endpoint to requests made on the instance itself (never through the proxy).
func (s *Server) loopbackOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h, _, _ := net.SplitHostPort(r.RemoteAddr)
		if ip := net.ParseIP(h); ip == nil || !ip.IsLoopback() || r.Header.Get("X-Forwarded-For") != "" {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// originGuard refuses requests that did not come through CloudFront (which injects the shared secret).
func (s *Server) originGuard(next http.Handler) http.Handler {
	if s.OriginSecret == "" {
		return next
	}
	want := []byte(s.OriginSecret)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/healthz", "/readyz", "/metrics":
			next.ServeHTTP(w, r)
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Origin-Secret")), want) != 1 {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(c int)           { w.code = c; w.ResponseWriter.WriteHeader(c) }
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// observe adds a request id, structured access logs and latency metrics.
func (s *Server) observe(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		id := uuid.NewString()
		w.Header().Set("X-Request-Id", id)
		sw := &statusWriter{ResponseWriter: w, code: 200}
		next.ServeHTTP(sw, r)
		route := r.Pattern
		if route == "" {
			route = "unmatched"
		}
		if route != "GET /metrics" && route != "GET /healthz" {
			mReqs.WithLabelValues(r.Method, route, strconv.Itoa(sw.code)).Observe(time.Since(start).Seconds())
			logRequest(id, r, sw.code, time.Since(start))
		}
	})
}
