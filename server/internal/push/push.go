// Package push delivers notifications through APNs (iOS) and FCM (Android).
package push

import (
	"context"
	"errors"
	"log/slog"
	"time"
)

// Interruption levels, from quietest to loudest. Safety alerts use LevelTimeSensitive.
const (
	LevelPassive       = "passive"
	LevelActive        = "active"
	LevelTimeSensitive = "time-sensitive"
)

// Notification is the platform-neutral payload.
type Notification struct {
	Title    string
	Subtitle string
	Body     string
	Thread   string            // groups notifications (APNs thread-id / Android tag)
	Data     map[string]string // delivered to the app for deep links
	Silent   bool              // data-only wake-up (location request)
	Critical bool              // shorthand for LevelTimeSensitive
	Level    string            // passive | active | time-sensitive (default active)
	Category string            // action buttons on iOS (e.g. "message"); also picks the Android channel
	Channel  string            // Android channel id; defaults to Category, then "general"
	Sound    string            // "" = default, "none" = silent banner
	Collapse string            // a newer notification with the same key replaces the older one
	Badge    *int              // app icon badge (iOS)
	TTL      time.Duration     // how long the provider keeps trying (default 1 hour)
}

// level resolves Level and Critical.
func (n Notification) level() string {
	if n.Critical {
		return LevelTimeSensitive
	}
	if n.Level == "" {
		return LevelActive
	}
	return n.Level
}

func (n Notification) channel() string {
	switch {
	case n.Channel != "":
		return n.Channel
	case n.Category != "":
		return n.Category
	}
	return "general"
}

func (n Notification) ttl() time.Duration {
	if n.TTL > 0 {
		return n.TTL
	}
	return time.Hour
}

// Device is one registered push endpoint.
type Device struct {
	Platform string // "ios" | "android"
	Token    string
}

// Result is the outcome for one device.
type Result struct {
	Device Device
	Err    error // nil on success; ErrNoSender when the platform is not configured
}

// ErrBadToken means the platform says the token is permanently invalid.
var ErrBadToken = errors.New("push: token is no longer valid")

// ErrNoSender means no provider is configured for the platform.
var ErrNoSender = errors.New("push: platform not configured")

// Sender sends to a single device of one platform.
type Sender interface {
	Send(ctx context.Context, token string, n Notification) error
}

// Router fans a notification out to devices, picking the right Sender per platform.
type Router struct {
	IOS, Android Sender
	// OnBadToken is called so the caller can delete dead tokens.
	OnBadToken func(token string)
}

// Send delivers to every device; failures never abort other deliveries. It returns one result per device.
func (r *Router) Send(ctx context.Context, devices []Device, n Notification) []Result {
	out := make([]Result, 0, len(devices))
	for _, d := range devices {
		var s Sender
		switch d.Platform {
		case "ios":
			s = r.IOS
		case "android":
			s = r.Android
		}
		if s == nil {
			out = append(out, Result{d, ErrNoSender})
			continue
		}
		err := retry(ctx, func() error { return s.Send(ctx, d.Token, n) })
		if err != nil {
			if errors.Is(err, ErrBadToken) && r.OnBadToken != nil {
				r.OnBadToken(d.Token)
			} else if !errors.Is(err, ErrBadToken) {
				slog.Warn("push failed", "platform", d.Platform, "err", err)
			}
		}
		out = append(out, Result{d, err})
	}
	return out
}

// transient errors (network trouble, provider 5xx or 429) are retried twice with a short backoff.
type transient struct{ error }

func (t transient) Unwrap() error { return t.error }

func retry(ctx context.Context, f func() error) error {
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if err = f(); err == nil || errors.Is(err, ErrBadToken) {
			return err
		}
		var t transient
		if !errors.As(err, &t) {
			return err
		}
		select {
		case <-ctx.Done():
			return err
		case <-time.After(time.Duration(attempt+1) * 400 * time.Millisecond):
		}
	}
	return err
}
