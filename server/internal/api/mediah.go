package api

import (
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

const maxUpload = 50 << 20

// Keys are "<purpose>/<owner uuid>/<uuid>"; the purpose prefix lets S3 lifecycle rules expire snaps.
var mediaPurposes = map[string]bool{"avatar": true, "chat": true, "snap": true, "post": true, "story": true}

func validKey(k string) bool {
	parts := strings.Split(k, "/")
	if len(parts) != 3 || !mediaPurposes[parts[0]] {
		return false
	}
	_, e1 := uuid.Parse(parts[1])
	_, e2 := uuid.Parse(parts[2])
	return e1 == nil && e2 == nil
}

func ownsKey(owner uuid.UUID, k string) bool {
	return validKey(k) && strings.Split(k, "/")[1] == owner.String()
}

var allowedTypes = map[string]bool{
	"image/jpeg": true, "image/png": true, "image/webp": true, "image/heic": true,
	"video/mp4": true, "video/quicktime": true,
	"audio/mp4": true, "audio/aac": true, "audio/mpeg": true, "audio/x-m4a": true,
}

// mediaUpload returns a presigned PUT URL under the caller's own key prefix.
func (s *Server) mediaUpload(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		ContentType string `json:"content_type"`
		Size        int64  `json:"size"`
		Purpose     string `json:"purpose"` // avatar | chat | snap
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if !mediaPurposes[in.Purpose] {
		return bad("purpose must be avatar, chat or snap")
	}
	if !allowedTypes[in.ContentType] {
		return bad("unsupported content_type")
	}
	if in.Size <= 0 || in.Size > maxUpload {
		return bad("size must be 1 byte to 50 MB")
	}
	if !s.allow("up:"+userID(r).String(), 120, time.Hour) {
		return tooMany()
	}
	key := in.Purpose + "/" + userID(r).String() + "/" + uuid.NewString()
	url, err := s.Media.PutURL(r.Context(), key, in.ContentType, in.Size, 10*time.Minute)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"key": key, "url": url, "headers": map[string]string{"Content-Type": in.ContentType}})
	return nil
}

// mediaSign returns a short-lived GET URL if the caller may see the object: their own upload, an avatar of
// someone in a shared circle, or media in a room they belong to (view-once snaps are single-use).
func (s *Server) mediaSign(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Key string `json:"key"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !validKey(in.Key) {
		return notFound()
	}
	allowed := ownsKey(me, in.Key)
	if !allowed {
		err := s.DB.QueryRow(r.Context(), `SELECT
			EXISTS(SELECT 1 FROM users u WHERE u.avatar_key=$1 AND EXISTS(
				SELECT 1 FROM circle_members a JOIN circle_members b ON a.circle_id=b.circle_id WHERE a.user_id=$2 AND b.user_id=u.id))
			OR EXISTS(SELECT 1 FROM posts p WHERE $1 = ANY(p.media_keys) AND `+postVisibleSQL("$2::uuid", "p")+`)
			OR EXISTS(SELECT 1 FROM stories st WHERE st.media_key=$1 AND st.expires_at>now() AND `+connectedSQL("$2::uuid", "st.author_id")+`)
			OR EXISTS(SELECT 1 FROM messages m JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$2
				WHERE m.media_key=$1 AND (m.expires_at IS NULL OR m.expires_at>now())
				AND NOT (m.view_once AND m.sender_id<>$2 AND EXISTS(SELECT 1 FROM message_views v WHERE v.message_id=m.id AND v.user_id=$2)))`,
			in.Key, me).Scan(&allowed)
		if err != nil {
			return err
		}
	}
	if !allowed {
		return notFound()
	}
	// A view-once snap is single-use: the first signed URL counts as the recipient opening it.
	s.DB.Exec(r.Context(), `INSERT INTO message_views(message_id,user_id)
		SELECT m.id,$2 FROM messages m WHERE m.media_key=$1 AND m.view_once AND m.sender_id<>$2 ON CONFLICT DO NOTHING`, in.Key, me)
	url, err := s.Media.GetURL(r.Context(), in.Key, 10*time.Minute)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]string{"url": url})
	return nil
}
