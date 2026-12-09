package push

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"
)

// ActivityName is the Live Activity registered by the app (createLiveActivity in app/src/widgets).
const ActivityName = "FamilyActivity"

// Activity is one ActivityKit push.
type Activity struct {
	Event string         // start | update | end
	Props map[string]any // rendered by the widget extension
	URL   string         // deep link, start only
	Title string         // start only: the alert Apple requires
	Body  string
}

// LiveSender is implemented by senders that can drive Live Activities (APNs).
type LiveSender interface {
	SendLive(ctx context.Context, token string, a Activity) error
}

func activityPayload(a Activity, now time.Time) ([]byte, error) {
	props, err := json.Marshal(a.Props)
	if err != nil {
		return nil, err
	}
	aps := map[string]any{
		"timestamp":     now.Unix(),
		"event":         a.Event,
		"content-state": map[string]string{"name": ActivityName, "props": string(props)},
	}
	switch a.Event {
	case "start":
		aps["attributes-type"] = "LiveActivityAttributes"
		aps["attributes"] = map[string]string{"url": a.URL}
		aps["alert"] = map[string]string{"title": a.Title, "body": a.Body}
		aps["input-push-token"] = 1
		aps["stale-date"] = now.Add(time.Hour).Unix()
	case "end":
		aps["dismissal-date"] = now.Add(5 * time.Minute).Unix()
	}
	return json.Marshal(map[string]any{"aps": aps})
}

// SendLive sends to the tokens that can take it; dead tokens are reported through OnBadToken.
func (r *Router) SendLive(ctx context.Context, tokens []string, a Activity) {
	s, ok := r.IOS.(LiveSender)
	if !ok {
		return
	}
	for _, t := range tokens {
		if err := s.SendLive(ctx, t, a); err != nil {
			if errors.Is(err, ErrBadToken) && r.OnBadToken != nil {
				r.OnBadToken(t)
				continue
			}
			slog.Warn("live activity push failed", "event", a.Event, "err", err)
		}
	}
}
