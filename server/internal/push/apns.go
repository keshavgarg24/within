package push

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// APNs sends via Apple's HTTP/2 provider API using token (.p8) authentication.
type APNs struct {
	Key     *ecdsa.PrivateKey
	KeyID   string
	TeamID  string
	Topic   string // bundle id
	BaseURL string // https://api.push.apple.com or the sandbox host
	Client  *http.Client

	mu      sync.Mutex
	jwt     string
	jwtTime time.Time
}

const (
	apnsProd    = "https://api.push.apple.com"
	apnsSandbox = "https://api.sandbox.push.apple.com"
)

// NewAPNs loads a .p8 file. prod=false targets the sandbox (development-signed builds).
func NewAPNs(keyPath, keyID, teamID, topic string, prod bool) (*APNs, error) {
	raw, err := os.ReadFile(keyPath)
	if err != nil {
		return nil, err
	}
	block, _ := pem.Decode(raw)
	if block == nil {
		return nil, errors.New("apns: key file is not PEM")
	}
	k, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	ek, ok := k.(*ecdsa.PrivateKey)
	if !ok {
		return nil, errors.New("apns: key is not ECDSA")
	}
	base := apnsSandbox
	if prod {
		base = apnsProd
	}
	return &APNs{Key: ek, KeyID: keyID, TeamID: teamID, Topic: topic, BaseURL: base,
		Client: &http.Client{Timeout: 10 * time.Second}}, nil
}

// token returns a provider JWT, refreshed every 40 minutes (Apple requires 20-60).
func (a *APNs) token() (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.jwt != "" && time.Since(a.jwtTime) < 40*time.Minute {
		return a.jwt, nil
	}
	t := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.MapClaims{"iss": a.TeamID, "iat": time.Now().Unix()})
	t.Header["kid"] = a.KeyID
	s, err := t.SignedString(a.Key)
	if err != nil {
		return "", err
	}
	a.jwt, a.jwtTime = s, time.Now()
	return s, nil
}

func (a *APNs) Send(ctx context.Context, deviceToken string, n Notification) error {
	aps := map[string]any{}
	pushType, priority := "alert", "10"
	if n.Silent {
		aps["content-available"] = 1
		pushType, priority = "background", "5"
	} else {
		alert := map[string]string{"title": n.Title, "body": n.Body}
		if n.Subtitle != "" {
			alert["subtitle"] = n.Subtitle
		}
		aps["alert"] = alert
		aps["mutable-content"] = 1
		if n.Data["type"] == "msg" {
			aps["content-available"] = 1 // lets the app fetch the message and tell the sender it arrived, even when closed
		}
		if n.Sound != "none" {
			if n.Sound == "" {
				aps["sound"] = "within.wav"
			} else {
				aps["sound"] = n.Sound
			}
		}
		if n.Thread != "" {
			aps["thread-id"] = n.Thread
		}
		if n.Category != "" {
			aps["category"] = n.Category
		}
		if n.Badge != nil {
			aps["badge"] = *n.Badge
		}
		lvl := n.level()
		aps["interruption-level"] = lvl
		switch lvl {
		case LevelTimeSensitive:
			aps["relevance-score"] = 1.0
		case LevelPassive:
			aps["relevance-score"] = 0.2
			priority = "5"
		default:
			aps["relevance-score"] = 0.6
		}
	}
	payload := map[string]any{"aps": aps}
	for k, v := range n.Data {
		if k != "aps" {
			payload[k] = v
		}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	h := map[string]string{"apns-topic": a.Topic, "apns-push-type": pushType, "apns-priority": priority}
	if n.Silent {
		h["apns-expiration"] = "0"
	} else {
		h["apns-expiration"] = strconv.FormatInt(time.Now().Add(n.ttl()).Unix(), 10)
	}
	if n.Collapse != "" {
		h["apns-collapse-id"] = n.Collapse
	}
	return a.post(ctx, deviceToken, body, h)
}

// SendLive starts, updates or ends a Live Activity.
func (a *APNs) SendLive(ctx context.Context, token string, act Activity) error {
	body, err := activityPayload(act, time.Now())
	if err != nil {
		return err
	}
	priority := "10"
	if act.Event == "update" {
		priority = "5" // does not count against the system's update budget
	}
	return a.post(ctx, token, body, map[string]string{
		"apns-topic": a.Topic + ".push-type.liveactivity", "apns-push-type": "liveactivity", "apns-priority": priority})
}

func (a *APNs) post(ctx context.Context, deviceToken string, body []byte, headers map[string]string) error {
	jwtTok, err := a.token()
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.BaseURL+"/3/device/"+deviceToken, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("authorization", "bearer "+jwtTok)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := a.Client.Do(req)
	if err != nil {
		return transient{err}
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		io.Copy(io.Discard, resp.Body)
		return nil
	}
	var e struct {
		Reason string `json:"reason"`
	}
	json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&e)
	if resp.StatusCode == http.StatusGone || e.Reason == "BadDeviceToken" || e.Reason == "Unregistered" || e.Reason == "DeviceTokenNotForTopic" {
		return ErrBadToken
	}
	err = fmt.Errorf("apns: status %d reason %q", resp.StatusCode, e.Reason)
	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		return transient{err}
	}
	return err
}
