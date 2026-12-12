package api

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

const schedulerLock = 727273

type job struct {
	name  string
	every time.Duration
	run   func(ctx context.Context) error
}

func (s *Server) jobs() []job {
	return []job{
		{"resume_sharing", 20 * time.Second, s.resumeSharing},
		{"overdue_journeys", 30 * time.Second, s.overdueJourneys},
		{"sweep_drives", 60 * time.Second, func(ctx context.Context) error { s.sweepDrives(ctx); return nil }},
		{"expire_statuses", 60 * time.Second, s.expireStatuses},
		{"event_reminders", 60 * time.Second, s.eventReminders},
		{"stale_phones", 5 * time.Minute, s.stalePhones},
		{"deletions", 10 * time.Minute, s.processDeletions},
		{"lifecycle_mail", 30 * time.Minute, s.lifecycleMail},
		{"weekly_digest", 20 * time.Minute, s.weeklyDigests},
		{"festival_mail", time.Hour, s.festivalMail},
		{"admin_sync", 2 * time.Minute, s.syncAdmins},
		{"unread_nudge", 15 * time.Minute, s.unreadNudge},
		{"smart_push", 30 * time.Minute, s.smartPush},
		{"place_ideas", 3 * time.Hour, s.placeIdeasJob},
		{"season_greetings", 30 * time.Minute, s.seasonGreetings},
		{"campaigns", 15 * time.Second, s.SendDueCampaigns},
		{"automations", 20 * time.Minute, s.RunAutomations},
		{"cleanup", time.Hour, func(ctx context.Context) error { s.cleanup(ctx); return nil }},
	}
}

// Scheduler runs the background jobs. Only one instance does the work at a time (a Postgres advisory lock), and a
// job's own last-run time decides when it is due, so adding instances never doubles anything.
func (s *Server) Scheduler(ctx context.Context) {
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.schedulerTick(ctx)
		}
	}
}

func (s *Server) schedulerTick(ctx context.Context) {
	conn, err := s.DB.Acquire(ctx)
	if err != nil {
		return
	}
	defer conn.Release()
	var got bool
	if conn.QueryRow(ctx, `SELECT pg_try_advisory_lock($1)`, schedulerLock).Scan(&got) != nil || !got {
		return
	}
	defer conn.Exec(context.Background(), `SELECT pg_advisory_unlock($1)`, schedulerLock)
	for _, j := range s.jobs() {
		if ctx.Err() != nil {
			return
		}
		s.runJob(ctx, j)
	}
}

// RunJobsNow runs every job once, ignoring their schedule (tests and admin tools).
func (s *Server) RunJobsNow(ctx context.Context) {
	for _, j := range s.jobs() {
		s.runJobForced(ctx, j)
	}
}

func (s *Server) runJob(ctx context.Context, j job) {
	var last time.Time
	if s.DB.QueryRow(ctx, `SELECT last_run_at FROM job_runs WHERE name=$1`, j.name).Scan(&last) == nil && time.Since(last) < j.every {
		return
	}
	s.runJobForced(ctx, j)
}

func (s *Server) runJobForced(ctx context.Context, j job) {
	c, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	err := j.run(c)
	msg := ""
	if err != nil {
		msg = err.Error()
		slog.Error("job failed", "job", j.name, "err", err)
	}
	mJobs.WithLabelValues(j.name, fmt.Sprint(err == nil)).Inc()
	s.DB.Exec(ctx, `INSERT INTO job_runs(name,last_run_at,last_ok,last_error,runs) VALUES($1,now(),$2,$3,1)
		ON CONFLICT (name) DO UPDATE SET last_run_at=now(), last_ok=EXCLUDED.last_ok, last_error=EXCLUDED.last_error, runs=job_runs.runs+1`, j.name, err == nil, msg)
}

// ---- jobs ----

