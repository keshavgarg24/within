package api

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"within/server/internal/mail"
	"within/server/internal/push"
)

//go:embed web/admin.html
var adminPage []byte

func (s *Server) adminPageHandler(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
	w.Write(adminPage)
}

// jsonRows runs a query and writes its rows as a JSON array (the database builds the JSON).
func (s *Server) jsonRows(w http.ResponseWriter, r *http.Request, query string, args ...any) error {
	var raw json.RawMessage
	if err := s.DB.QueryRow(r.Context(), `SELECT COALESCE(json_agg(t), '[]'::json) FROM (`+query+`) t`, args...).Scan(&raw); err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(200)
	w.Write(raw)
	return nil
}

func (s *Server) adminAudit(r *http.Request, kind string, target *uuid.UUID, data map[string]any) {
	if data == nil {
		data = map[string]any{}
	}
	me := userID(r)
	data["actor"] = me
	if target != nil {
		data["target"] = *target
	}
	s.audit(r, &me, "admin."+kind, data)
}

func paging(r *http.Request) (limit, offset int) {
	limit = 50
	if v, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && v > 0 && v <= 200 {
		limit = v
	}
	if v, err := strconv.Atoi(r.URL.Query().Get("page")); err == nil && v > 0 {
		offset = (v - 1) * limit
	}
	return
}

func likeArg(q string) string {
	return "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(strings.ToLower(strings.TrimSpace(q))) + "%"
}

