package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/mail"
)

// Email from the admin console: a message written from scratch, or an "update available" note, previewed, tried on
// the admin's own address, then sent now or later. Push notifications are a separate page (campaigns.go).

type appUpdate struct {
	Version string `json:"version"`
	Notes   string `json:"notes"` // one change per line, "Title: explanation"
	URL     string `json:"url"`
	Message string `json:"message"`
}

type mailRequest struct {
	Custom *mail.Custom `json:"custom"`
	Update *appUpdate   `json:"update"`
}

func (m mailRequest) build() (mail.Custom, error) {
	if m.Update != nil {
		u := *m.Update
		u.Version = strings.TrimSpace(u.Version)
		if u.Version == "" || len(u.Version) > 20 {
			return mail.Custom{}, bad("enter the version number")
		}
		c := mail.Custom{
			Subject: "Within " + u.Version + " is ready", Preheader: "A new version of the app is available.",
			Hero: "news", Label: "App update", Heading: "A new version is here", From: "info", Unsubscribe: true,
			Body: "Hi {name}, Within " + u.Version + " is ready to install.", ButtonText: "Get the update", ButtonURL: strings.TrimSpace(u.URL),
		}
		if msg := strings.TrimSpace(u.Message); msg != "" {
			c.Body += "\n\n" + msg
		}
		for _, line := range strings.Split(u.Notes, "\n") {
			if line = strings.TrimSpace(line); line != "" {
				c.Items = append(c.Items, line)
			}
		}
		if !c.Valid() {
			return c, bad("use at most 10 changes, and a download link that starts with https://")
		}
		return c, nil
	}
	if m.Custom == nil {
		return mail.Custom{}, bad("nothing to send")
	}
	c := *m.Custom
	if c.From == "" {
		c.From = "hello"
	}
	if !c.Valid() {
		return c, bad("a subject, heading and message are needed; a button link must start with https://")
	}
	return c, nil
}

func (s *Server) adminMailPreview(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		mailRequest
		Template string `json:"template"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	data := sampleMail(s.PublicURL)
	name := in.Template
	if name == "" {
		c, err := in.build()
		if err != nil {
			return err
		}
		name, data["Custom"] = "custom", c
		if c.Unsubscribe {
			data["UnsubURL"] = s.PublicURL + "/unsubscribe"
		}
	}
	out, err := mail.Render(name, data)
	if err != nil {
		return bad("unknown template")
	}
	writeJSON(w, 200, map[string]string{"subject": out.Subject, "html": out.HTML})
	return nil
}

// sampleMail fills every field a template might use, for previews and test sends.
func sampleMail(app string) map[string]any {
	return map[string]any{"AppURL": app, "Name": "Asha", "Code": "123456", "Email": "asha@example.com", "From": "Ravi", "Circle": "Family",
		"Title": "Happy festival", "Body": "This is a test message.", "Summary": "4 trips this week, no hard braking.", "Details": "", "Device": "Pixel 9",
		"When": "today", "DueDate": "in 7 days", "DaysLeft": 3, "Decision": "approved", "Subject": "Map not updating", "Ticket": 12, "Reply": "Thanks, this is fixed now."}
}

func (s *Server) adminMailSend(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		mailRequest
		Test   bool   `json:"test"` // only to the admin's own address
		SendAt string `json:"send_at"`
		campaignAudience
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	c, err := in.build()
	if err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("adminmail:"+me.String(), 40, time.Hour) {
		return tooMany()
	}
	ctx := r.Context()
	if in.Test {
		s.sendMailToUser(ctx, me, "custom", mailAccount, map[string]any{"Custom": c})
		writeJSON(w, 200, map[string]any{"recipients": 1, "test": true})
		return nil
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
	audience, err := json.Marshal(in.campaignAudience)
	if err != nil {
		return err
	}
	spec, err := json.Marshal(c)
	if err != nil {
		return err
	}
	id := uuid.New()
	if _, err := s.DB.Exec(ctx, `INSERT INTO campaigns(id,title,body,audience,priority,link,push,email,send_at,created_by,mail)
		VALUES($1,$2,$3,$4,'normal','',false,true,$5,$6,$7)`, id, c.Subject, c.Heading, string(audience), at, me, string(spec)); err != nil {
		return err
	}
	users, err := s.audienceUsers(ctx, in.campaignAudience)
	if err != nil {
		return err
	}
	// addresses typed by hand are written to whether or not they have an account
	others, err := s.addressesWithoutAccount(ctx, in.Emails)
	if err != nil {
		return err
	}
	if len(users)+len(others) == 0 {
		return bad("nobody matches: check the addresses")
	}
	if !at.After(time.Now()) {
		if _, err := s.sendCampaign(ctx, id); err != nil {
			return err
		}
	}
	s.adminAudit(r, "email_campaign", nil, map[string]any{"subject": c.Subject, "recipients": len(users) + len(others)})
	writeJSON(w, 200, map[string]any{"id": id, "recipients": len(users) + len(others), "without_account": others, "scheduled": at.After(time.Now())})
	return nil
}

func (s *Server) adminMailCampaigns(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT c.id,c.title AS subject,c.send_at,c.sent_at,c.recipients,
		(SELECT count(*) FROM email_outbox e WHERE e.data->>'Campaign'=c.id::text AND e.status='sent') AS sent,
		(SELECT count(*) FROM email_outbox e WHERE e.data->>'Campaign'=c.id::text AND e.status='failed') AS failed,
		(SELECT count(*) FROM email_outbox e WHERE e.data->>'Campaign'=c.id::text AND e.status='skipped') AS skipped
		FROM campaigns c WHERE c.mail IS NOT NULL ORDER BY COALESCE(c.sent_at,c.send_at) DESC LIMIT 50`)
}

