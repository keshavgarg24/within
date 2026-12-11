package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/mail"
	"within/server/internal/push"
)

// campaignAudience says who a notification goes to. Exactly one of All, Emails, CircleID or UserIDs applies;
// Platform and InactiveDays narrow it further.
type campaignAudience struct {
	All          bool        `json:"all,omitempty"`
	Emails       []string    `json:"emails,omitempty"`
	CircleID     *uuid.UUID  `json:"circle_id,omitempty"`
	UserIDs      []uuid.UUID `json:"user_ids,omitempty"`
	Platform     string      `json:"platform,omitempty"`      // ios | android
	InactiveDays int         `json:"inactive_days,omitempty"` // only people not seen for this long
}

func (a campaignAudience) valid() bool {
	if a.Platform != "" && a.Platform != "ios" && a.Platform != "android" {
		return false
	}
	return a.InactiveDays >= 0 && a.InactiveDays <= 365 && (a.All || len(a.Emails) > 0 || a.CircleID != nil || len(a.UserIDs) > 0)
}

func (s *Server) audienceUsers(ctx context.Context, a campaignAudience) ([]uuid.UUID, error) {
	emails := make([]string, 0, len(a.Emails))
	for _, e := range a.Emails {
		emails = append(emails, strings.ToLower(strings.TrimSpace(e)))
	}
	rows, err := s.DB.Query(ctx, `SELECT u.id FROM users u WHERE u.suspended_at IS NULL AND u.deletion_due_at IS NULL
		AND ($1 OR lower(u.email) = ANY($2::text[]) OR u.id = ANY($3::uuid[])
			OR EXISTS(SELECT 1 FROM circle_members cm WHERE cm.user_id=u.id AND cm.circle_id=$4))
		AND ($5='' OR EXISTS(SELECT 1 FROM devices d WHERE d.user_id=u.id AND d.platform=$5))
		AND ($6=0 OR COALESCE(u.last_seen_at, u.created_at) < now() - make_interval(days => $6))
		LIMIT 20000`, a.All, emails, ids(a.UserIDs), a.CircleID, a.Platform, a.InactiveDays)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
}

// appLink limits where tapping a notification can lead to screens inside the app.
func appLink(l string) bool {
	switch l {
	case "", "/", "/chat", "/feed", "/safety", "/driving", "/notifications", "/settings", "/settings/chat-privacy":
		return true
	}
	return false
}

func campaignNote(title, body, link, priority string, campaign uuid.UUID) push.Notification {
	n := push.Notification{Title: title, Body: body, Thread: "news", Level: push.LevelActive,
		Data: map[string]string{"type": "broadcast", "link": link}}
	if campaign != uuid.Nil {
		n.Data["campaign"] = campaign.String()
	}
	switch priority {
	case "quiet":
		n.Level, n.Sound = push.LevelPassive, "none"
	case "urgent":
		n.Level = push.LevelTimeSensitive
	}
	return n
}

// createCampaign (POST /v1/admin/broadcast) sends a notification now, or keeps it for later.
func (s *Server) createCampaign(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Title    string `json:"title"`
		Body     string `json:"body"`
		Priority string `json:"priority"`
		Link     string `json:"link"`
		Push     bool   `json:"push"`
		Email    bool   `json:"email"`
		SendAt   string `json:"send_at"` // RFC 3339, empty = now
		campaignAudience
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Title, in.Body = clip(in.Title, 80), clip(in.Body, 500)
	if in.Title == "" || in.Body == "" || (!in.Push && !in.Email) {
		return bad("a title, a message and at least one channel are required")
	}
	if in.Priority == "" {
		in.Priority = "normal"
	}
	if in.Priority != "quiet" && in.Priority != "normal" && in.Priority != "urgent" {
		return bad("priority is quiet, normal or urgent")
	}
	if !appLink(in.Link) {
		return bad("unknown screen to open")
	}
	if !in.campaignAudience.valid() {
		return bad("choose who should receive it")
	}
	at := time.Now()
	if in.SendAt != "" {
		t, err := time.Parse(time.RFC3339, in.SendAt)
		if err != nil || t.After(time.Now().Add(180*24*time.Hour)) {
			return bad("send_at must be a time within six months")
		}
		at = t
	}
	me := userID(r)
	if !s.allow("broadcast:"+me.String(), 30, time.Hour) {
		return tooMany()
	}
	audience, err := json.Marshal(in.campaignAudience)
	if err != nil {
		return err
	}
	id := uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO campaigns(id,title,body,audience,priority,link,push,email,send_at,created_by)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, id, in.Title, in.Body, string(audience), in.Priority, in.Link, in.Push, in.Email, at, me); err != nil {
		return err
	}
	n := 0
	if !at.After(time.Now()) {
		n, err = s.sendCampaign(r.Context(), id)
		if err != nil {
			return err
		}
	} else {
		users, err := s.audienceUsers(r.Context(), in.campaignAudience)
		if err != nil {
			return err
		}
		n = len(users)
	}
	s.adminAudit(r, "broadcast", nil, map[string]any{"title": in.Title, "recipients": n, "scheduled": at.After(time.Now())})
	writeJSON(w, 200, map[string]any{"id": id, "recipients": n, "scheduled": at.After(time.Now())})
	return nil
}