func (s *Server) resumeSharing(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `UPDATE circle_members SET sharing=true, sharing_resume_at=NULL WHERE sharing_resume_at <= now() RETURNING circle_id, user_id`)
	if err != nil {
		return err
	}
	type cm struct{ c, u uuid.UUID }
	var done []cm
	for rows.Next() {
		var x cm
		if rows.Scan(&x.c, &x.u) == nil {
			done = append(done, x)
		}
	}
	rows.Close()
	for _, x := range done {
		s.invalidateCircle(ctx, x.c, x.u)
		mates, _ := s.circleMates(ctx, x.c, x.u)
		u := x.u
		s.deliver(mates, &frame{T: "sharing", U: &u, D: map[string]any{"circle_id": x.c, "sharing": true}}, nil, false)
		s.afterSharingChange(ctx, x.c, x.u, true, 0)
	}
	return nil
}

// overdueJourneys alerts a circle when a safe walk passes its deadline without an arrival.
func (s *Server) overdueJourneys(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `UPDATE journeys SET overdue_notified=true WHERE ended_at IS NULL AND NOT overdue_notified AND deadline_at IS NOT NULL AND deadline_at < now()
		RETURNING id,user_id,circle_id,name,kind`)
	if err != nil {
		return err
	}
	type jr struct {
		id, user, circle uuid.UUID
		name, kind       string
	}
	var list []jr
	for rows.Next() {
		var j jr
		if rows.Scan(&j.id, &j.user, &j.circle, &j.name, &j.kind) == nil {
			list = append(list, j)
		}
	}
	rows.Close()
	for _, j := range list {
		who := s.displayName(ctx, j.user)
		s.announce(ctx, j.circle, j.user, "overdue", map[string]any{"journey_id": j.id, "destination": j.name, "name": who},
			&push.Notification{Title: who, Subtitle: "Has not arrived", Body: "has not arrived at " + j.name + " yet. Tap to see where they are.", Critical: true,
				Thread: "overdue:" + j.id.String(), Data: map[string]string{"type": "overdue", "user_id": j.user.String(), "circle_id": j.circle.String()}}, true)
	}
	return nil
}

func (s *Server) expireStatuses(ctx context.Context) error {
	_, err := s.DB.Exec(ctx, `UPDATE users SET status='', status_emoji='', status_until=NULL WHERE status_until IS NOT NULL AND status_until < now()`)
	return err
}

// eventReminders pushes "starts in an hour" and "tomorrow" once per person and event.
func (s *Server) eventReminders(ctx context.Context) error {
	for _, w := range []struct {
		kind   string
		within string
	}{{"event_24h", "24 hours"}, {"event_1h", "60 minutes"}} {
		rows, err := s.DB.Query(ctx, `INSERT INTO sent_markers(user_id,kind,ref)
			SELECT cm.user_id, $1, g.id::text FROM gatherings g JOIN circle_members cm ON cm.circle_id=g.circle_id
			WHERE g.starts_at > now() AND g.starts_at <= now() + $2::interval AND (g.created_at < now() - interval '2 minutes')
			ON CONFLICT DO NOTHING RETURNING user_id, ref`, w.kind, w.within)
		if err != nil {
			return err
		}
		byEvent := map[string][]uuid.UUID{}
		for rows.Next() {
			var u uuid.UUID
			var ref string
			if rows.Scan(&u, &ref) == nil {
				byEvent[ref] = append(byEvent[ref], u)
			}
		}
		rows.Close()
		for ref, users := range byEvent {
			var title, place string
			var at time.Time
			if s.DB.QueryRow(ctx, `SELECT title, place, starts_at FROM gatherings WHERE id=$1`, ref).Scan(&title, &place, &at) != nil {
				continue
			}
			body := fmt.Sprintf("Starts in %s", durationWords(time.Until(at).Round(time.Minute)))
			if place != "" {
				body += " at " + place
			}
			s.deliver(users, nil, &push.Notification{Title: title, Subtitle: "Reminder", Body: body, Thread: "event:" + ref,
				Data: map[string]string{"type": "reminder", "event_id": ref}}, false)
		}
	}
	return nil
}