func (s *Server) adminStats(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	one := func(q string) (n int64) { s.DB.QueryRow(ctx, q).Scan(&n); return }
	out := map[string]any{
		"users":             one(`SELECT count(*) FROM users`),
		"users_verified":    one(`SELECT count(*) FROM users WHERE email_verified`),
		"users_new_24h":     one(`SELECT count(*) FROM users WHERE created_at > now() - interval '24 hours'`),
		"users_new_7d":      one(`SELECT count(*) FROM users WHERE created_at > now() - interval '7 days'`),
		"users_active_24h":  one(`SELECT count(*) FROM users WHERE last_seen_at > now() - interval '24 hours'`),
		"users_active_7d":   one(`SELECT count(*) FROM users WHERE last_seen_at > now() - interval '7 days'`),
		"users_suspended":   one(`SELECT count(*) FROM users WHERE suspended_at IS NOT NULL`),
		"users_pending_del": one(`SELECT count(*) FROM users WHERE deletion_due_at IS NOT NULL`),
		"circles":           one(`SELECT count(*) FROM circles`),
		"places":            one(`SELECT count(*) FROM places`),
		"points_24h":        one(`SELECT count(*) FROM locations WHERE received_at > now() - interval '24 hours'`),
		"points_total":      one(`SELECT COALESCE(reltuples,0)::bigint FROM pg_class WHERE relname='locations'`),
		"messages_24h":      one(`SELECT count(*) FROM messages WHERE created_at > now() - interval '24 hours'`),
		"posts":             one(`SELECT count(*) FROM posts`),
		"pushes_sent_24h":   one(`SELECT count(*) FROM push_log WHERE status='sent' AND created_at > now() - interval '24 hours'`),
		"pushes_failed_24h": one(`SELECT count(*) FROM push_log WHERE status='failed' AND created_at > now() - interval '24 hours'`),
		"emails_sent_24h":   one(`SELECT count(*) FROM email_outbox WHERE status='sent' AND sent_at > now() - interval '24 hours'`),
		"emails_queued":     one(`SELECT count(*) FROM email_outbox WHERE status='queued'`),
		"emails_failed":     one(`SELECT count(*) FROM email_outbox WHERE status='failed'`),
		"limit_requests":    one(`SELECT count(*) FROM limit_requests WHERE status='pending'`),
		"reports_open":      one(`SELECT count(*) FROM reports WHERE status='open'`),
		"database_bytes":    one(`SELECT pg_database_size(current_database())`),
		"websocket_clients": s.Hub.Connections(),
		"server_time":       time.Now().UTC(),
		"mail_configured":   s.Mail != nil,
		"push_ios":          s.Push != nil && s.Push.IOS != nil,
		"push_android":      s.Push != nil && s.Push.Android != nil,
		"google_configured": s.Google != nil,
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) adminUsers(w http.ResponseWriter, r *http.Request) error {
	limit, offset := paging(r)
	filter := map[string]string{
		"":                 "true",
		"all":              "true",
		"admin":            "u.is_admin",
		"suspended":        "u.suspended_at IS NOT NULL",
		"pending_deletion": "u.deletion_due_at IS NOT NULL",
		"unverified":       "NOT u.email_verified",
		"inactive":         "u.last_seen_at < now() - interval '30 days'",
	}[r.URL.Query().Get("status")]
	if filter == "" {
		return bad("unknown filter")
	}
	q := likeArg(r.URL.Query().Get("q"))
	return s.jsonRows(w, r, `SELECT u.id,u.email,u.username,u.display_name,u.email_verified,u.is_admin,u.suspended_at,u.deletion_due_at,u.created_at,u.last_seen_at,
		(u.google_sub IS NOT NULL) AS google, (SELECT count(*) FROM circle_members cm WHERE cm.user_id=u.id) AS spaces,
		(SELECT platform FROM devices d WHERE d.user_id=u.id ORDER BY d.updated_at DESC LIMIT 1) AS platform,
		(SELECT app_version FROM devices d WHERE d.user_id=u.id ORDER BY d.updated_at DESC LIMIT 1) AS app_version,
		(SELECT model FROM devices d WHERE d.user_id=u.id ORDER BY d.updated_at DESC LIMIT 1) AS model,
		(SELECT count(*) FROM sessions x WHERE x.user_id=u.id AND NOT x.revoked) AS sessions,u.phone
		FROM users u WHERE `+filter+` AND (lower(u.email) LIKE $1 OR lower(u.username) LIKE $1 OR lower(u.display_name) LIKE $1)
		ORDER BY u.created_at DESC LIMIT $2 OFFSET $3`, q, limit, offset)
}

func (s *Server) adminUser(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var base json.RawMessage
	if err := s.DB.QueryRow(ctx, `SELECT row_to_json(t) FROM (SELECT id,email,username,display_name,bio,status,status_emoji,phone,avatar_key,email_verified,is_admin,discoverable,
		suspended_at,suspended_reason,deletion_requested_at,deletion_due_at,created_at,last_seen_at,timezone,locale,(google_sub IS NOT NULL) AS google,(password_hash <> '!') AS has_password
		FROM users WHERE id=$1) t`, id).Scan(&base); err != nil {
		return notFound()
	}
	section := func(q string, args ...any) json.RawMessage {
		var raw json.RawMessage
		if s.DB.QueryRow(ctx, `SELECT COALESCE(json_agg(t), '[]'::json) FROM (`+q+`) t`, args...).Scan(&raw) != nil {
			return json.RawMessage("[]")
		}
		return raw
	}
	object := func(q string, args ...any) json.RawMessage {
		var raw json.RawMessage
		if s.DB.QueryRow(ctx, `SELECT COALESCE((SELECT row_to_json(t) FROM (`+q+`) t), '{}'::json)`, args...).Scan(&raw) != nil {
			return json.RawMessage("{}")
		}
		return raw
	}
	limits := []map[string]any{}
	for _, sp := range limitSpecs {
		limits = append(limits, map[string]any{"kind": sp.Kind, "limit": s.limitFor(ctx, id, sp.Kind), "used": s.limitUsage(ctx, id, sp.Kind), "default": sp.Default, "cap": sp.Cap})
	}
	s.adminAudit(r, "viewed_user", &id, nil)
	writeJSON(w, 200, map[string]any{
		"user":          base,
		"settings":      object(`SELECT * FROM user_settings WHERE user_id=$1`, id),
		"device_state":  object(`SELECT location_perm,precise,notifications,battery_saver,network,app_version,os,model,updated_at FROM device_state WHERE user_id=$1`, id),
		"limits":        limits,
		"devices":       section(`SELECT platform,app_version,os,model,updated_at FROM devices WHERE user_id=$1 ORDER BY updated_at DESC`, id),
		"sessions":      section(`SELECT id,device_name,platform,app_version,ip,scope,created_at,last_used_at,revoked FROM sessions WHERE user_id=$1 ORDER BY last_used_at DESC LIMIT 20`, id),
		"circles":       section(`SELECT c.id,c.name,cm.role,cm.sharing,cm.joined_at FROM circle_members cm JOIN circles c ON c.id=cm.circle_id WHERE cm.user_id=$1`, id),
		"last_location": object(`SELECT ts,lat,lng,accuracy,speed,battery,charging,activity FROM last_location WHERE user_id=$1`, id),
		"counts": object(`SELECT (SELECT count(*) FROM messages WHERE sender_id=$1) AS messages, (SELECT count(*) FROM posts WHERE author_id=$1) AS posts,
			(SELECT count(*) FROM places WHERE created_by=$1) AS places, (SELECT count(*) FROM locations WHERE user_id=$1) AS location_points,
			(SELECT count(*) FROM friendships WHERE (user_a=$1 OR user_b=$1) AND status='accepted') AS friends,
			(SELECT count(*) FROM blocks WHERE blocked_id=$1) AS blocked_by_others`, id),
		"emails":         section(`SELECT id,template,category,status,attempts,last_error,created_at,sent_at FROM email_outbox WHERE user_id=$1 ORDER BY id DESC LIMIT 15`, id),
		"pushes":         section(`SELECT category,kind,title,platform,status,error,created_at FROM push_log WHERE user_id=$1 ORDER BY id DESC LIMIT 15`, id),
		"reports":        section(`SELECT id,kind,reason,status,created_at FROM reports WHERE target_user=$1 ORDER BY created_at DESC LIMIT 10`, id),
		"limit_requests": section(`SELECT id,kind,requested,reason,status,granted,created_at FROM limit_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 10`, id),
	})
	return nil
}

func (s *Server) adminUserAction(action string) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		id, err := pathUUID(r, "uid")
		if err != nil {
			return err
		}
		var in struct {
			Reason    string `json:"reason"`
			Admin     bool   `json:"admin"`
			Immediate bool   `json:"immediate"`
		}
		_ = decodeOptional(r, &in)
		ctx := r.Context()
		me := userID(r)
		if id == me && (action == "suspend" || action == "delete" || action == "admin") {
			return bad("you cannot do that to your own account")
		}
		switch action {
		case "suspend":
			reason := clip(in.Reason, 300)
			if _, err := s.DB.Exec(ctx, `UPDATE users SET suspended_at=now(), suspended_reason=$2 WHERE id=$1`, id, reason); err != nil {
				return err
			}
			s.DB.Exec(ctx, `UPDATE sessions SET revoked=true WHERE user_id=$1 AND NOT revoked`, id)
			s.DB.Exec(ctx, `UPDATE circle_members SET sharing=false WHERE user_id=$1`, id)
			s.forgetUserSessions(ctx, id)
			s.sendMailToUser(ctx, id, "account_suspended", mailAccount, map[string]any{"Reason": reason})
		case "unsuspend":
			if _, err := s.DB.Exec(ctx, `UPDATE users SET suspended_at=NULL, suspended_reason='' WHERE id=$1`, id); err != nil {
				return err
			}
			s.forgetUserSessions(ctx, id)
		case "delete":
			if in.Immediate {
				if err := s.PurgeUser(ctx, id); err != nil {
					return err
				}
			} else if _, err := s.scheduleDeletion(ctx, id, uuid.Nil, true); err != nil {
				return err
			}
		case "restore":
			s.DB.Exec(ctx, `UPDATE users SET deletion_requested_at=NULL, deletion_due_at=NULL, deletion_by_admin=false,
				discoverable=COALESCE(discoverable_before_deletion, discoverable), discoverable_before_deletion=NULL WHERE id=$1`, id)
			s.forgetUserSessions(ctx, id)
		case "revoke-sessions":
			s.DB.Exec(ctx, `UPDATE sessions SET revoked=true WHERE user_id=$1 AND NOT revoked`, id)
			s.forgetUserSessions(ctx, id)
		case "verify-email":
			s.DB.Exec(ctx, `UPDATE users SET email_verified=true WHERE id=$1`, id)
			var email string
			if s.DB.QueryRow(ctx, `SELECT email FROM users WHERE id=$1`, id).Scan(&email) == nil {
				s.maybeGrantAdmin(ctx, email)
			}
		case "admin":
			if !in.Admin {
				var email string
				s.DB.QueryRow(ctx, `SELECT lower(email) FROM users WHERE id=$1`, id).Scan(&email)
				for _, a := range s.AdminEmails {
					if strings.EqualFold(a, email) {
						return bad("this address is a permanent administrator set in the server settings")
					}
				}
				s.DB.Exec(ctx, `DELETE FROM admin_grants WHERE email=$1`, email)
			}
			s.DB.Exec(ctx, `UPDATE users SET is_admin=$2 WHERE id=$1`, id, in.Admin)
			s.forgetUserSessions(ctx, id)
		}
		s.adminAudit(r, action, &id, map[string]any{"reason": in.Reason, "immediate": in.Immediate})
		w.WriteHeader(204)
		return nil
	}
}

