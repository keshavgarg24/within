package api

import (
	"net/http"
	"regexp"
	"strings"

	"github.com/google/uuid"

	"within/server/internal/auth"
)

func (s *Server) loadUser(r *http.Request, id uuid.UUID, withEmail bool) (userDTO, error) {
	var u userDTO
	var disc bool
	err := s.DB.QueryRow(r.Context(),
		`SELECT id,email,username,display_name,bio,status,avatar_key,discoverable,phone FROM users WHERE id=$1`, id).
		Scan(&u.ID, &u.Email, &u.Username, &u.DisplayName, &u.Bio, &u.Status, &u.AvatarKey, &disc, &u.Phone)
	if withEmail {
		u.Discoverable = &disc
	} else {
		u.Email, u.Phone = "", ""
	}
	return u, err
}

var phonePattern = regexp.MustCompile(`^\+?[0-9][0-9 ()-]{4,19}$`)

func (s *Server) me(w http.ResponseWriter, r *http.Request) error {
	u, err := s.loadUser(r, userID(r), true)
	if err != nil {
		return err
	}
	writeJSON(w, 200, u)
	return nil
}

func (s *Server) updateMe(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		DisplayName  *string `json:"display_name"`
		Bio          *string `json:"bio"`
		Status       *string `json:"status"`
		AvatarKey    *string `json:"avatar_key"`
		Discoverable *bool   `json:"discoverable"`
		Phone        *string `json:"phone"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if in.DisplayName != nil {
		v := clip(*in.DisplayName, 60)
		if v == "" {
			return bad("display_name cannot be empty")
		}
		in.DisplayName = &v
	}
	if in.Bio != nil {
		v := clip(*in.Bio, 300)
		in.Bio = &v
	}
	if in.Status != nil {
		v := clip(*in.Status, 80)
		in.Status = &v
	}
	if in.AvatarKey != nil && *in.AvatarKey != "" && !(ownsKey(me, *in.AvatarKey) && strings.HasPrefix(*in.AvatarKey, "avatar/")) {
		return bad("avatar_key must be one of your uploads")
	}
	if in.Phone != nil {
		v := strings.TrimSpace(*in.Phone)
		if v != "" && !phonePattern.MatchString(v) {
			return bad("phone must be digits, optionally starting with +")
		}
		in.Phone = &v
	}
	_, err := s.DB.Exec(r.Context(), `UPDATE users SET
		display_name = COALESCE($2, display_name), bio = COALESCE($3, bio), status = COALESCE($4, status),
		avatar_key = CASE WHEN $5::text IS NULL THEN avatar_key WHEN $5 = '' THEN NULL ELSE $5 END,
		discoverable = COALESCE($6, discoverable), phone = COALESCE($7, phone)
		WHERE id=$1`, me, in.DisplayName, in.Bio, in.Status, in.AvatarKey, in.Discoverable, in.Phone)
	if err != nil {
		return err
	}
	s.cacheDel("name:" + me.String())
	return s.me(w, r)
}

func (s *Server) getUser(w http.ResponseWriter, r *http.Request) error {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		return bad("bad user id")
	}
	if id != userID(r) {
		ok, err := s.connected(r.Context(), userID(r), id)
		if err != nil {
			return err
		}
		if !ok {
			return notFound()
		}
	}
	u, err := s.loadUser(r, id, false)
	if err != nil {
		return err
	}
	writeJSON(w, 200, u)
	return nil
}

func (s *Server) sharesCircle(r *http.Request, a, b uuid.UUID) (bool, error) {
	var ok bool
	err := s.DB.QueryRow(r.Context(),
		`SELECT EXISTS(SELECT 1 FROM circle_members x JOIN circle_members y ON x.circle_id=y.circle_id WHERE x.user_id=$1 AND y.user_id=$2)`,
		a, b).Scan(&ok)
	return ok, err
}

func (s *Server) putDevice(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Platform  string `json:"platform"`
		PushToken string `json:"push_token"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if (in.Platform != "ios" && in.Platform != "android") || len(in.PushToken) < 16 || len(in.PushToken) > 4096 {
		return bad("invalid platform or push_token")
	}
	_, err := s.DB.Exec(r.Context(),
		`INSERT INTO devices(id,user_id,platform,push_token) VALUES($1,$2,$3,$4)
		 ON CONFLICT (push_token) DO UPDATE SET user_id=EXCLUDED.user_id, platform=EXCLUDED.platform, updated_at=now()`,
		uuid.New(), userID(r), in.Platform, in.PushToken)
	if err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) deleteDevice(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		PushToken string `json:"push_token"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	s.DB.Exec(r.Context(), `DELETE FROM devices WHERE push_token=$1 AND user_id=$2`, in.PushToken, userID(r))
	s.DB.Exec(r.Context(), `DELETE FROM activity_tokens WHERE user_id=$1`, userID(r))
	w.WriteHeader(204)
	return nil
}

// deleteMe permanently deletes the account and all data (cascades).
func (s *Server) deleteMe(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Password string `json:"password"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	var hash string
	if err := s.DB.QueryRow(r.Context(), `SELECT password_hash FROM users WHERE id=$1`, userID(r)).Scan(&hash); err != nil {
		return err
	}
	if !auth.CheckPassword(in.Password, hash) {
		return &httpErr{403, "password is incorrect"}
	}
	// Hand circles over to remaining members first, so deleting the owner does not destroy shared circles.
	rows, err := s.DB.Query(r.Context(), `SELECT circle_id FROM circle_members WHERE user_id=$1`, userID(r))
	if err != nil {
		return err
	}
	var circles []uuid.UUID
	for rows.Next() {
		var c uuid.UUID
		if rows.Scan(&c) == nil {
			circles = append(circles, c)
		}
	}
	rows.Close()
	for _, c := range circles {
		if err := s.leaveCircle(r.Context(), c, userID(r)); err != nil {
			return err
		}
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM users WHERE id=$1`, userID(r)); err != nil {
		return err
	}
	s.forgetSession(sessionID(r))
	w.WriteHeader(204)
	return nil
}
