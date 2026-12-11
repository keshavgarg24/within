package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/mail"
)

// Email categories. Account mail (codes, security notices) is always sent; the rest can be switched off.
const (
	mailAccount = "account"
	mailDigest  = "digest"
	mailTips    = "marketing"
)

func optionalMail(cat string) bool { return cat == mailDigest || cat == mailTips }

// sendMail queues an email. The worker renders and sends it, so a slow provider never delays a request.
func (s *Server) sendMail(ctx context.Context, uid *uuid.UUID, to, tpl, category string, data map[string]any, delay time.Duration) {
	if data == nil {
		data = map[string]any{}
	}
	b, _ := json.Marshal(data)
	if _, err := s.DB.Exec(ctx, `INSERT INTO email_outbox(user_id,to_email,template,category,data,send_after) VALUES($1,$2,$3,$4,$5,now()+$6::interval)`,
		uid, to, tpl, category, b, fmt.Sprintf("%d seconds", int(delay.Seconds()))); err != nil {
		slog.Error("queue email", "template", tpl, "err", err)
	}
}

// sendMailToUser looks up the address of a person and queues the email for them.
func (s *Server) sendMailToUser(ctx context.Context, uid uuid.UUID, tpl, category string, data map[string]any) {
	var email, name string
	if s.DB.QueryRow(ctx, `SELECT email, display_name FROM users WHERE id=$1`, uid).Scan(&email, &name) != nil {
		return
	}
	if data == nil {
		data = map[string]any{}
	}
	if _, ok := data["Name"]; !ok {
		data["Name"] = name
	}
	if _, ok := data["Email"]; !ok {
		data["Email"] = email
	}
	s.sendMail(ctx, &uid, email, tpl, category, data, 0)
}

func (s *Server) unsubToken(uid uuid.UUID, cat string) string {
	m := hmac.New(sha256.New, s.Tokens.Secret)
	m.Write([]byte("unsub|" + uid.String() + "|" + cat))
	return hex.EncodeToString(m.Sum(nil))[:32]
}

func (s *Server) unsubURL(uid uuid.UUID, cat string) string {
	return fmt.Sprintf("%s/unsubscribe?u=%s&c=%s&t=%s", s.PublicURL, uid, cat, s.unsubToken(uid, cat))
}