// optionalTemplates are the ones an admin may switch off. Codes and security notices are not among them.
var optionalTemplates = []string{"tips", "no_space", "add_places", "miss_you", "reengage", "festival", "weekly_digest"}

func (s *Server) adminMailSettings(w http.ResponseWriter, r *http.Request) error {
	cfg := s.appConfig(r.Context())
	senders := []map[string]string{}
	for _, x := range [][2]string{{"noreply", "Sign-up and sign-in codes, password and security notices"}, {"hello", "Welcome, tips, miss-you, festivals, invitations, weekly summary"}, {"info", "Announcements, app updates, support answers, account notices"}} {
		address := ""
		if s.MailDomain != "" {
			address = x[0] + "@" + s.MailDomain
		}
		senders = append(senders, map[string]string{"stream": x[0], "address": address, "name": s.senderName(cfg, x[0]), "used_for": x[1]})
	}
	templates := []map[string]any{}
	names := mail.Names()
	slices.Sort(names)
	off := strings.Split(cfg["mail_off"], ",")
	for _, n := range names {
		templates = append(templates, map[string]any{"name": n, "from": mail.Stream(n), "optional": slices.Contains(optionalTemplates, n), "on": !slices.Contains(off, n)})
	}
	writeJSON(w, 200, map[string]any{"configured": s.Mail != nil, "senders": senders, "templates": templates, "heroes": mail.Heroes})
	return nil
}

func (s *Server) senderName(cfg map[string]string, stream string) string {
	if n := strings.TrimSpace(cfg["mail_name_"+stream]); n != "" {
		return n
	}
	return "Within"
}

// fromAddress is the "Name <address>" a stream is sent as.
func (s *Server) fromAddress(cfg map[string]string, stream string) string {
	name := strings.NewReplacer(`"`, "", "<", "", ">", "", "\r", "", "\n", "").Replace(s.senderName(cfg, stream))
	return fmt.Sprintf("%q <%s@%s>", name, stream, s.MailDomain)
}

const maxTypedAddresses = 200

// addressesWithoutAccount returns the valid typed addresses that belong to nobody on Within.
func (s *Server) addressesWithoutAccount(ctx context.Context, typed []string) ([]string, error) {
	if len(typed) > maxTypedAddresses {
		return nil, bad("at most 200 addresses at a time")
	}
	var list []string
	for _, e := range typed {
		a, ok := normEmail(e)
		if !ok {
			return nil, bad("not an email address: " + clip(e, 80))
		}
		if !slices.Contains(list, a) {
			list = append(list, a)
		}
	}
	if len(list) == 0 {
		return []string{}, nil
	}
	rows, err := s.DB.Query(ctx, `SELECT a FROM unnest($1::text[]) a WHERE NOT EXISTS(SELECT 1 FROM users u WHERE lower(u.email)=a)`, list)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var a string
		if err := rows.Scan(&a); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}
