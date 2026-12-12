package api

import (
	"context"
	"fmt"
	"hash/fnv"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

// Smart push: the occasional, useful nudge that brings someone back or shows them what Within can do, sent the way the best
// delivery and shopping apps do it, and never as a flood:
//   - at most one a day, three in a week, and never the same message again within three weeks;
//   - only in the person's own morning or early evening (each person gets one of the two, decided by their id so the
//     sends are spread out), never at night, and never through quiet hours (the push system enforces those);
//   - each message is about something true for that person (no space yet, nobody else in it, friends posted, a feature they
//     have not tried), and several wordings rotate so it does not read like a template;
//   - it goes out as the "announcements" kind, which every person can turn off in Settings, and it is skipped for anyone
//     who has not been seen with a working notification setup.

type smartState struct {
	ID        uuid.UUID
	Name      string
	TZ        string
	Created   time.Time
	LastSeen  time.Time
	Circles   int
	Biggest   int
	Visited   bool
	Linked    bool
	Contacts  bool
	NewPosts  int
	Recent    []string
	CreatedAt time.Time
}

type smartMsg struct {
	Kind  string
	Title string
	Body  string
	Link  string
}

func firstName(n string) string {
	if f := strings.Fields(n); len(f) > 0 {
		return f[0]
	}
	return "there"
}

func pick(seed string, week int, opts ...string) string {
	h := fnv.New32a()
	h.Write([]byte(seed))
	return opts[(int(h.Sum32())+week)%len(opts)]
}

// smartSlot says which part of the day this person is sent to: 0 is late morning, 1 is early evening.
func smartSlot(id uuid.UUID) int {
	h := fnv.New32a()
	h.Write(id[:])
	return int(h.Sum32() % 2)
}

// inWindow reports whether it is the person's time of day for a nudge.
func inWindow(st smartState, now time.Time) bool {
	loc, err := time.LoadLocation(st.TZ)
	if err != nil {
		loc = time.UTC
	}
	l := now.In(loc)
	m := l.Hour()*60 + l.Minute()
	if smartSlot(st.ID) == 0 {
		return m >= 10*60+15 && m < 12*60+45
	}
	return m >= 17*60+30 && m < 20*60+15
}

func seen(recent []string, kind string) bool {
	for _, r := range recent {
		if r == kind {
			return true
		}
	}
	return false
}

// chooseSmart picks the one message that is true and useful for this person right now, or nothing.
func chooseSmart(st smartState, now time.Time) *smartMsg {
	name := firstName(st.Name)
	week := int(now.Unix() / (7 * 24 * 3600))
	age := now.Sub(st.Created)
	away := now.Sub(st.LastSeen)
	seed := st.ID.String()
	switch {
	case st.Circles == 0 && age >= 20*time.Hour && !seen(st.Recent, "first_space"):
		return &smartMsg{"first_space", pick(seed, week, "Your people are one invite away", fmt.Sprintf("%s, start your first space", name)),
			pick(seed, week, "Create a space and send the code. It takes half a minute.", "A space is where your family or friends see each other on the map and chat."), "/join"}
	case st.NewPosts > 0 && away >= 20*time.Hour && !seen(st.Recent, "new_moments"):
		body := fmt.Sprintf("%d new moments from your people", st.NewPosts)
		if st.NewPosts == 1 {
			body = "A new moment from your people"
		}
		return &smartMsg{"new_moments", pick(seed, week, "See what you missed", "Your people have been posting"), body, "/(tabs)/feed"}
	case st.Circles > 0 && st.Biggest <= 1 && age >= 2*24*time.Hour && !seen(st.Recent, "invite_more"):
		return &smartMsg{"invite_more", pick(seed, week, "It is quiet in your space", "Bring someone in"),
			pick(seed, week, "Invite someone you love by code, link or email.", "Within is better with your people in it. Send an invite."), "/friends"}
	case away >= 4*24*time.Hour && !seen(st.Recent, "comeback"):
		return &smartMsg{"comeback", pick(seed, week, fmt.Sprintf("%s, we kept your spot", name), "Your people are still here"),
			pick(seed, week, "See where everyone is and catch up on your chats.", "Open Within to see how your people are doing."), "/"}
	case age >= 3*24*time.Hour && !st.Visited && !seen(st.Recent, "places_journal"):
		return &smartMsg{"places_journal", "Keep the places you have been", pick(seed, week, "Add trips and spots with photos, and who was there.", "Within can suggest places you stayed at. Add them to your journal."), "/visited"}
	case age >= 4*24*time.Hour && !st.Linked && !seen(st.Recent, "live_link"):
		return &smartMsg{"live_link", "Share where you are, for a while", pick(seed, week, "Send a live link to a friend or a driver. It ends by itself.", "No app needed for them: just a link that follows you for an hour."), "/share-links"}
	case age >= 5*24*time.Hour && !st.Contacts && !seen(st.Recent, "sos_contacts"):
		return &smartMsg{"sos_contacts", "Add someone to call in an emergency", "If you ever press SOS, they are told straight away. It takes a minute to set up.", "/contacts"}
	}
	return nil
}

// smartPush runs every half hour and sends at most one nudge to each person who is due one.
// SmartPushAt is smartPush with the clock given, so a test can choose the time of day.
func (s *Server) smartPush(ctx context.Context) error { return s.SmartPushAt(ctx, time.Now()) }

func (s *Server) SmartPushAt(ctx context.Context, now time.Time) error {
	if !s.globalFlag(ctx, "smart_push") {
		return nil
	}
	if !s.globalFlag(ctx, "smart_push") {
		return nil
	}
	rows, err := s.DB.Query(ctx, `
		SELECT u.id, u.display_name, u.timezone, u.created_at, u.last_seen_at,
		  (SELECT count(*) FROM circle_members cm WHERE cm.user_id=u.id),
		  (SELECT coalesce(max(c.n),0) FROM (SELECT count(*) n FROM circle_members a JOIN circle_members b ON b.circle_id=a.circle_id WHERE a.user_id=u.id GROUP BY a.circle_id) c),
		  EXISTS(SELECT 1 FROM visited_places v WHERE v.user_id=u.id),
		  EXISTS(SELECT 1 FROM share_links l WHERE l.user_id=u.id),
		  EXISTS(SELECT 1 FROM emergency_contacts e WHERE e.user_id=u.id),
		  (SELECT count(*) FROM posts p WHERE p.created_at > now() - interval '36 hours' AND p.author_id IN
		     (SELECT b.user_id FROM circle_members a JOIN circle_members b ON a.circle_id=b.circle_id WHERE a.user_id=u.id AND b.user_id<>u.id)),
		  coalesce((SELECT array_agg(split_part(ref,':',1)) FROM sent_markers WHERE user_id=u.id AND kind='smart_push' AND sent_at > now() - interval '21 days'), '{}')
		FROM users u
		WHERE u.suspended_at IS NULL AND u.deletion_due_at IS NULL
		  AND u.created_at < now() - interval '20 hours'
		  AND EXISTS(SELECT 1 FROM devices d WHERE d.user_id=u.id)
		  AND NOT EXISTS(SELECT 1 FROM sent_markers m WHERE m.user_id=u.id AND m.kind='smart_push' AND m.sent_at > now() - interval '36 hours')
		  AND (SELECT count(*) FROM sent_markers m WHERE m.user_id=u.id AND m.kind='smart_push' AND m.sent_at > now() - interval '7 days') < 3
		LIMIT 2000`)
	if err != nil {
		return err
	}
	var due []smartState
	for rows.Next() {
		var st smartState
		if rows.Scan(&st.ID, &st.Name, &st.TZ, &st.Created, &st.LastSeen, &st.Circles, &st.Biggest, &st.Visited, &st.Linked, &st.Contacts, &st.NewPosts, &st.Recent) == nil {
			due = append(due, st)
		}
	}
	rows.Close()
	day := now.UTC().Format("2006-01-02")
	for _, st := range due {
		if !inWindow(st, now) {
			continue
		}
		m := chooseSmart(st, now)
		if m == nil {
			continue
		}
		tag, _ := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,'smart_push',$2) ON CONFLICT DO NOTHING`, st.ID, m.Kind+":"+day)
		if tag.RowsAffected() == 0 {
			continue
		}
		s.deliver([]uuid.UUID{st.ID}, nil, &push.Notification{
			Title: m.Title, Body: m.Body, Thread: "promo", Channel: "announcements", Level: push.LevelPassive,
			Collapse: "smart", Data: map[string]string{"type": "promo", "link": m.Link, "promo": m.Kind},
		}, false)
	}
	return nil
}