// unsubscribe turns one email category off. It accepts GET (the link) and POST (mail apps' one-click button).
func (s *Server) unsubscribe(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	uid, err := uuid.Parse(q.Get("u"))
	cat := q.Get("c")
	t := q.Get("t")
	ok := err == nil && optionalMail(cat) && hmac.Equal([]byte(t), []byte(s.unsubToken(uid, cat)))
	if ok {
		_, err = s.DB.Exec(r.Context(), `INSERT INTO notification_prefs(user_id,category,push,email) VALUES($1,$2,true,false)
			ON CONFLICT (user_id,category) DO UPDATE SET email=false`, uid, cat)
		ok = err == nil
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	msg := "You have been unsubscribed. You can turn emails back on in the app under Settings, Notifications."
	if !ok {
		w.WriteHeader(400)
		msg = "This unsubscribe link is not valid."
	}
	fmt.Fprintf(w, `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:-apple-system,Helvetica,Arial,sans-serif;background:#f4f2f5;display:grid;place-items:center;min-height:100vh;margin:0"><div style="background:#fff;border-radius:20px;padding:32px;max-width:420px;margin:16px"><h2 style="color:#a63d60;margin:0 0 12px">within</h2><p style="color:#1d1b22;line-height:1.5">%s</p></div>`, html.EscapeString(msg))
}

// ProcessMail sends due emails (one batch) and returns how many it handled. The worker calls it in a loop.
func (s *Server) ProcessMail(ctx context.Context) int {
	rows, err := s.DB.Query(ctx, `UPDATE email_outbox SET attempts=attempts+1, send_after=now()+interval '3 minutes'
		WHERE id IN (SELECT id FROM email_outbox WHERE status='queued' AND send_after<=now() ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED)
		RETURNING id,user_id,to_email,template,category,data,attempts`)
	if err != nil {
		slog.Error("mail queue", "err", err)
		return 0
	}
	type job struct {
		id       int64
		uid      *uuid.UUID
		to, tpl  string
		cat      string
		data     map[string]any
		attempts int
	}
	var jobs []job
	for rows.Next() {
		var j job
		var raw []byte
		if rows.Scan(&j.id, &j.uid, &j.to, &j.tpl, &j.cat, &raw, &j.attempts) == nil {
			json.Unmarshal(raw, &j.data)
			jobs = append(jobs, j)
		}
	}
	rows.Close()
	for i, j := range jobs {
		if i > 0 && s.MailInterval > 0 {
			time.Sleep(s.MailInterval)
		}
		status, errText, msgID := s.deliverMail(ctx, j.uid, j.to, j.tpl, j.cat, j.data)
		switch {
		case status == "sent" || status == "skipped":
			s.DB.Exec(ctx, `UPDATE email_outbox SET status=$2,last_error=$3,message_id=$4,sent_at=CASE WHEN $2='sent' THEN now() END WHERE id=$1`, j.id, status, errText, msgID)
		case j.attempts >= 6:
			status = "failed"
			s.DB.Exec(ctx, `UPDATE email_outbox SET status='failed',last_error=$2 WHERE id=$1`, j.id, errText)
		default: // try again with a growing delay
			s.DB.Exec(ctx, `UPDATE email_outbox SET last_error=$2, send_after=now()+($3 || ' seconds')::interval WHERE id=$1`, j.id, errText, fmt.Sprint(30*(1<<j.attempts)))
		}
		mMail.WithLabelValues(status).Inc()
	}
	return len(jobs)
}

func (s *Server) deliverMail(ctx context.Context, uid *uuid.UUID, to, tpl, cat string, data map[string]any) (status, errText, msgID string) {
	if s.Mail == nil {
		return "skipped", "mail is not configured", ""
	}
	if uid != nil && optionalMail(cat) {
		var optedOut, blocked bool
		s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM notification_prefs WHERE user_id=$1 AND category=$2 AND NOT email),
			EXISTS(SELECT 1 FROM users WHERE id=$1 AND (suspended_at IS NOT NULL OR deletion_due_at IS NOT NULL))`, *uid, cat).Scan(&optedOut, &blocked)
		if optedOut || blocked {
			return "skipped", "recipient opted out", ""
		}
	}
	if data == nil {
		data = map[string]any{}
	}
	// reminders we send of our own accord are spaced out: too many is how mail ends up in spam
	if uid != nil && mail.Nudge(tpl) {
		var recent bool
		s.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM email_outbox WHERE user_id=$1 AND category=$2 AND status='sent' AND sent_at > now() - interval '3 days')`, *uid, mailTips).Scan(&recent)
		if recent {
			return "skipped", "another reminder was sent recently", ""
		}
	}
	data["AppURL"] = s.PublicURL
	cfg := s.appConfig(ctx)
	if slices.Contains(optionalTemplates, tpl) && slices.Contains(strings.Split(cfg["mail_off"], ","), tpl) {
		return "skipped", "switched off in the admin console", ""
	}
	msg := mail.Message{To: to}
	if s.MailDomain != "" {
		stream := mail.Stream(tpl)
		if tpl == "custom" {
			if c, ok := data["Custom"].(map[string]any); ok {
				if f, _ := c["from"].(string); f == "hello" || f == "info" || f == "noreply" {
					stream = f
				}
			}
		}
		msg.From = s.fromAddress(cfg, stream)
	}
	if uid != nil && optionalMail(cat) {
		u := s.unsubURL(*uid, cat)
		data["UnsubURL"] = u
		msg.Unsubscribe = u
	}
	r, err := mail.Render(tpl, data)
	if err != nil {
		return "failed", err.Error(), ""
	}
	msg.Subject, msg.HTML, msg.Text = r.Subject, r.HTML, r.Text
	id, err := s.Mail.Send(ctx, msg)
	if err != nil {
		return "retry", err.Error(), ""
	}
	return "sent", "", id
}

func (s *Server) mailLoop(ctx context.Context) {
	t := time.NewTicker(3 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			for s.ProcessMail(ctx) == 10 && ctx.Err() == nil {
			}
		}
	}
}

// queryEscape keeps links in emails safe.
func queryEscape(v string) string { return url.QueryEscape(v) }