// stalePhones checks on phones that went quiet: first a silent "are you there?" push, and only if there is
// still no answer ten minutes later does the circle hear that the phone may be off.
func (s *Server) stalePhones(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `SELECT l.user_id, l.ts FROM last_location l JOIN users u ON u.id=l.user_id
		WHERE l.ts < now() - interval '90 minutes' AND l.ts > now() - interval '12 hours'
		  AND u.deletion_due_at IS NULL AND u.suspended_at IS NULL
		  AND EXISTS(SELECT 1 FROM circle_members cm WHERE cm.user_id=l.user_id AND cm.sharing AND (cm.bubble_until IS NULL OR cm.bubble_until <= now()))
		  AND COALESCE((SELECT location_perm FROM device_state d WHERE d.user_id=l.user_id), 'unknown') <> 'denied'`)
	if err != nil {
		return err
	}
	type stale struct {
		uid uuid.UUID
		ts  time.Time
	}
	var list []stale
	for rows.Next() {
		var x stale
		if rows.Scan(&x.uid, &x.ts) == nil {
			list = append(list, x)
		}
	}
	rows.Close()
	us := make([]uuid.UUID, len(list))
	for i, x := range list {
		us[i] = x.uid
	}
	online := s.onlineMap(us)
	for _, x := range list {
		if online[x.uid] {
			continue
		}
		ref := x.ts.UTC().Format(time.RFC3339)
		var pinged *time.Time
		s.DB.QueryRow(ctx, `SELECT sent_at FROM sent_markers WHERE user_id=$1 AND kind='stale_ping' AND ref=$2`, x.uid, ref).Scan(&pinged)
		if pinged == nil {
			if tag, _ := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,'stale_ping',$2) ON CONFLICT DO NOTHING`, x.uid, ref); tag.RowsAffected() == 1 {
				s.deliver([]uuid.UUID{x.uid}, nil, &push.Notification{Silent: true, Data: map[string]string{"type": "ping"}}, true)
			}
			continue
		}
		if time.Since(*pinged) < 10*time.Minute {
			continue
		}
		if tag, _ := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,'stale_alert',$2) ON CONFLICT DO NOTHING`, x.uid, ref); tag.RowsAffected() == 0 {
			continue
		}
		ago := durationWords(time.Since(x.ts).Round(time.Minute))
		s.broadcastToSharingCircles(ctx, x.uid, "phone_off", map[string]any{"last_seen": x.ts}, func(name, circle string) *pushNotice {
			return &push.Notification{Title: name, Subtitle: "Phone may be off", Body: "has not been seen for " + ago + ". Their phone may be off or have no signal.",
				Thread: "stale:" + x.uid.String(), Data: map[string]string{"type": "phone_off", "user_id": x.uid.String(), "circle_id": circle}}
		})
	}
	return nil
}

// processDeletions sends the two-day warning and then purges accounts whose seven days are over.
func (s *Server) processDeletions(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `INSERT INTO sent_markers(user_id,kind,ref)
		SELECT id, 'deletion_reminder', deletion_due_at::date::text FROM users WHERE deletion_due_at IS NOT NULL AND deletion_due_at <= now() + interval '2 days' AND deletion_due_at > now()
		ON CONFLICT DO NOTHING RETURNING user_id`)
	if err != nil {
		return err
	}
	var warn []uuid.UUID
	for rows.Next() {
		var u uuid.UUID
		if rows.Scan(&u) == nil {
			warn = append(warn, u)
		}
	}
	rows.Close()
	for _, u := range warn {
		var due time.Time
		s.DB.QueryRow(ctx, `SELECT deletion_due_at FROM users WHERE id=$1`, u).Scan(&due)
		days := int(time.Until(due).Hours()/24 + 0.5)
		s.sendMailToUser(ctx, u, "deletion_reminder", mailAccount, map[string]any{"DueDate": due.Format("2 January 2006"), "DaysLeft": max(days, 1)})
	}
	prows, err := s.DB.Query(ctx, `SELECT id FROM users WHERE deletion_due_at IS NOT NULL AND deletion_due_at <= now() ORDER BY deletion_due_at LIMIT 25`)
	if err != nil {
		return err
	}
	var due []uuid.UUID
	for prows.Next() {
		var u uuid.UUID
		if prows.Scan(&u) == nil {
			due = append(due, u)
		}
	}
	prows.Close()
	for _, u := range due {
		if err := s.PurgeUser(ctx, u); err != nil {
			slog.Error("purge failed", "user", u, "err", err)
		}
	}
	return nil
}

