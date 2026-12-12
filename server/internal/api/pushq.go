package api

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/push"
)

// Push categories people can switch on and off (account notices are always delivered).
var PushCategories = []string{"safety", "battery", "places", "driving", "messages", "social", "circle", "reminders", "digest", "announcements"}

// typeCategory maps a notification's data.type to the preference category that governs it.
var typeCategory = map[string]string{
	"sos": "safety", "crash": "safety", "checkin": "safety", "checkin_request": "safety", "overdue": "safety",
	"phone_off": "safety", "location_off": "safety", "location_on": "safety",
	"low_battery": "battery",
	"arrive":      "places", "leave": "places", "place_added": "places", "meetup": "places", "meetup_arrive": "places",
	"place_idea": "places", "drive_start": "driving", "drive_end": "driving", "speeding": "driving", "drive_report": "driving",
	"msg": "messages", "reaction": "messages", "room_added": "messages",
	"friend_request": "social", "friend_accepted": "social", "post_like": "social", "post_comment": "social", "story_react": "social",
	"join": "circle", "member_left": "circle", "join_request": "circle", "join_approved": "circle", "role": "circle",
	"pet_care": "circle", "list": "circle", "gathering": "circle", "journey_start": "circle", "journey_end": "circle",
	"sharing": "circle", "circle_update": "circle", "removed": "circle",
	"new_post": "social", "new_story": "social",
	"reminder": "reminders", "message_nudge": "reminders", "digest": "digest", "broadcast": "announcements",
	"account": "account", "limit": "account",
}

// iosAction is the iOS notification category (action buttons) for a type.
var iosAction = map[string]string{
	"msg": "message", "sos": "sos", "crash": "sos", "checkin_request": "checkin_request",
	"friend_request": "friend_request", "join_request": "join_request", "overdue": "sos",
}

func categoryOf(n push.Notification) string {
	if n.Channel != "" {
		return n.Channel
	}
	if c, ok := typeCategory[n.Data["type"]]; ok {
		return c
	}
	return "circle"
}

// androidChannel maps a category to the Android channel that shows it. "news" and "friends" replace two channels that
// were created silent: a channel's loudness cannot be changed once a phone has it.
func androidChannel(cat string) string {
	switch cat {
	case "announcements":
		return "news"
	case "social":
		return "friends"
	}
	return cat
}

func levelFor(cat string) string {
	switch cat {
	case "safety":
		return push.LevelTimeSensitive
	case "digest":
		return push.LevelPassive
	}
	return push.LevelActive
}

type pushJob struct {
	users []uuid.UUID
	n     push.Notification
	force bool
}

// enqueuePush hands a notification to the worker pool. It never blocks the request: when the queue is full the
// push is dropped (the live socket and the inbox still carry the event).
func (s *Server) enqueuePush(users []uuid.UUID, n push.Notification, force bool) {
	if s.Push == nil || len(users) == 0 {
		return
	}
	s.bg.Add(1)
	select {
	case s.pushq <- pushJob{users, n, force}:
	default:
		s.bg.Done()
		mPushDropped.Inc()
		slog.Warn("push queue full, dropping notification", "type", n.Data["type"])
	}
}

func (s *Server) pushWorker(ctx context.Context, wg *sync.WaitGroup) {
	defer wg.Done()
	for {
		select {
		case <-ctx.Done():
			return
		case j := <-s.pushq:
			func() {
				defer s.bg.Done()
				c, cancel := context.WithTimeout(context.Background(), 30*time.Second)
				defer cancel()
				s.processPush(c, j)
			}()
		}
	}
}

type pushTarget struct {
	id       uuid.UUID
	tz       string
	qs, qe   *int16
	wantPush bool
}

// inQuietHours reports whether the local time falls in the person's do-not-disturb window (which may span midnight).
func inQuietHours(tz string, qs, qe *int16, now time.Time) bool {
	if qs == nil || qe == nil || *qs == *qe {
		return false
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.UTC
	}
	l := now.In(loc)
	m := int16(l.Hour()*60 + l.Minute())
	if *qs < *qe {
		return m >= *qs && m < *qe
	}
	return m >= *qs || m < *qe
}

