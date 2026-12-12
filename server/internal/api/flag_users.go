package api

import (
	"net/http"
	"strings"
)

// Switches for one person, found by their email address: "this feature is on (or off) for her, whatever it says for everyone".

type flagUserRow struct {
	Email   string `json:"email"`
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
}

func (s *Server) adminFlagUsers(w http.ResponseWriter, r *http.Request) error {
	key := r.PathValue("key")
	rows, err := s.DB.Query(r.Context(), `SELECT u.email, u.display_name, f.enabled FROM feature_flag_users f JOIN users u ON u.id=f.user_id WHERE f.flag_key=$1 ORDER BY u.email`, key)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []flagUserRow{}
	for rows.Next() {
		var x flagUserRow
		if err := rows.Scan(&x.Email, &x.Name, &x.Enabled); err != nil {
			return err
		}
		out = append(out, x)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) adminSetFlagUser(w http.ResponseWriter, r *http.Request) error {
	key := r.PathValue("key")
	var in struct {
		Email   string `json:"email"`
		Enabled *bool  `json:"enabled"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	email := strings.ToLower(strings.TrimSpace(in.Email))
	var exists bool
	s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM feature_flags WHERE key=$1)`, key).Scan(&exists)
	if !exists {
		return notFound()
	}
	if in.Enabled == nil { // no value: take the person's own setting away, so the flag applies to them as to everyone
		tag, err := s.DB.Exec(r.Context(), `DELETE FROM feature_flag_users WHERE flag_key=$1 AND user_id=(SELECT id FROM users WHERE lower(email)=$2)`, key, email)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return notFound()
		}
	} else {
		tag, err := s.DB.Exec(r.Context(), `INSERT INTO feature_flag_users(flag_key,user_id,enabled,set_by) SELECT $1,u.id,$3,$4 FROM users u WHERE lower(u.email)=$2
			ON CONFLICT (flag_key,user_id) DO UPDATE SET enabled=$3, set_by=$4, created_at=now()`, key, email, *in.Enabled, userID(r))
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return bad("nobody has that email address")
		}
	}
	s.adminAudit(r, "flag_user_set", nil, map[string]any{"flag": key, "email": email})
	w.WriteHeader(204)
	return nil
}
