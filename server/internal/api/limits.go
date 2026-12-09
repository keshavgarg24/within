package api

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
)

type limitSpec struct {
	Kind, Label string
	Default     int // what everyone gets
	Cap         int // the most anyone can be given
	Column      string
}

var limitSpecs = []limitSpec{
	{"circles", "Circles you own", 5, 25, "max_circles"},
	{"members", "People per circle", 10, 100, "max_members"},
	{"places", "Places per circle", 15, 200, "max_places"},
	{"pets", "Pets per circle", 5, 50, "max_pets"},
}

func specFor(kind string) (limitSpec, bool) {
	for _, l := range limitSpecs {
		if l.Kind == kind {
			return l, true
		}
	}
	return limitSpec{}, false
}

// limitFor returns the current limit of a person: their override, or the default.
func (s *Server) limitFor(ctx context.Context, uid uuid.UUID, kind string) int {
	sp, ok := specFor(kind)
	if !ok {
		return 0
	}
	var v *int
	if s.DB.QueryRow(ctx, fmt.Sprintf(`SELECT %s FROM user_limits WHERE user_id=$1`, sp.Column), uid).Scan(&v) != nil || v == nil {
		return sp.Default
	}
	return *v
}

// limitUsage is how much of a limit the person uses (the fullest circle for per-circle limits).
func (s *Server) limitUsage(ctx context.Context, uid uuid.UUID, kind string) int {
	q := map[string]string{
		"circles": `SELECT count(*) FROM circles WHERE owner_id=$1`,
		"members": `SELECT COALESCE(max(n),0) FROM (SELECT count(*) n FROM circle_members cm JOIN circles c ON c.id=cm.circle_id WHERE c.owner_id=$1 GROUP BY c.id) t`,
		"places":  `SELECT COALESCE(max(n),0) FROM (SELECT count(*) n FROM places p JOIN circles c ON c.id=p.circle_id WHERE c.owner_id=$1 GROUP BY c.id) t`,
		"pets":    `SELECT COALESCE(max(n),0) FROM (SELECT count(*) n FROM pets p JOIN circles c ON c.id=p.circle_id WHERE c.owner_id=$1 GROUP BY c.id) t`,
	}[kind]
	var n int
	s.DB.QueryRow(ctx, q, uid).Scan(&n)
	return n
}

// limitError is what the app turns into the "ask for a higher limit" screen.
func limitError(kind string, limit int) error {
	return &httpErr{409, fmt.Sprintf("limit_reached:%s:%d", kind, limit)}
}

func (s *Server) myLimits(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	type pending struct {
		ID        uuid.UUID `json:"id"`
		Requested int       `json:"requested"`
		CreatedAt time.Time `json:"created_at"`
	}
	type item struct {
		Kind    string   `json:"kind"`
		Label   string   `json:"label"`
		Limit   int      `json:"limit"`
		Used    int      `json:"used"`
		Cap     int      `json:"cap"`
		Pending *pending `json:"pending"`
	}
	out := []item{}
	for _, sp := range limitSpecs {
		it := item{Kind: sp.Kind, Label: sp.Label, Limit: s.limitFor(r.Context(), me, sp.Kind), Used: s.limitUsage(r.Context(), me, sp.Kind), Cap: sp.Cap}
		var p pending
		if s.DB.QueryRow(r.Context(), `SELECT id,requested,created_at FROM limit_requests WHERE user_id=$1 AND kind=$2 AND status='pending'`, me, sp.Kind).
			Scan(&p.ID, &p.Requested, &p.CreatedAt) == nil {
			it.Pending = &p
		}
		out = append(out, it)
	}
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) createLimitRequest(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Kind      string `json:"kind"`
		Requested int    `json:"requested"`
		Reason    string `json:"reason"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	sp, ok := specFor(in.Kind)
	if !ok {
		return bad("unknown limit")
	}
	in.Reason = clip(in.Reason, 500)
	if len([]rune(in.Reason)) < 10 {
		return bad("tell us a little about why you need more (at least 10 characters)")
	}
	cur := s.limitFor(r.Context(), me, sp.Kind)
	if in.Requested <= cur || in.Requested > sp.Cap {
		return bad(fmt.Sprintf("ask for a number between %d and %d", cur+1, sp.Cap))
	}
	if !s.allow("limreq:"+me.String(), 5, 24*time.Hour) {
		return tooMany()
	}
	id := uuid.New()
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO limit_requests(id,user_id,kind,requested,reason) VALUES($1,$2,$3,$4,$5)`, id, me, sp.Kind, in.Requested, in.Reason); err != nil {
		if isUnique(err) {
			return conflict("you already have an open request for this limit")
		}
		return err
	}
	var name, email string
	s.DB.QueryRow(r.Context(), `SELECT display_name,email FROM users WHERE id=$1`, me).Scan(&name, &email)
	s.notifyAdmins(r.Context(), "Limit request", fmt.Sprintf("%s wants %d %s (now %d)", name, in.Requested, sp.Kind, cur),
		map[string]string{"type": "limit", "request_id": id.String()},
		"limit_request_admin", map[string]any{"UserName": name, "Email": email, "Kind": sp.Kind, "Requested": in.Requested, "Current": cur, "Reason": in.Reason, "AdminURL": s.PublicURL + "/admin"})
	s.audit(r, &me, "limit_requested", map[string]any{"kind": sp.Kind, "requested": in.Requested})
	writeJSON(w, 201, map[string]any{"id": id, "status": "pending"})
	return nil
}

func (s *Server) myLimitRequests(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id,kind,requested,reason,status,granted,note,created_at,decided_at FROM limit_requests
		WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	type req struct {
		ID        uuid.UUID  `json:"id"`
		Kind      string     `json:"kind"`
		Requested int        `json:"requested"`
		Reason    string     `json:"reason"`
		Status    string     `json:"status"`
		Granted   *int       `json:"granted"`
		Note      string     `json:"note"`
		CreatedAt time.Time  `json:"created_at"`
		DecidedAt *time.Time `json:"decided_at"`
	}
	out := []req{}
	for rows.Next() {
		var x req
		if err := rows.Scan(&x.ID, &x.Kind, &x.Requested, &x.Reason, &x.Status, &x.Granted, &x.Note, &x.CreatedAt, &x.DecidedAt); err != nil {
			return err
		}
		out = append(out, x)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// notifyAdmins tells every administrator by push, inbox and email.
func (s *Server) notifyAdmins(ctx context.Context, title, body string, data map[string]string, tpl string, mailData map[string]any) {
	rows, err := s.DB.Query(ctx, `SELECT id, email FROM users WHERE is_admin AND suspended_at IS NULL`)
	if err != nil {
		return
	}
	type adm struct {
		id    uuid.UUID
		email string
	}
	var admins []adm
	for rows.Next() {
		var a adm
		if rows.Scan(&a.id, &a.email) == nil {
			admins = append(admins, a)
		}
	}
	rows.Close()
	for _, a := range admins {
		s.notifyUser(ctx, a.id, data["type"], map[string]any{"title": title, "body": body}, pushNote(title, body, "admin:"+data["type"], data))
		if tpl != "" {
			d := map[string]any{}
			for k, v := range mailData {
				d[k] = v
			}
			s.sendMail(ctx, &a.id, a.email, tpl, mailAccount, d, 0)
		}
	}
}