// lifecycleMail sends the gentle nudges: confirm your email, and "your space misses you".
func (s *Server) lifecycleMail(ctx context.Context) error {
	for _, q := range []struct{ kind, tpl, cat, sql string }{
		{"verify_reminder", "verify_reminder", mailAccount, `SELECT id FROM users WHERE NOT email_verified AND password_hash <> '!' AND created_at < now() - interval '3 days'
			AND created_at > now() - interval '30 days' AND deletion_due_at IS NULL AND suspended_at IS NULL`},
		{"no_space", "no_space", mailTips, `SELECT u.id FROM users u WHERE u.email_verified AND u.created_at < now() - interval '2 days' AND u.created_at > now() - interval '30 days'
			AND NOT EXISTS (SELECT 1 FROM circle_members cm WHERE cm.user_id=u.id) AND u.deletion_due_at IS NULL AND u.suspended_at IS NULL`},
		{"miss_you", "miss_you", mailTips, `SELECT id FROM users WHERE email_verified AND last_seen_at < now() - interval '7 days' AND last_seen_at > now() - interval '21 days'
			AND deletion_due_at IS NULL AND suspended_at IS NULL`},
		{"reengage", "reengage", mailTips, `SELECT id FROM users WHERE email_verified AND last_seen_at < now() - interval '30 days' AND last_seen_at > now() - interval '120 days'
			AND deletion_due_at IS NULL AND suspended_at IS NULL`},
		{"add_places", "add_places", mailTips, `SELECT u.id FROM users u WHERE u.email_verified AND u.created_at < now() - interval '8 days' AND u.created_at > now() - interval '30 days'
			AND EXISTS (SELECT 1 FROM circle_members cm WHERE cm.user_id=u.id)
			AND NOT EXISTS (SELECT 1 FROM circle_members cm JOIN places p ON p.circle_id=cm.circle_id WHERE cm.user_id=u.id) AND u.deletion_due_at IS NULL AND u.suspended_at IS NULL`},
	} {
		rows, err := s.DB.Query(ctx, q.sql)
		if err != nil {
			return err
		}
		var users []uuid.UUID
		for rows.Next() {
			var u uuid.UUID
			if rows.Scan(&u) == nil {
				users = append(users, u)
			}
		}
		rows.Close()
		for _, u := range users {
			ref := time.Now().Format("2006-01") // reengagement at most once a month
			if q.kind == "verify_reminder" || q.kind == "no_space" || q.kind == "add_places" {
				ref = ""
			}
			tag, _ := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, u, q.kind, ref)
			if tag.RowsAffected() == 1 {
				s.sendMailToUser(ctx, u, q.tpl, q.cat, map[string]any{"Details": ""})
			}
		}
	}
	return nil
}

