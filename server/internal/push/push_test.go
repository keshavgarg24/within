package push

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"errors"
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

func TestAPNsRichPayloadAndHeaders(t *testing.T) {
	var body map[string]any
	var h http.Header
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h = r.Header.Clone()
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &body)
	}))
	defer srv.Close()
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	a := &APNs{Key: key, KeyID: "K", TeamID: "T", Topic: "t", BaseURL: srv.URL, Client: srv.Client()}
	badge := 3
	if err := a.Send(context.Background(), "tok", Notification{Title: "Mum", Subtitle: "Home", Body: "Arrived", Category: "place", Level: LevelPassive,
		Sound: "none", Collapse: "place:1", Badge: &badge, Thread: "place:1"}); err != nil {
		t.Fatal(err)
	}
	aps := body["aps"].(map[string]any)
	if aps["category"] != "place" || aps["interruption-level"] != "passive" || aps["badge"] != float64(3) || aps["thread-id"] != "place:1" || aps["sound"] != nil {
		t.Fatalf("aps = %v", aps)
	}
	if aps["alert"].(map[string]any)["subtitle"] != "Home" || h.Get("apns-collapse-id") != "place:1" || h.Get("apns-expiration") == "" {
		t.Fatalf("alert/headers wrong: %v %v", aps["alert"], h)
	}
}

func TestFCMNotificationCarriesChannelAndPriority(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &got)
	}))
	defer srv.Close()
	f := &FCM{ProjectID: "p", BaseURL: srv.URL, Client: srv.Client()}
	if err := f.Send(context.Background(), "tok", Notification{Title: "SOS", Body: "Help", Critical: true, Category: "safety", Thread: "sos:1"}); err != nil {
		t.Fatal(err)
	}
	m := got["message"].(map[string]any)
	note := m["android"].(map[string]any)["notification"].(map[string]any)
	if note["channel_id"] != "safety" || note["notification_priority"] != "PRIORITY_MAX" || note["tag"] != "sos:1" || m["notification"].(map[string]any)["title"] != "SOS" {
		t.Fatalf("fcm = %v", m)
	}
}

func TestRouterReportsResultsAndRetriesTransient(t *testing.T) {
	calls := 0
	r := &Router{IOS: senderFunc(func(tok string) error {
		calls++
		if calls < 2 {
			return transient{errors.New("503")}
		}
		return nil
	})}
	res := r.Send(context.Background(), []Device{{"ios", "a"}, {"android", "b"}}, Notification{})
	if calls != 2 || res[0].Err != nil || !errors.Is(res[1].Err, ErrNoSender) {
		t.Fatalf("calls=%d res=%+v", calls, res)
	}
}
