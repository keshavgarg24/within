// Package push delivers notifications through APNs (iOS) and FCM (Android).
package push

import (
	"context"
	"errors"
	"log/slog"
)

// Notification is the platform-neutral payload.
type Notification struct {
	Title    string
	Body     string
	Thread   string            // groups notifications (APNs thread-id / Android tag)
	Data     map[string]string // delivered to the app for deep links
	Silent   bool              // data-only wake-up (location request)
	Critical bool              // time-sensitive (SOS, crash): high priority, bypasses Focus where allowed
}

// Device is one registered push endpoint.
type Device struct {
	Platform string // "ios" | "android"
	Token    string
}

// ErrBadToken means the platform says the token is permanently invalid.
var ErrBadToken = errors.New("push: token is no longer valid")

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

// Send delivers to every device; failures are logged and never abort other deliveries.
func (r *Router) Send(ctx context.Context, devices []Device, n Notification) {
	for _, d := range devices {
		var s Sender
		switch d.Platform {
		case "ios":
			s = r.IOS
		case "android":
			s = r.Android
		}
		if s == nil {
			continue
		}
		if err := s.Send(ctx, d.Token, n); err != nil {
			if errors.Is(err, ErrBadToken) && r.OnBadToken != nil {
				r.OnBadToken(d.Token)
				continue
			}
			slog.Warn("push failed", "platform", d.Platform, "err", err)
		}
	}
}