// sendCampaign delivers a due campaign exactly once: claiming the row first makes a second attempt a no-op.
func (s *Server) sendCampaign(ctx context.Context, id uuid.UUID) (int, error) {
	var title, body, priority, link string
	var raw []byte
	var wantPush, wantEmail bool
	var custom []byte
	err := s.DB.QueryRow(ctx, `UPDATE campaigns SET sent_at=now() WHERE id=$1 AND sent_at IS NULL
		RETURNING title,body,priority,link,push,email,audience,mail`, id).Scan(&title, &body, &priority, &link, &wantPush, &wantEmail, &raw, &custom)
	if err == pgx.ErrNoRows {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	var a campaignAudience
	if err := json.Unmarshal(raw, &a); err != nil {
		return 0, err
	}
	users, err := s.audienceUsers(ctx, a)
	if err != nil {
		return 0, err
	}
	if wantPush {
		note := campaignNote(title, body, link, priority, id)
		for _, u := range users {
			var nid int64
			var at time.Time
			data := map[string]any{"title": title, "body": body, "link": link}
			if err := s.DB.QueryRow(ctx, `INSERT INTO notifications(user_id,kind,data,category) VALUES($1,'broadcast',$2,'announcements') RETURNING id,created_at`,
				u, data).Scan(&nid, &at); err != nil {
				return 0, err
			}
			s.deliver([]uuid.UUID{u}, &frame{T: "notif", D: map[string]any{"id": nid, "kind": "broadcast", "data": data, "created_at": at}}, nil, false)
		}
		// force: an announcement shows as a real notification even while the app is open
		s.enqueuePush(users, note, true)
	}
	if wantEmail {
		var c mail.Custom
		written := len(custom) > 0 && json.Unmarshal(custom, &c) == nil
		for _, u := range users {
			if !written {
				s.sendMailToUser(ctx, u, "broadcast", mailTips, map[string]any{"Title": title, "Body": body})
				continue
			}
			// an email with an unsubscribe link respects the person's choice; a service notice always arrives
			category := mailAccount
			if c.Unsubscribe {
				category = mailTips
			}
			s.sendMailToUser(ctx, u, "custom", category, map[string]any{"Custom": c, "Campaign": id.String()})
		}
		if written {
			others, err := s.addressesWithoutAccount(ctx, a.Emails)
			if err != nil {
				return 0, err
			}
			for _, to := range others {
				name, _, _ := strings.Cut(to, "@")
				s.sendMail(ctx, nil, to, "custom", mailAccount, map[string]any{"Custom": c, "Campaign": id.String(), "Name": name}, 0)
			}
			if _, err := s.DB.Exec(ctx, `UPDATE campaigns SET recipients=$2 WHERE id=$1`, id, len(users)+len(others)); err != nil {
				return 0, err
			}
			return len(users) + len(others), nil
		}
	}
	_, err = s.DB.Exec(ctx, `UPDATE campaigns SET recipients=$2 WHERE id=$1`, id, len(users))
	return len(users), err
}

// SendDueCampaigns sends every scheduled campaign whose time has come.
func (s *Server) SendDueCampaigns(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `SELECT id FROM campaigns WHERE sent_at IS NULL AND send_at <= now() ORDER BY send_at LIMIT 10`)
	if err != nil {
		return err
	}
	due, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return err
	}
	for _, id := range due {
		if _, err := s.sendCampaign(ctx, id); err != nil {
			slog.Warn("campaign", "id", id, "err", err)
		}
	}
	return nil
}

