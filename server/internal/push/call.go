package push

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"time"
)

// CallEvent rings a phone (or stops it ringing). The field names are the ones the app's call module parses natively,
// before any JavaScript runs.
type CallEvent struct {
	EventID      string            `json:"eventId"`
	ServerCallID string            `json:"serverCallId"`
	HasVideo     bool              `json:"hasVideo"`
	SupportsDTMF bool              `json:"supportsDTMF"`
	StartedAt    string            `json:"startedAt"`
	Caller       CallCaller        `json:"caller"`
	Metadata     map[string]string `json:"metadata,omitempty"`
}

type CallCaller struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
}

// callSender is a platform that can deliver a ring. messageType is "incomingCall" or "callEnded".
type callSender interface {
	SendCall(ctx context.Context, token, messageType string, ev CallEvent) error
}

// SendCall rings or un-rings devices. Apple requires every VoIP push to show a call, so "callEnded" only goes to
// Android; iPhones learn that a call ended over the live socket.
func (r *Router) SendCall(ctx context.Context, devices []Device, messageType string, ev CallEvent) {
	for _, d := range devices {
		var s Sender
		switch {
		case d.Platform == "ios" && messageType == "incomingCall":
			s = r.IOS
		case d.Platform == "android":
			s = r.Android
		}
		cs, ok := s.(callSender)
		if !ok {
			continue
		}
		if err := retry(ctx, func() error { return cs.SendCall(ctx, d.Token, messageType, ev) }); err != nil {
			slog.Warn("call push failed", "platform", d.Platform, "err", err)
		}
	}
}

// SendCall delivers a VoIP push, which wakes the app even when it is closed.
func (a *APNs) SendCall(ctx context.Context, token, messageType string, ev CallEvent) error {
	body, err := json.Marshal(map[string]any{messageType: ev})
	if err != nil {
		return err
	}
	return a.post(ctx, token, body, map[string]string{
		"apns-topic": a.Topic + ".voip", "apns-push-type": "voip", "apns-priority": "10",
		"apns-expiration": strconv.FormatInt(time.Now().Add(30*time.Second).Unix(), 10),
	})
}

// SendCall delivers a high-priority data message that the call module turns into the system call screen.
func (f *FCM) SendCall(ctx context.Context, token, messageType string, ev CallEvent) error {
	payload, err := json.Marshal(ev)
	if err != nil {
		return err
	}
	body, err := json.Marshal(map[string]any{"message": map[string]any{
		"token":   token,
		"data":    map[string]string{"messageType": messageType, messageType: string(payload)},
		"android": map[string]any{"priority": "high", "ttl": "30s"},
	}})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, fmt.Sprintf("%s/v1/projects/%s/messages:send", f.BaseURL, f.ProjectID), bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := f.Client.Do(req)
	if err != nil {
		return transient{err}
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	switch {
	case resp.StatusCode == http.StatusOK:
		return nil
	case resp.StatusCode == http.StatusNotFound:
		return ErrBadToken
	case resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500:
		return transient{fmt.Errorf("fcm: status %d", resp.StatusCode)}
	}
	return fmt.Errorf("fcm: status %d", resp.StatusCode)
}