func (s *Server) processPush(ctx context.Context, j pushJob) {
	n := j.n
	cat := categoryOf(n)
	// the console can choose the notification sound for everyone: Within's own, the phone's default, or none
	if n.Sound == "" {
		if v := s.appConfig(ctx)["push_sound"]; v == "default" || v == "none" {
			n.Sound = v
		}
	}
	n.Channel = androidChannel(cat)
	if n.Category == "" {
		n.Category = iosAction[n.Data["type"]]
	}
	if n.Level == "" && !n.Critical {
		n.Level = levelFor(cat)
	}
	if n.Silent {
		cat = "silent"
	}
	logs := &pgx.Batch{}
	note := func(uid uuid.UUID, platform, status, errText string) {
		var campaign *uuid.UUID
		if id, err := uuid.Parse(n.Data["campaign"]); err == nil {
			campaign = &id
		}
		logs.Queue(`INSERT INTO push_log(user_id,category,kind,title,body,platform,status,error,campaign_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			uid, cat, n.Data["type"], clip(n.Title, 120), clip(n.Body, 300), platform, status, clip(errText, 300), campaign)
	}
	defer func() {
		if logs.Len() > 0 {
			if br := s.DB.SendBatch(ctx, logs); br != nil {
				br.Close()
			}
		}
	}()

	// Who may be disturbed: not suspended or pending deletion, wants this category, outside quiet hours.
	rows, err := s.DB.Query(ctx, `SELECT u.id, u.timezone, us.quiet_start, us.quiet_end, COALESCE(np.push, true)
		FROM users u LEFT JOIN user_settings us ON us.user_id=u.id
		LEFT JOIN notification_prefs np ON np.user_id=u.id AND np.category=$2
		WHERE u.id = ANY($1::uuid[]) AND u.suspended_at IS NULL AND u.deletion_due_at IS NULL`, ids(j.users), cat)
	if err != nil {
		return
	}
	var targets []pushTarget
	for rows.Next() {
		var t pushTarget
		if rows.Scan(&t.id, &t.tz, &t.qs, &t.qe, &t.wantPush) == nil {
			targets = append(targets, t)
		}
	}
	rows.Close()
	loud := n.Critical || n.Level == push.LevelTimeSensitive
	now := time.Now()
	// people who turned this kind of alert off for the person it is about
	about := map[uuid.UUID]bool{}
	if actor, err := uuid.Parse(n.Data["user_id"]); err == nil && personMutable(cat) {
		if mr, err := s.DB.Query(ctx, `SELECT viewer_id FROM person_alert_prefs WHERE target_id=$1 AND viewer_id=ANY($2::uuid[]) AND $3=ANY(muted)`, actor, ids(j.users), cat); err == nil {
			for mr.Next() {
				var v uuid.UUID
				if mr.Scan(&v) == nil {
					about[v] = true
				}
			}
			mr.Close()
		}
	}
	var send []uuid.UUID
	for _, t := range targets {
		switch {
		case n.Silent:
			send = append(send, t.id)
		case about[t.id]:
			note(t.id, "", "filtered", "turned off for this person")
		case !t.wantPush && cat != "account":
			note(t.id, "", "filtered", "category off")
		case !loud && inQuietHours(t.tz, t.qs, t.qe, now):
			note(t.id, "", "filtered", "quiet hours")
		default:
			send = append(send, t.id)
		}
	}
	if !j.force && !n.Silent {
		fg := s.foregroundMap(send)
		kept := send[:0]
		for _, u := range send {
			if fg[u] {
				note(u, "", "filtered", "app in foreground")
				continue
			}
			kept = append(kept, u)
		}
		send = kept
	}
	if len(send) == 0 {
		return
	}

	devs := map[uuid.UUID][]push.Device{}
	dr, err := s.DB.Query(ctx, `SELECT user_id, platform, push_token FROM devices WHERE user_id = ANY($1::uuid[])`, ids(send))
	if err != nil {
		return
	}
	for dr.Next() {
		var u uuid.UUID
		var d push.Device
		if dr.Scan(&u, &d.Platform, &d.Token) == nil {
			devs[u] = append(devs[u], d)
		}
	}
	dr.Close()
	badges := s.badges(ctx, send)

	for _, u := range send {
		list := devs[u]
		if len(list) == 0 {
			note(u, "", "no_device", "")
			continue
		}
		per := n
		if b, ok := badges[u]; ok && !n.Silent {
			per.Badge = &b
		}
		for _, r := range s.Push.Send(ctx, list, per) {
			mPush.WithLabelValues(r.Device.Platform).Inc()
			switch {
			case r.Err == nil:
				note(u, r.Device.Platform, "sent", "")
			case r.Err == push.ErrNoSender:
				note(u, r.Device.Platform, "skipped", "platform not configured")
			default:
				note(u, r.Device.Platform, "failed", r.Err.Error())
			}
		}
	}
}

// badges counts unread inbox notifications plus unread chat messages, capped at 99.
func (s *Server) badges(ctx context.Context, users []uuid.UUID) map[uuid.UUID]int {
	out := map[uuid.UUID]int{}
	rows, err := s.DB.Query(ctx, `SELECT u,
		(SELECT count(*) FROM notifications n WHERE n.user_id=u AND NOT n.read)
		+ (SELECT count(*) FROM messages m JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=u
		   WHERE m.id > rm.last_read_id AND m.sender_id <> u AND m.deleted_at IS NULL AND m.kind <> 'system'
		   AND NOT rm.hidden AND (m.expires_at IS NULL OR m.expires_at > now()))
		FROM unnest($1::uuid[]) AS u`, ids(users))
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var u uuid.UUID
		var c int
		if rows.Scan(&u, &c) == nil {
			out[u] = min(c, 99)
		}
	}
	return out
}

// personMutable lists the kinds of alert a person may turn off for one other person. Safety alerts are never among them.
var mutableForPerson = []string{"places", "driving", "battery", "social", "circle"}

func personMutable(cat string) bool {
	for _, c := range mutableForPerson {
		if c == cat {
			return true
		}
	}
	return false
}