// festivalMail sends the greeting of a festival that starts today, once to each person who has been around lately.
func (s *Server) festivalMail(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `SELECT key, greeting_title, greeting_body FROM seasons WHERE enabled AND greeting_title<>'' AND greeting_body<>'' AND
		CASE WHEN yearly THEN to_char(starts_on,'MM-DD') = to_char(now(),'MM-DD') ELSE starts_on = current_date END`)
	if err != nil {
		return err
	}
	type season struct{ key, title, body string }
	var today []season
	for rows.Next() {
		var x season
		if rows.Scan(&x.key, &x.title, &x.body) == nil {
			today = append(today, x)
		}
	}
	rows.Close()
	for _, x := range today {
		ref := x.key + "-" + time.Now().Format("2006")
		marked, err := s.DB.Query(ctx, `INSERT INTO sent_markers(user_id,kind,ref) SELECT id,'festival_mail',$1 FROM users
			WHERE email_verified AND deletion_due_at IS NULL AND suspended_at IS NULL AND last_seen_at > now() - interval '90 days'
			ON CONFLICT DO NOTHING RETURNING user_id`, ref)
		if err != nil {
			return err
		}
		var users []uuid.UUID
		for marked.Next() {
			var u uuid.UUID
			if marked.Scan(&u) == nil {
				users = append(users, u)
			}
		}
		marked.Close()
		for _, u := range users {
			s.sendMailToUser(ctx, u, "festival", mailTips, map[string]any{"Title": x.title, "Body": x.body})
		}
	}
	return nil
}

