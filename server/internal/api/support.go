package api

import (
	"context"
	"encoding/json"
	"html/template"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/push"
)

// Help and support. There is no support mailbox: requests come from the app or the website form into the admin
// console, and answers go out from there to the person who asked.

const (
	maxSupportSubject = 120
	maxSupportBody    = 4000
)

type supportMessage struct {
	FromTeam  bool      `json:"from_team"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

type supportTicket struct {
	ID        int64            `json:"id"`
	UserID    *uuid.UUID       `json:"user_id,omitempty"`
	Email     string           `json:"email,omitempty"`
	Name      string           `json:"name,omitempty"`
	Subject   string           `json:"subject"`
	Source    string           `json:"source"`
	Status    string           `json:"status"`
	Unread    bool             `json:"unread,omitempty"`
	CreatedAt time.Time        `json:"created_at"`
	UpdatedAt time.Time        `json:"updated_at"`
	Messages  []supportMessage `json:"messages,omitempty"`
}

const ticketCols = `id,user_id,email,name,subject,source,status,unread,created_at,updated_at`

func (s *Server) tickets(ctx context.Context, where string, args ...any) ([]supportTicket, error) {
	rows, err := s.DB.Query(ctx, `SELECT `+ticketCols+` FROM support_tickets `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []supportTicket{}
	for rows.Next() {
		var t supportTicket
		if err := rows.Scan(&t.ID, &t.UserID, &t.Email, &t.Name, &t.Subject, &t.Source, &t.Status, &t.Unread, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Server) withMessages(ctx context.Context, list []supportTicket) error {
	for i := range list {
		rows, err := s.DB.Query(ctx, `SELECT from_team,body,created_at FROM support_messages WHERE ticket_id=$1 ORDER BY id`, list[i].ID)
		if err != nil {
			return err
		}
		for rows.Next() {
			var m supportMessage
			if err := rows.Scan(&m.FromTeam, &m.Body, &m.CreatedAt); err != nil {
				rows.Close()
				return err
			}
			list[i].Messages = append(list[i].Messages, m)
		}
		rows.Close()
	}
	return nil
}

func (s *Server) openTicket(ctx context.Context, uid *uuid.UUID, email, name, subject, body, source string) (int64, error) {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var id int64
	if err := tx.QueryRow(ctx, `INSERT INTO support_tickets(user_id,email,name,subject,source) VALUES($1,$2,$3,$4,$5) RETURNING id`, uid, email, name, subject, source).Scan(&id); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO support_messages(ticket_id,from_team,body) VALUES($1,false,$2)`, id, body); err != nil {
		return 0, err
	}
	return id, tx.Commit(ctx)
}

func supportText(subject, body string) (string, string, error) {
	subject, body = clip(strings.TrimSpace(subject), maxSupportSubject), clip(strings.TrimSpace(body), maxSupportBody)
	if subject == "" || body == "" {
		return "", "", bad("write a subject and a message")
	}
	return subject, body, nil
}

// ---- from the app ----

func (s *Server) myTickets(w http.ResponseWriter, r *http.Request) error {
	list, err := s.tickets(r.Context(), `WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 30`, userID(r))
	if err != nil {
		return err
	}
	if err := s.withMessages(r.Context(), list); err != nil {
		return err
	}
	for i := range list {
		list[i].UserID, list[i].Email, list[i].Name, list[i].Unread = nil, "", "", false
	}
	writeJSON(w, 200, list)
	return nil
}

