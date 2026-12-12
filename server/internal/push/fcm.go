package push

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
)

// FCM sends through the Firebase Cloud Messaging HTTP v1 API.
type FCM struct {
	ProjectID string
	BaseURL   string // https://fcm.googleapis.com
	Client    *http.Client
}

// NewFCM builds a sender from a Firebase service-account JSON file.
func NewFCM(ctx context.Context, credsPath string) (*FCM, error) {
	raw, err := os.ReadFile(credsPath)
	if err != nil {
		return nil, err
	}
	var meta struct {
		ProjectID string `json:"project_id"`
	}
	if err := json.Unmarshal(raw, &meta); err != nil || meta.ProjectID == "" {
		return nil, fmt.Errorf("fcm: bad credentials file")
	}
	cfg, err := google.JWTConfigFromJSON(raw, "https://www.googleapis.com/auth/firebase.messaging")
	if err != nil {
		return nil, err
	}
	hc := oauth2.NewClient(ctx, cfg.TokenSource(ctx))
	hc.Timeout = 10 * time.Second
	return &FCM{ProjectID: meta.ProjectID, BaseURL: "https://fcm.googleapis.com", Client: hc}, nil
}

func (f *FCM) Send(ctx context.Context, token string, n Notification) error {
	data := map[string]string{}
	for k, v := range n.Data {
		data[k] = v
	}
	msg := map[string]any{"token": token, "data": data}
	android := map[string]any{"priority": "high", "ttl": fmt.Sprintf("%ds", int(n.ttl().Seconds()))}
	if n.Silent {
		// Data-only: the app wakes and reports location without showing anything.
		data["silent"] = "1"
	} else {
		// A notification message is shown by the system even when the app is not running.
		data["title"], data["body"] = n.Title, n.Body
		note := map[string]any{
			"channel_id": n.channel(), "color": "#a63d60", "icon": "notification_icon",
			"visibility": "private", "default_vibrate_timings": true,
		}
		if n.Sound != "none" {
			note["sound"] = "within"
			if n.Sound == "default" {
				note["sound"] = "default"
			}
		}
		if n.Thread != "" {
			note["tag"] = n.Thread
		}
		if n.level() == LevelTimeSensitive {
			note["notification_priority"] = "PRIORITY_MAX"
		} else if n.level() == LevelPassive {
			note["notification_priority"] = "PRIORITY_LOW"
			android["priority"] = "normal"
		}
		android["notification"] = note
		title := n.Title
		if n.Subtitle != "" {
			title += " · " + n.Subtitle
		}
		msg["notification"] = map[string]string{"title": title, "body": n.Body}
		if n.Collapse != "" {
			android["collapse_key"] = n.Collapse
		}
	}
	msg["android"] = android
	body, err := json.Marshal(map[string]any{"message": msg})
	if err != nil {
		return err
	}
	url := fmt.Sprintf("%s/v1/projects/%s/messages:send", f.BaseURL, f.ProjectID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := f.Client.Do(req)
	if err != nil {
		return transient{err}
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		io.Copy(io.Discard, resp.Body)
		return nil
	}
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	var e struct {
		Error struct {
			Status string `json:"status"`
		} `json:"error"`
	}
	json.Unmarshal(b, &e)
	if resp.StatusCode == http.StatusNotFound || e.Error.Status == "UNREGISTERED" || e.Error.Status == "INVALID_ARGUMENT" {
		return ErrBadToken
	}
	err = fmt.Errorf("fcm: status %d: %s", resp.StatusCode, e.Error.Status)
	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		return transient{err}
	}
	return err
}