// weeklyDigests sends each person a summary on Sunday evening, local time.
func (s *Server) weeklyDigests(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `SELECT id, display_name, timezone FROM users WHERE deletion_due_at IS NULL AND suspended_at IS NULL AND last_seen_at > now() - interval '60 days'`)
	if err != nil {
		return err
	}
	type u struct {
		id       uuid.UUID
		name, tz string
	}
	var users []u
	for rows.Next() {
		var x u
		if rows.Scan(&x.id, &x.name, &x.tz) == nil {
			users = append(users, x)
		}
	}
	rows.Close()
	for _, x := range users {
		loc, err := time.LoadLocation(x.tz)
		if err != nil {
			loc = time.UTC
		}
		now := time.Now().In(loc)
		if now.Weekday() != time.Sunday || now.Hour() != 18 {
			continue
		}
		y, w := now.ISOWeek()
		ref := fmt.Sprintf("%d-W%02d", y, w)
		if tag, _ := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,'weekly_digest',$2) ON CONFLICT DO NOTHING`, x.id, ref); tag.RowsAffected() == 0 {
			continue
		}
		summary, details, ok := s.digestFor(ctx, x.id)
		if !ok {
			continue
		}
		s.deliver([]uuid.UUID{x.id}, nil, &push.Notification{Title: "Your week with Within", Body: summary, Thread: "digest", Data: map[string]string{"type": "digest"}}, false)
		s.sendMailToUser(ctx, x.id, "weekly_digest", mailDigest, map[string]any{"Circle": "your spaces", "Summary": summary, "Details": details})
	}
	return nil
}

func (s *Server) digestFor(ctx context.Context, uid uuid.UUID) (summary, details string, ok bool) {
	var drives, risky, arrivals, checkins int
	var meters float64
	err := s.DB.QueryRow(ctx, `SELECT count(*) FILTER (WHERE e.kind='drive_end'),
		COALESCE(sum((e.data->>'distance_m')::numeric) FILTER (WHERE e.kind='drive_end'),0)::float8,
		COALESCE(sum((e.data->>'risky')::int) FILTER (WHERE e.kind='drive_end'),0),
		count(*) FILTER (WHERE e.kind='arrive'), count(*) FILTER (WHERE e.kind='checkin')
		FROM events e JOIN circle_members v ON v.circle_id=e.circle_id AND v.user_id=$1
		WHERE e.created_at > now() - interval '7 days' AND (e.user_id=$1 OR e.created_at >= v.joined_at)`, uid).Scan(&drives, &meters, &risky, &arrivals, &checkins)
	if err != nil || drives+arrivals+checkins == 0 {
		return "", "", false
	}
	summary = fmt.Sprintf("Your spaces drove %.0f km over %d drive%s", meters/1000, drives, map[bool]string{true: "s", false: ""}[drives != 1])
	if risky > 0 {
		summary += fmt.Sprintf(", with %d risky moment%s", risky, map[bool]string{true: "s", false: ""}[risky != 1])
	} else if drives > 0 {
		summary += ", with no risky moments"
	}
	summary += "."
	details = fmt.Sprintf("%d arrival%s and %d check-in%s this week.", arrivals, map[bool]string{true: "s", false: ""}[arrivals != 1], checkins, map[bool]string{true: "s", false: ""}[checkins != 1])
	return summary, details, true
}

// unreadNudge reminds someone, once a day at most, that messages have waited for hours.
func (s *Server) unreadNudge(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `SELECT rm.user_id, count(*) FROM messages m JOIN room_members rm ON rm.room_id=m.room_id
		JOIN users u ON u.id=rm.user_id
		WHERE m.id > rm.last_read_id AND m.sender_id<>rm.user_id AND (m.expires_at IS NULL OR m.expires_at>now())
		AND m.created_at < now() - interval '3 hours' AND m.created_at > now() - interval '2 days'
		AND (rm.muted_until IS NULL OR rm.muted_until < now()) AND u.suspended_at IS NULL AND u.deletion_due_at IS NULL
		GROUP BY rm.user_id HAVING count(*) > 0`)
	if err != nil {
		return err
	}
	type item struct {
		u uuid.UUID
		n int
	}
	var due []item
	for rows.Next() {
		var x item
		if rows.Scan(&x.u, &x.n) == nil {
			due = append(due, x)
		}
	}
	rows.Close()
	day := time.Now().UTC().Format("2006-01-02")
	for _, x := range due {
		tag, _ := s.DB.Exec(ctx, `INSERT INTO sent_markers(user_id,kind,ref) VALUES($1,'unread_nudge',$2) ON CONFLICT DO NOTHING`, x.u, day)
		if tag.RowsAffected() == 0 {
			continue
		}
		body := "You have a message waiting."
		if x.n > 1 {
			body = fmt.Sprintf("You have %d messages waiting.", x.n)
		}
		s.deliver([]uuid.UUID{x.u}, nil, &push.Notification{Title: "Unread messages", Body: body, Thread: "unread", Data: map[string]string{"type": "message_nudge"}}, false)
	}
	return nil
}

// syncAdmins applies the configured and invited administrators to accounts that exist and have verified their email,
// so a grant takes effect without that person having to do anything. Invitations are single use: once applied the
// invitation is removed, so taking admin rights away later is not undone by this job. Administrators named in the
// server settings stay permanent by design.
func (s *Server) syncAdmins(ctx context.Context) error {
	emails := make([]string, 0, len(s.AdminEmails))
	for _, a := range s.AdminEmails {
		emails = append(emails, strings.ToLower(strings.TrimSpace(a)))
	}
	var granted []uuid.UUID
	collect := func(q string, args ...any) error {
		rows, err := s.DB.Query(ctx, q, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var u uuid.UUID
			if rows.Scan(&u) == nil {
				granted = append(granted, u)
			}
		}
		return rows.Err()
	}
	if err := collect(`UPDATE users SET is_admin=true WHERE email_verified AND NOT is_admin AND lower(email)=ANY($1::text[]) RETURNING id`, emails); err != nil {
		return err
	}
	if err := collect(`WITH g AS (UPDATE users SET is_admin=true WHERE email_verified AND NOT is_admin AND lower(email) IN (SELECT email FROM admin_grants) RETURNING id, lower(email) AS e),
		d AS (DELETE FROM admin_grants WHERE email IN (SELECT e FROM g)) SELECT id FROM g`); err != nil {
		return err
	}
	for _, u := range granted {
		s.forgetUserSessions(ctx, u)
		s.audit2(ctx, &u, "admin_granted", map[string]any{"via": "sync"})
	}
	return nil
}