func (s *Server) createTicket(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Subject string `json:"subject"`
		Message string `json:"message"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	subject, body, err := supportText(in.Subject, in.Message)
	if err != nil {
		return err
	}
	me := userID(r)
	if !s.allow("support:"+me.String(), 5, time.Hour) {
		return tooMany()
	}
	var email, name string
	if err := s.DB.QueryRow(r.Context(), `SELECT email,display_name FROM users WHERE id=$1`, me).Scan(&email, &name); err != nil {
		return err
	}
	id, err := s.openTicket(r.Context(), &me, email, name, subject, body, "app")
	if err != nil {
		return err
	}
	s.sendMail(r.Context(), &me, email, "support_received", mailAccount, map[string]any{"Name": name, "Subject": subject, "Ticket": id}, 0)
	writeJSON(w, 201, map[string]int64{"id": id})
	return nil
}

func (s *Server) addToTicket(w http.ResponseWriter, r *http.Request) error {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return notFound()
	}
	var in struct {
		Message string `json:"message"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	body := clip(strings.TrimSpace(in.Message), maxSupportBody)
	if body == "" {
		return bad("write a message")
	}
	me := userID(r)
	if !s.allow("supportmsg:"+me.String(), 20, time.Hour) {
		return tooMany()
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE support_tickets SET status='open', unread=true, updated_at=now() WHERE id=$1 AND user_id=$2`, id, me)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO support_messages(ticket_id,from_team,body) VALUES($1,false,$2)`, id, body); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// ---- from the website (for people who cannot sign in) ----

var supportPage = template.Must(template.New("support").Parse(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Help and support · Within</title><meta name="theme-color" content="#a63d60"><link rel="icon" href="/site/icon.png">
<style>*{box-sizing:border-box}body{margin:0;font:16px/1.6 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;color:#1d1419;background:#fbf7f8}
header{background:#a63d60;color:#fff;padding:22px 24px 70px}.in{max-width:560px;margin:0 auto}header img{width:112px;display:block}h1{font-weight:300;font-size:36px;margin:28px 0 4px}header p{margin:0;color:#ffe9ef}
main{max-width:560px;margin:-44px auto 40px;background:#fff;border:1px solid #eadfe3;border-radius:22px;padding:26px;margin-left:max(16px,calc(50% - 280px));margin-right:max(16px,calc(50% - 280px))}
label{display:block;font-weight:600;margin:0 0 16px}input,textarea{display:block;width:100%;margin-top:6px;font:inherit;font-weight:400;padding:12px 14px;border:1px solid #ddd0d5;border-radius:12px}
input:focus,textarea:focus{outline:3px solid #ffc2d6;border-color:#a63d60}button{font:inherit;font-weight:700;background:#a63d60;color:#fff;border:0;border-radius:12px;padding:13px 24px;cursor:pointer}
.trap{position:absolute;left:-9999px}.note{padding:12px 16px;border-radius:12px;background:#f7e9ef;margin:0 0 18px}small{color:#6d6068;display:block;margin-top:14px}</style></head>
<body><header><div class="in"><a href="/" aria-label="Within home"><img src="/site/logo.svg" alt="within"></a><h1>Help and support</h1><p>Tell us what happened. A person reads every message.</p></div></header>
<main>{{if .Sent}}<p class="note">Thank you. Your message is with the team (request #{{.Sent}}). We will write to the address you gave.</p><p><a href="/">Back to Within</a></p>{{else}}
{{if .Error}}<p class="note">{{.Error}}</p>{{end}}
<form method="post" action="/support">
<label>Your name<input name="name" maxlength="60" autocomplete="name" value="{{.Name}}"></label>
<label>Your email<input name="email" type="email" required maxlength="254" autocomplete="email" value="{{.Email}}"></label>
<label>Subject<input name="subject" required maxlength="120" value="{{.Subject}}"></label>
<label>What happened?<textarea name="message" required rows="6" maxlength="4000">{{.Message}}</textarea></label>
<label class="trap" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label>
<button type="submit">Send to the team</button>
<small>Already use the app? Settings, then Help and support, keeps the conversation in one place. Never send us a password or a sign-in code.</small>
</form>{{end}}</main></body></html>`))

func (s *Server) supportForm(w http.ResponseWriter, r *http.Request) {
	publicHeaders(w.Header(), "no-store")
	v := map[string]any{}
	if r.Method == http.MethodPost {
		r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
		v["Name"], v["Email"], v["Subject"], v["Message"] = r.PostFormValue("name"), r.PostFormValue("email"), r.PostFormValue("subject"), r.PostFormValue("message")
		email, ok := normEmail(r.PostFormValue("email"))
		subject, body, err := supportText(r.PostFormValue("subject"), r.PostFormValue("message"))
		switch {
		case r.PostFormValue("website") != "": // only a script fills the hidden field
			v = map[string]any{"Sent": 1}
		case !ok:
			v["Error"] = "Enter a valid email address, so we can answer you."
		case err != nil:
			v["Error"] = "Write a subject and a message."
		case !s.allow("webhelp:"+s.clientIP(r), 5, time.Hour) || !s.allow("webhelpu:"+email, 3, time.Hour):
			v["Error"] = "That is a lot of messages. Please try again in an hour."
		default:
			// no confirmation email from here: anyone could type anyone's address
			id, err := s.openTicket(r.Context(), nil, email, clip(r.PostFormValue("name"), 60), subject, body, "web")
			if err != nil {
				v["Error"] = "Something went wrong. Please try again."
			} else {
				v = map[string]any{"Sent": id}
			}
		}
	}
	supportPage.Execute(w, v)
}

// ---- the admin console ----

func (s *Server) adminTickets(w http.ResponseWriter, r *http.Request) error {
	status := r.URL.Query().Get("status")
	limit, offset := paging(r)
	list, err := s.tickets(r.Context(), `WHERE ($1='' OR status=$1) ORDER BY (status='open') DESC, unread DESC, updated_at DESC LIMIT $2 OFFSET $3`, status, limit, offset)
	if err != nil {
		return err
	}
	writeJSON(w, 200, list)
	return nil
}

func (s *Server) ticket(r *http.Request) (supportTicket, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return supportTicket{}, notFound()
	}
	list, err := s.tickets(r.Context(), `WHERE id=$1`, id)
	if err != nil || len(list) == 0 {
		return supportTicket{}, notFound()
	}
	if err := s.withMessages(r.Context(), list); err != nil {
		return supportTicket{}, err
	}
	return list[0], nil
}

func (s *Server) adminTicket(w http.ResponseWriter, r *http.Request) error {
	t, err := s.ticket(r)
	if err != nil {
		return err
	}
	writeJSON(w, 200, t)
	return nil
}

// adminAnswer sends a reply, and with resolve=true closes the request with that message.
func (s *Server) adminAnswer(w http.ResponseWriter, r *http.Request) error {
	t, err := s.ticket(r)
	if err != nil {
		return err
	}
	var in struct {
		Message string `json:"message"`
		Resolve bool   `json:"resolve"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	body := clip(strings.TrimSpace(in.Message), maxSupportBody)
	if body == "" {
		return bad("write the message the person should get")
	}
	ctx := r.Context()
	if _, err := s.DB.Exec(ctx, `INSERT INTO support_messages(ticket_id,from_team,body) VALUES($1,true,$2)`, t.ID, body); err != nil {
		return err
	}
	status, template := "open", "support_reply"
	if in.Resolve {
		status, template = "resolved", "support_resolved"
	}
	if _, err := s.DB.Exec(ctx, `UPDATE support_tickets SET status=$2, unread=false, updated_at=now() WHERE id=$1`, t.ID, status); err != nil {
		return err
	}
	name := t.Name
	if name == "" {
		name = "there"
	}
	s.sendMail(ctx, t.UserID, t.Email, template, mailAccount, map[string]any{"Name": name, "Subject": t.Subject, "Ticket": t.ID, "Reply": body}, 0)
	if t.UserID != nil {
		title := "Within support replied"
		if in.Resolve {
			title = "Your request is resolved"
		}
		data, _ := json.Marshal(map[string]any{"title": title, "body": clip(body, 200), "link": "/settings/support"})
		s.DB.Exec(ctx, `INSERT INTO notifications(user_id,kind,data,category) VALUES($1,'broadcast',$2,'circle')`, *t.UserID, data)
		s.deliver([]uuid.UUID{*t.UserID}, nil, &push.Notification{Title: title, Body: clip(body, 160), Thread: "support",
			Data: map[string]string{"type": "support", "link": "/settings/support"}}, true)
	}
	s.adminAudit(r, "support_answer", t.UserID, map[string]any{"ticket": t.ID, "resolved": in.Resolve})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminTicketStatus(w http.ResponseWriter, r *http.Request) error {
	t, err := s.ticket(r)
	if err != nil {
		return err
	}
	var in struct {
		Status string `json:"status"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Status != "open" && in.Status != "resolved" {
		return bad("status is open or resolved")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE support_tickets SET status=$2, unread=false, updated_at=now() WHERE id=$1`, t.ID, in.Status); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}