func (s *Server) adminCampaigns(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT c.id,c.title,c.body,c.priority,c.link,c.push,c.email,c.send_at,c.sent_at,c.recipients,c.audience,
		(SELECT count(*) FROM push_log p WHERE p.campaign_id=c.id AND p.status='sent') AS delivered,
		(SELECT count(*) FROM push_log p WHERE p.campaign_id=c.id AND p.status='failed') AS failed,
		(SELECT count(*) FROM push_log p WHERE p.campaign_id=c.id AND p.status IN ('filtered','no_device','skipped')) AS held
		FROM campaigns c WHERE c.mail IS NULL ORDER BY COALESCE(c.sent_at,c.send_at) DESC LIMIT 50`)
}

func (s *Server) adminCancelCampaign(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `DELETE FROM campaigns WHERE id=$1 AND sent_at IS NULL`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	s.adminAudit(r, "campaign_cancel", nil, nil)
	w.WriteHeader(204)
	return nil
}

// ---- automatic notifications ----

// automationRules picks who each automation applies to right now. Every query returns user ids.
var automationRules = map[string]string{
	"welcome":  `u.created_at BETWEEN now() - interval '3 days' AND now() - interval '2 hours'`,
	"no_space": `u.created_at BETWEEN now() - interval '30 days' AND now() - interval '2 days' AND NOT EXISTS(SELECT 1 FROM circle_members cm WHERE cm.user_id=u.id)`,
	"invite": `EXISTS(SELECT 1 FROM circles c WHERE c.owner_id=u.id AND c.created_at BETWEEN now() - interval '20 days' AND now() - interval '1 day'
		AND (SELECT count(*) FROM circle_members m WHERE m.circle_id=c.id)=1)`,
	"add_places": `u.created_at BETWEEN now() - interval '30 days' AND now() - interval '3 days' AND EXISTS(SELECT 1 FROM circle_members cm WHERE cm.user_id=u.id)
		AND NOT EXISTS(SELECT 1 FROM places p JOIN circle_members cm ON cm.circle_id=p.circle_id WHERE cm.user_id=u.id)`,
	"first_chat": `u.created_at BETWEEN now() - interval '30 days' AND now() - interval '3 days' AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.user_id=u.id)
		AND NOT EXISTS(SELECT 1 FROM messages m WHERE m.sender_id=u.id AND m.kind<>'system')`,
	"first_post": `u.created_at BETWEEN now() - interval '45 days' AND now() - interval '5 days' AND EXISTS(SELECT 1 FROM circle_members cm WHERE cm.user_id=u.id)
		AND NOT EXISTS(SELECT 1 FROM posts p WHERE p.author_id=u.id)`,
	"come_back": `u.last_seen_at BETWEEN now() - interval '30 days' AND now() - interval '5 days'`,
	"weekend":   `u.last_seen_at > now() - interval '14 days' AND EXTRACT(ISODOW FROM now() AT TIME ZONE u.tz)=6`,
}

// order matters: someone eligible for several gets the first
var automationOrder = []string{"welcome", "no_space", "invite", "add_places", "first_chat", "first_post", "come_back", "weekend"}

// RunAutomations sends at most one automatic notification per person every three days, only between 10:00 and 19:59 in
// their own time zone, and never the same one twice (the weekend one repeats weekly). It respects "News and tips".
func (s *Server) RunAutomations(ctx context.Context) error {
	for _, key := range automationOrder {
		var title, body, link string
		var enabled bool
		if err := s.DB.QueryRow(ctx, `SELECT enabled,title,body,link FROM automations WHERE key=$1`, key).Scan(&enabled, &title, &body, &link); err != nil || !enabled {
			continue
		}
		ref := `''`
		if key == "weekend" {
			ref = `to_char(now(), 'IYYY-IW')`
		}
		rows, err := s.DB.Query(ctx, `WITH u AS (
				SELECT users.*, CASE WHEN timezone IN (SELECT name FROM pg_timezone_names) THEN timezone ELSE 'UTC' END AS tz FROM users
				WHERE suspended_at IS NULL AND deletion_due_at IS NULL
			), due AS (
				SELECT u.id FROM u WHERE `+automationRules[key]+`
				AND EXTRACT(HOUR FROM now() AT TIME ZONE u.tz) BETWEEN $1 AND $2
				AND EXISTS(SELECT 1 FROM devices d WHERE d.user_id=u.id)
				AND NOT EXISTS(SELECT 1 FROM sent_markers m WHERE m.user_id=u.id AND m.kind LIKE 'auto:%' AND m.sent_at > now() - interval '3 days')
				LIMIT 500
			)
			INSERT INTO sent_markers(user_id,kind,ref) SELECT id,$3,`+ref+` FROM due ON CONFLICT DO NOTHING RETURNING user_id`,
			s.autoFrom, s.autoTo, "auto:"+key)
		if err != nil {
			return err
		}
		users, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
		if err != nil {
			return err
		}
		if len(users) > 0 {
			n := campaignNote(title, body, link, "normal", uuid.Nil)
			n.Data["automation"] = key
			s.enqueuePush(users, n, false)
		}
	}
	return nil
}

// SetAutomationHours changes the local hours automations may be sent in (tests).
func (s *Server) SetAutomationHours(from, to int) { s.autoFrom, s.autoTo = from, to }

func (s *Server) adminAutomations(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT a.key,a.enabled,a.title,a.body,a.link,
		(SELECT count(*) FROM sent_markers m WHERE m.kind='auto:'||a.key AND m.sent_at > now() - interval '30 days') AS sent_30d
		FROM automations a ORDER BY a.key`)
}

