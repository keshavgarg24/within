package api

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCompressOnlyWhatHelps(t *testing.T) {
	big := strings.Repeat(`{"a":"b"}`, 400)
	h := compress(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(201)
		if r.URL.Path == "/small" {
			io.WriteString(w, "{}")
			return
		}
		io.WriteString(w, big)
	}))
	get := func(path, accept string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", path, nil)
		req.Header.Set("Accept-Encoding", accept)
		h.ServeHTTP(rec, req)
		return rec
	}
	res := get("/v1/rooms", "gzip")
	if res.Code != 201 || res.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("not compressed: %d %v", res.Code, res.Header())
	}
	zr, err := gzip.NewReader(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := io.ReadAll(zr); string(b) != big {
		t.Fatal("body changed")
	}
	for _, c := range []struct{ path, accept string }{{"/small", "gzip"}, {"/v1/rooms", ""}, {"/v1/auth/login", "gzip"}} {
		if r := get(c.path, c.accept); r.Header().Get("Content-Encoding") != "" || r.Code != 201 {
			t.Fatalf("%+v was compressed or lost its status", c)
		}
	}
}
