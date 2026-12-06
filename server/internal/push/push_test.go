package push

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAPNsAlertAndBadToken(t *testing.T) {
	var gotPath, gotTopic, gotType string
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath, gotTopic, gotType = r.URL.Path, r.Header.Get("apns-topic"), r.Header.Get("apns-push-type")
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &gotBody)
		if r.URL.Path == "/3/device/dead" {
			w.WriteHeader(410)
			w.Write([]byte(`{"reason":"Unregistered"}`))
			return
		}
		w.WriteHeader(200)
	}))
	defer srv.Close()
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	a := &APNs{Key: key, KeyID: "KID", TeamID: "TID", Topic: "app.within.private", BaseURL: srv.URL, Client: srv.Client()}

	err := a.Send(context.Background(), "abc", Notification{Title: "Mum", Body: "Arrived home", Critical: true, Data: map[string]string{"room": "r1"}})
	if err != nil || gotPath != "/3/device/abc" || gotTopic != "app.within.private" || gotType != "alert" {
		t.Fatalf("err=%v path=%s topic=%s type=%s", err, gotPath, gotTopic, gotType)
	}
	aps := gotBody["aps"].(map[string]any)
	if aps["interruption-level"] != "time-sensitive" || gotBody["room"] != "r1" {
		t.Fatalf("bad payload %v", gotBody)
	}
	if err := a.Send(context.Background(), "abc", Notification{Silent: true}); err != nil || gotType != "background" {
		t.Fatalf("silent push wrong: %v %s", err, gotType)
	}
	if err := a.Send(context.Background(), "dead", Notification{Title: "x"}); err != ErrBadToken {
		t.Fatalf("want ErrBadToken got %v", err)
	}
}

func TestFCMSilentAndUnregistered(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &got)
		if got["message"].(map[string]any)["token"] == "dead" {
			w.WriteHeader(404)
			w.Write([]byte(`{"error":{"status":"UNREGISTERED"}}`))
			return
		}
	}))
	defer srv.Close()
	f := &FCM{ProjectID: "p", BaseURL: srv.URL, Client: srv.Client()}
	if err := f.Send(context.Background(), "tok", Notification{Silent: true}); err != nil {
		t.Fatal(err)
	}
	if got["message"].(map[string]any)["data"].(map[string]any)["silent"] != "1" {
		t.Fatalf("not silent: %v", got)
	}
	if err := f.Send(context.Background(), "dead", Notification{Title: "x"}); err != ErrBadToken {
		t.Fatalf("want ErrBadToken got %v", err)
	}
}

func TestRouterDropsBadTokenAndContinues(t *testing.T) {
	var removed []string
	sent := 0
	r := &Router{
		IOS: senderFunc(func(tok string) error {
			if tok == "bad" {
				return ErrBadToken
			}
			sent++
			return nil
		}),
		OnBadToken: func(t string) { removed = append(removed, t) },
	}
	r.Send(context.Background(), []Device{{"ios", "bad"}, {"ios", "ok"}, {"android", "nosender"}}, Notification{})
	if sent != 1 || len(removed) != 1 || removed[0] != "bad" {
		t.Fatalf("sent=%d removed=%v", sent, removed)
	}
}

type senderFunc func(tok string) error

func (f senderFunc) Send(_ context.Context, tok string, _ Notification) error { return f(tok) }