func (s *Server) adminPutAutomation(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Enabled *bool   `json:"enabled"`
		Title   *string `json:"title"`
		Body    *string `json:"body"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Title != nil {
		t := clip(*in.Title, 80)
		if t == "" {
			return bad("a title is required")
		}
		in.Title = &t
	}
	if in.Body != nil {
		b := clip(*in.Body, 200)
		if b == "" {
			return bad("a message is required")
		}
		in.Body = &b
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE automations SET enabled=COALESCE($2,enabled), title=COALESCE($3,title), body=COALESCE($4,body) WHERE key=$1`,
		r.PathValue("key"), in.Enabled, in.Title, in.Body)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	s.adminAudit(r, "automation_set", nil, map[string]any{"key": r.PathValue("key")})
	w.WriteHeader(204)
	return nil
}

// ---- feed moderation ----

// adminPosts lists only posts somebody reported: moderation needs those, and nothing else people share is the
// team's to browse. Each look is written to the audit log.
func (s *Server) adminPosts(w http.ResponseWriter, r *http.Request) error {
	s.adminAudit(r, "reported_posts_viewed", nil, nil)
	return s.jsonRows(w, r, `SELECT p.id,p.caption,p.created_at,cardinality(p.media_keys) AS photos,u.id AS author_id,u.display_name AS author,u.email,x.reports,x.reasons
		FROM (SELECT target_ref, count(*) AS reports, string_agg(DISTINCT reason, '; ') AS reasons FROM reports WHERE kind='post' GROUP BY target_ref) x
		JOIN posts p ON p.id::text=x.target_ref JOIN users u ON u.id=p.author_id
		ORDER BY x.reports DESC, p.id DESC LIMIT 100`)
}

func (s *Server) adminDeletePost(w http.ResponseWriter, r *http.Request) error {
	tag, err := s.DB.Exec(r.Context(), `DELETE FROM posts WHERE id::text=$1`, r.PathValue("pid"))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	s.adminAudit(r, "post_delete", nil, map[string]any{"post": r.PathValue("pid")})
	w.WriteHeader(204)
	return nil
}

// ---- "your friend posted" ----

// announcePost tells the people who can see a new post or story, at most once an hour per author.
func (s *Server) announceContent(ctx context.Context, author uuid.UUID, what, link string, circle *uuid.UUID) {
	rc, cancel := rctx()
	first, err := s.Redis.SetNX(rc, "newcontent:"+what+":"+author.String(), 1, time.Hour).Result()
	cancel()
	if err != nil || !first {
		return
	}
	rows, err := s.DB.Query(ctx, `SELECT u.id FROM users u WHERE u.id<>$1 AND u.suspended_at IS NULL AND u.deletion_due_at IS NULL
		AND (CASE WHEN $2::uuid IS NULL THEN `+connectedSQL("$1::uuid", "u.id")+`
		     ELSE EXISTS(SELECT 1 FROM circle_members cm WHERE cm.circle_id=$2 AND cm.user_id=u.id) END) LIMIT 500`, author, circle)
	if err != nil {
		return
	}
	users, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil || len(users) == 0 {
		return
	}
	s.enqueuePush(users, push.Notification{Title: s.displayName(ctx, author), Body: "Shared a new " + what, Thread: "feed",
		Data: map[string]string{"type": "new_" + what, "link": link}}, false)
}