func (s *Server) adminSetLimits(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	var in map[string]*int
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO user_limits(user_id) VALUES($1) ON CONFLICT DO NOTHING`, id); err != nil {
		return err
	}
	for _, sp := range limitSpecs {
		v, ok := in[sp.Kind]
		if !ok {
			continue
		}
		if v != nil && (*v < 1 || *v > sp.Cap) {
			return bad(fmt.Sprintf("%s must be 1-%d", sp.Kind, sp.Cap))
		}
		s.DB.Exec(r.Context(), fmt.Sprintf(`UPDATE user_limits SET %s=$2, updated_at=now() WHERE user_id=$1`, sp.Column), id, v)
	}
	s.adminAudit(r, "set_limits", &id, map[string]any{"limits": in})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminCircles(w http.ResponseWriter, r *http.Request) error {
	limit, offset := paging(r)
	return s.jsonRows(w, r, `SELECT c.id,c.name,c.kind,c.created_at,u.display_name AS owner,u.email AS owner_email,
		(SELECT count(*) FROM circle_members x WHERE x.circle_id=c.id) AS members, (SELECT count(*) FROM places p WHERE p.circle_id=c.id) AS places,
		c.join_approval, c.members_add_places FROM circles c JOIN users u ON u.id=c.owner_id
		WHERE lower(c.name) LIKE $1 OR lower(u.email) LIKE $1 ORDER BY c.created_at DESC LIMIT $2 OFFSET $3`, likeArg(r.URL.Query().Get("q")), limit, offset)
}

func (s *Server) adminCircle(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "cid")
	if err != nil {
		return err
	}
	var c json.RawMessage
	if err := s.DB.QueryRow(r.Context(), `SELECT row_to_json(t) FROM (SELECT id,name,kind,description,emoji,owner_id,created_at,join_approval,members_add_places,reports_visible_to,speed_alert_kmh FROM circles WHERE id=$1) t`, id).Scan(&c); err != nil {
		return notFound()
	}
	var members, places json.RawMessage
	s.DB.QueryRow(r.Context(), `SELECT COALESCE(json_agg(t),'[]') FROM (SELECT u.id,u.display_name,u.email,cm.role,cm.sharing,cm.joined_at FROM circle_members cm JOIN users u ON u.id=cm.user_id WHERE cm.circle_id=$1 ORDER BY cm.joined_at) t`, id).Scan(&members)
	s.DB.QueryRow(r.Context(), `SELECT COALESCE(json_agg(t),'[]') FROM (SELECT id,name,icon,radius,created_at FROM places WHERE circle_id=$1) t`, id).Scan(&places)
	writeJSON(w, 200, map[string]any{"circle": c, "members": members, "places": places})
	return nil
}

func (s *Server) adminLimitRequests(w http.ResponseWriter, r *http.Request) error {
	status := r.URL.Query().Get("status")
	if status == "" {
		status = "pending"
	}
	return s.jsonRows(w, r, `SELECT lr.id,lr.kind,lr.requested,lr.reason,lr.status,lr.granted,lr.note,lr.created_at,lr.decided_at,u.id AS user_id,u.display_name,u.email
		FROM limit_requests lr JOIN users u ON u.id=lr.user_id WHERE lr.status=$1 ORDER BY lr.created_at DESC LIMIT 100`, status)
}

func (s *Server) adminDecideLimit(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "rid")
	if err != nil {
		return err
	}
	var in struct {
		Approve bool   `json:"approve"`
		Granted *int   `json:"granted"`
		Note    string `json:"note"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	var uid uuid.UUID
	var kind string
	var requested int
	if err := s.DB.QueryRow(r.Context(), `SELECT user_id,kind,requested FROM limit_requests WHERE id=$1 AND status='pending'`, id).Scan(&uid, &kind, &requested); err != nil {
		return notFound()
	}
	sp, _ := specFor(kind)
	granted := requested
	if in.Granted != nil {
		granted = *in.Granted
	}
	if in.Approve && (granted < 1 || granted > sp.Cap) {
		return bad(fmt.Sprintf("grant between 1 and %d", sp.Cap))
	}
	status := "denied"
	if in.Approve {
		status = "approved"
		s.DB.Exec(r.Context(), `INSERT INTO user_limits(user_id) VALUES($1) ON CONFLICT DO NOTHING`, uid)
		s.DB.Exec(r.Context(), fmt.Sprintf(`UPDATE user_limits SET %s=$2, updated_at=now() WHERE user_id=$1`, sp.Column), uid, granted)
	}
	note := clip(in.Note, 300)
	s.DB.Exec(r.Context(), `UPDATE limit_requests SET status=$2, granted=$3, note=$4, decided_by=$5, decided_at=now() WHERE id=$1`, id, status, map[bool]*int{true: &granted, false: nil}[in.Approve], note, userID(r))
	summary := fmt.Sprintf("Your request for %d %s was declined.", requested, kind)
	if in.Approve {
		summary = fmt.Sprintf("Good news: your limit for %s is now %d.", kind, granted)
	}
	s.notifyUser(r.Context(), uid, "limit", map[string]any{"kind": kind, "status": status, "granted": granted, "note": note},
		pushNote("Limit request "+status, summary, "limit:"+id.String(), map[string]string{"type": "limit", "status": status}))
	s.sendMailToUser(r.Context(), uid, "limit_decided", mailAccount, map[string]any{"Decision": status, "Summary": summary, "Note": note})
	s.adminAudit(r, "limit_"+status, &uid, map[string]any{"kind": kind, "granted": granted})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminReports(w http.ResponseWriter, r *http.Request) error {
	status := r.URL.Query().Get("status")
	if status == "" {
		status = "open"
	}
	return s.jsonRows(w, r, `SELECT rp.id,rp.kind,rp.target_ref,rp.reason,rp.details,rp.status,rp.created_at,rp.target_user,
		tu.display_name AS target_name, ru.display_name AS reporter_name FROM reports rp LEFT JOIN users tu ON tu.id=rp.target_user LEFT JOIN users ru ON ru.id=rp.reporter_id
		WHERE rp.status=$1 ORDER BY rp.created_at DESC LIMIT 100`, status)
}

func (s *Server) adminResolveReport(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "rid")
	if err != nil {
		return err
	}
	var in struct {
		Status string `json:"status"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.Status != "actioned" && in.Status != "dismissed" {
		return bad("status must be actioned or dismissed")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE reports SET status=$2, resolved_by=$3, resolved_at=now() WHERE id=$1`, id, in.Status, userID(r)); err != nil {
		return err
	}
	s.adminAudit(r, "report_"+in.Status, nil, map[string]any{"report": id})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminEmails(w http.ResponseWriter, r *http.Request) error {
	limit, offset := paging(r)
	status := r.URL.Query().Get("status")
	return s.jsonRows(w, r, `SELECT id,to_email,template,category,status,attempts,last_error,created_at,sent_at,message_id FROM email_outbox
		WHERE ($1='' OR status=$1) AND lower(to_email) LIKE $2 ORDER BY id DESC LIMIT $3 OFFSET $4`, status, likeArg(r.URL.Query().Get("to")), limit, offset)
}

func (s *Server) adminRetryEmail(w http.ResponseWriter, r *http.Request) error {
	id, err := strconv.ParseInt(r.PathValue("eid"), 10, 64)
	if err != nil {
		return bad("bad id")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE email_outbox SET status='queued', attempts=0, send_after=now(), last_error='' WHERE id=$1`, id); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// adminTestEmail sends one template to an address (to check SES and the design).
func (s *Server) adminTestEmail(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		To       string `json:"to"`
		Template string `json:"template"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	to, ok := normEmail(in.To)
	if !ok {
		return bad("invalid email")
	}
	if _, err := mail.Render(in.Template, nil); err != nil {
		return bad("unknown template: " + strings.Join(mail.Names(), ", "))
	}
	s.sendMail(r.Context(), nil, to, in.Template, mailAccount, map[string]any{"Name": "Test", "Code": "123456", "Email": to, "Title": "Test message", "Body": "This is a test."}, 0)
	s.adminAudit(r, "test_email", nil, map[string]any{"to": to, "template": in.Template})
	w.WriteHeader(204)
	return nil
}

func (s *Server) adminPushes(w http.ResponseWriter, r *http.Request) error {
	limit, offset := paging(r)
	user := r.URL.Query().Get("user")
	var uid *uuid.UUID
	if user != "" {
		u, err := uuid.Parse(user)
		if err != nil {
			return bad("bad user")
		}
		uid = &u
	}
	return s.jsonRows(w, r, `SELECT pl.id,pl.user_id,u.display_name,pl.category,pl.kind,pl.title,pl.body,pl.platform,pl.status,pl.error,pl.created_at
		FROM push_log pl LEFT JOIN users u ON u.id=pl.user_id WHERE ($1::uuid IS NULL OR pl.user_id=$1) AND ($2='' OR pl.status=$2)
		ORDER BY pl.id DESC LIMIT $3 OFFSET $4`, uid, r.URL.Query().Get("status"), limit, offset)
}

func (s *Server) adminAuditLog(w http.ResponseWriter, r *http.Request) error {
	limit, offset := paging(r)
	return s.jsonRows(w, r, `SELECT a.id,a.user_id,u.display_name,a.kind,a.ip,a.data,a.created_at FROM audit_log a LEFT JOIN users u ON u.id=a.user_id
		WHERE ($1='' OR a.kind LIKE $1 || '%') ORDER BY a.id DESC LIMIT $2 OFFSET $3`, r.URL.Query().Get("kind"), limit, offset)
}

func (s *Server) adminJobs(w http.ResponseWriter, r *http.Request) error {
	return s.jsonRows(w, r, `SELECT name,last_run_at,last_ok,last_error,runs FROM job_runs ORDER BY name`)
}

// adminBroadcast sends an announcement to everyone, a circle or chosen people.
func (s *Server) adminBroadcast(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Title    string      `json:"title"`
		Body     string      `json:"body"`
		All      bool        `json:"all"`
		CircleID *uuid.UUID  `json:"circle_id"`
		UserIDs  []uuid.UUID `json:"user_ids"`
		Emails   []string    `json:"emails"`
		Push     bool        `json:"push"`
		Email    bool        `json:"email"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Title, in.Body = clip(in.Title, 80), clip(in.Body, 500)
	if in.Title == "" || in.Body == "" || (!in.Push && !in.Email) {
		return bad("a title, a message and at least one channel are required")
	}
	me := userID(r)
	if !s.allow("broadcast:"+me.String(), 10, time.Hour) {
		return tooMany()
	}
	var users []uuid.UUID
	var rows interface {
		Next() bool
		Scan(...any) error
		Close()
	}
	var err error
	switch {
	case in.All:
		rows, err = s.DB.Query(r.Context(), `SELECT id FROM users WHERE suspended_at IS NULL AND deletion_due_at IS NULL LIMIT 5000`)
	case in.CircleID != nil:
		rows, err = s.DB.Query(r.Context(), `SELECT user_id FROM circle_members WHERE circle_id=$1`, *in.CircleID)
	case len(in.Emails) > 0:
		lower := make([]string, 0, len(in.Emails))
		for _, e := range in.Emails {
			lower = append(lower, strings.ToLower(strings.TrimSpace(e)))
		}
		rows, err = s.DB.Query(r.Context(), `SELECT id FROM users WHERE lower(email) = ANY($1::text[]) LIMIT 500`, lower)
	case len(in.UserIDs) > 0:
		rows, err = s.DB.Query(r.Context(), `SELECT id FROM users WHERE id = ANY($1::uuid[])`, ids(in.UserIDs))
	default:
		return bad("choose who should receive it")
	}
	if err != nil {
		return err
	}
	for rows.Next() {
		var u uuid.UUID
		if rows.Scan(&u) == nil {
			users = append(users, u)
		}
	}
	rows.Close()
	for _, u := range users {
		if in.Push {
			s.notifyUser(r.Context(), u, "broadcast", map[string]any{"title": in.Title, "body": in.Body},
				pushNote(in.Title, in.Body, "broadcast", map[string]string{"type": "broadcast"}))
		}
		if in.Email {
			s.sendMailToUser(r.Context(), u, "broadcast", mailTips, map[string]any{"Title": in.Title, "Body": in.Body})
		}
	}
	s.adminAudit(r, "broadcast", nil, map[string]any{"title": in.Title, "recipients": len(users), "push": in.Push, "email": in.Email})
	writeJSON(w, 200, map[string]any{"recipients": len(users)})
	return nil
}

var _ = push.LevelActive

// adminPushTest sends one notification to every phone of a person and reports what Apple or Google answered, so
// "I did not get it" can be settled in one click.
func (s *Server) adminPushTest(w http.ResponseWriter, r *http.Request) error {
	id, err := pathUUID(r, "uid")
	if err != nil {
		return err
	}
	if !s.allow("pushtest:"+userID(r).String(), 30, time.Hour) {
		return tooMany()
	}
	rows, err := s.DB.Query(r.Context(), `SELECT platform, push_token FROM devices WHERE user_id=$1`, id)
	if err != nil {
		return err
	}
	var list []push.Device
	for rows.Next() {
		var d push.Device
		if rows.Scan(&d.Platform, &d.Token) == nil {
			list = append(list, d)
		}
	}
	rows.Close()
	out := []map[string]any{}
	if s.Push != nil {
		for _, res := range s.Push.Send(r.Context(), list, push.Notification{Title: "Within test", Body: "If you can see this, notifications work on this phone.", Data: map[string]string{"type": "broadcast"}}) {
			item := map[string]any{"platform": res.Device.Platform, "ok": res.Err == nil}
			if res.Err != nil {
				item["error"] = res.Err.Error()
				if errors.Is(res.Err, push.ErrBadToken) {
					s.DB.Exec(r.Context(), `DELETE FROM devices WHERE push_token=$1`, res.Device.Token)
				}
			}
			out = append(out, item)
		}
	}
	s.adminAudit(r, "push_test", &id, map[string]any{"devices": len(list)})
	writeJSON(w, 200, map[string]any{"devices": len(list), "results": out})
	return nil
}
