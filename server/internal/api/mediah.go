package api

import (
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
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
	"audio/mp4": true, "audio/aac": true, "audio/mpeg": true, "audio/x-m4a": true, "image/gif": true,
	// documents shared in chat
	"application/pdf": true, "application/zip": true, "text/plain": true, "text/csv": true, "application/octet-stream": true,
	"application/msword": true, "application/vnd.ms-excel": true, "application/vnd.ms-powerpoint": true,
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document":   true,
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":         true,
	"application/vnd.openxmlformats-officedocument.presentationml.presentation": true,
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
	ttl := 10 * time.Minute
	allowed := ownsKey(me, in.Key)
	if !allowed {
		// 1) A chat/snap upload belongs to exactly one message (unique index). A recipient may open it while it is
		//    unexpired; a view-once snap is claimed atomically (INSERT .. RETURNING), so concurrent requests cannot
		//    both succeed.
		var msgID int64
		var viewOnce bool
		err := s.DB.QueryRow(r.Context(), `SELECT m.id, m.view_once FROM messages m
			JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$2
			WHERE m.media_key=$1 AND m.deleted_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>now())
			ORDER BY m.view_once, m.id LIMIT 1`, in.Key, me).Scan(&msgID, &viewOnce)
		switch {
		case err == nil && !viewOnce:
			allowed = true
		case err == nil:
			var claimed int64
			cerr := s.DB.QueryRow(r.Context(), `INSERT INTO message_views(message_id,user_id) VALUES($1,$2)
				ON CONFLICT DO NOTHING RETURNING message_id`, msgID, me).Scan(&claimed)
			if cerr == nil {
				allowed, ttl = true, time.Minute
			} else if cerr != pgx.ErrNoRows {
				return cerr
			}
		case err != pgx.ErrNoRows:
			return err
		}
	}
	if !allowed {
		// 2) Avatars, posts and stories visible to the caller.
		err := s.DB.QueryRow(r.Context(), `SELECT
			EXISTS(SELECT 1 FROM users u WHERE u.avatar_key=$1 AND (EXISTS(
				SELECT 1 FROM circle_members a JOIN circle_members b ON a.circle_id=b.circle_id WHERE a.user_id=$2 AND b.user_id=u.id)
				OR EXISTS(SELECT 1 FROM room_members a JOIN room_members b ON a.room_id=b.room_id WHERE a.user_id=$2 AND b.user_id=u.id)))
			OR EXISTS(SELECT 1 FROM rooms g JOIN room_members gm ON gm.room_id=g.id AND gm.user_id=$2 WHERE g.avatar_key=$1)
			OR EXISTS(SELECT 1 FROM stickers sk WHERE sk.user_id=$2 AND sk.media_key=$1)
			OR EXISTS(SELECT 1 FROM posts p WHERE $1 = ANY(p.media_keys) AND `+postVisibleSQL("$2::uuid", "p")+`)
			OR EXISTS(SELECT 1 FROM stories st WHERE st.media_key=$1 AND st.expires_at>now() AND `+connectedSQL("$2::uuid", "st.author_id")+`)`,
			in.Key, me).Scan(&allowed)
		if err != nil {
			return err
		}
	}
	if allowed && strings.HasPrefix(in.Key, "avatar/") && !ownsKey(me, in.Key) {
		var owner uuid.UUID
		if s.DB.QueryRow(r.Context(), `SELECT id FROM users WHERE avatar_key=$1`, in.Key).Scan(&owner) == nil {
			allowed = s.allows(r.Context(), owner, me, "profile_photo")
		}
	}
	if !allowed {
		return notFound()
	}
	url, err := s.Media.GetURL(r.Context(), in.Key, ttl)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]string{"url": url})
	return nil
}
