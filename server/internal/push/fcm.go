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
	android := map[string]any{"priority": "high"}
	if n.Silent {
		// Data-only: the app wakes and reports location without showing anything.
		data["silent"] = "1"
	} else {
		// Data-only too, so the app builds the notification and can style it; title/body ride in data.
		data["title"], data["body"] = n.Title, n.Body
		if n.Thread != "" {
			data["thread"] = n.Thread
		}
		if n.Critical {
			data["critical"] = "1"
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
		return err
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
	return fmt.Errorf("fcm: status %d: %s", resp.StatusCode, e.Error.Status)
}
