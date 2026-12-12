package api

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"within/server/internal/push"
)

// postVisibleSQL: viewer (SQL expr) may see post alias p.
func postVisibleSQL(viewer, p string) string {
	return fmt.Sprintf(`(%[2]s.author_id=%[1]s
		OR (%[2]s.visibility='connections' AND %[3]s)
		OR (%[2]s.visibility='circle' AND EXISTS(SELECT 1 FROM circle_members pm WHERE pm.circle_id=%[2]s.circle_id AND pm.user_id=%[1]s)))`,
		viewer, p, connectedSQL(viewer, p+".author_id"))
}

type postDTO struct {
	ID         int64      `json:"id"`
	Author     personDTO  `json:"author"`
	Caption    string     `json:"caption"`
	MediaKeys  []string   `json:"media_keys"`
	Visibility string     `json:"visibility"`
	CircleID   *uuid.UUID `json:"circle_id"`
	CreatedAt  time.Time  `json:"created_at"`
	Likes      int        `json:"likes"`
	Comments   int        `json:"comments"`
	LikedByMe  bool       `json:"liked_by_me"`
}

const postSelect = `SELECT p.id,u.id,u.username,u.display_name,u.avatar_key,p.caption,p.media_keys,p.visibility,p.circle_id,p.created_at,
	(SELECT count(*) FROM post_likes l WHERE l.post_id=p.id),
	(SELECT count(*) FROM post_comments c WHERE c.post_id=p.id),
	EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id=p.id AND l.user_id=$1)
	FROM posts p JOIN users u ON u.id=p.author_id`

func scanPosts(rows pgx.Rows) ([]postDTO, error) {
	defer rows.Close()
	out := []postDTO{}
	for rows.Next() {
		var p postDTO
		if err := rows.Scan(&p.ID, &p.Author.ID, &p.Author.Username, &p.Author.DisplayName, &p.Author.AvatarKey, &p.Caption, &p.MediaKeys,
			&p.Visibility, &p.CircleID, &p.CreatedAt, &p.Likes, &p.Comments, &p.LikedByMe); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func beforeParam(r *http.Request) int64 {
	b, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	if b <= 0 {
		return 1 << 62
	}
	return b
}

func limitParam(r *http.Request, def, max int) int {
	n, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if n <= 0 || n > max {
		return def
	}
	return n
}

func (s *Server) createPost(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Caption    string     `json:"caption"`
		MediaKeys  []string   `json:"media_keys"`
		Visibility string     `json:"visibility"`
		CircleID   *uuid.UUID `json:"circle_id"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if utf8.RuneCountInString(in.Caption) > 2000 {
		return bad("caption too long")
	}
	if in.Caption == "" && len(in.MediaKeys) == 0 {
		return bad("a post needs a caption or media")
	}
	if len(in.MediaKeys) > 10 {
		return bad("at most 10 media items")
	}
	for _, k := range in.MediaKeys {
		if !ownsKey(me, k) || k[:5] != "post/" {
			return bad("media_keys must be your post uploads")
		}
	}
	if in.MediaKeys == nil {
		in.MediaKeys = []string{}
	}
	if in.Visibility == "" {
		in.Visibility = "connections"
	}
	switch in.Visibility {
	case "connections", "private":
		in.CircleID = nil
	case "circle":
		if in.CircleID == nil {
			return bad("space_id is required for space posts")
		}
		if _, err := s.memberRole(r.Context(), *in.CircleID, me); err != nil {
			return err
		}
	default:
		return bad("visibility must be connections, space or private")
	}
	if !s.allow("post:"+me.String(), 60, time.Hour) {
		return tooMany()
	}
	var id int64
	if err := s.DB.QueryRow(r.Context(), `INSERT INTO posts(author_id,caption,media_keys,visibility,circle_id) VALUES($1,$2,$3,$4,$5) RETURNING id`,
		me, in.Caption, in.MediaKeys, in.Visibility, in.CircleID).Scan(&id); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), postSelect+` WHERE p.id=$2`, me, id)
	if err != nil {
		return err
	}
	ps, err := scanPosts(rows)
	if err != nil || len(ps) != 1 {
		return err
	}
	if in.Visibility != "private" {
		s.background(func(ctx context.Context) { s.announceContent(ctx, me, "post", "/feed", in.CircleID) })
	}
	writeJSON(w, 201, ps[0])
	return nil
}

func (s *Server) feed(w http.ResponseWriter, r *http.Request) error {
	// "friends" is the following feed: only people you are friends with, and your own posts
	only := ""
	if r.URL.Query().Get("scope") == "friends" {
		only = ` AND (p.author_id=$1::uuid OR p.author_id IN (SELECT CASE WHEN f.user_a=$1::uuid THEN f.user_b ELSE f.user_a END
			FROM friendships f WHERE f.status='accepted' AND (f.user_a=$1::uuid OR f.user_b=$1::uuid)))`
	}
	rows, err := s.DB.Query(r.Context(), postSelect+` WHERE p.id<$2 AND `+postVisibleSQL("$1::uuid", "p")+only+` ORDER BY p.id DESC LIMIT $3`,
		userID(r), beforeParam(r), limitParam(r, 20, 50))
	if err != nil {
		return err
	}
	ps, err := scanPosts(rows)
	if err != nil {
		return err
	}
	writeJSON(w, 200, ps)
	return nil
}

func (s *Server) userPosts(w http.ResponseWriter, r *http.Request) error {
	author, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), postSelect+` WHERE p.author_id=$4 AND p.id<$2 AND `+postVisibleSQL("$1::uuid", "p")+` ORDER BY p.id DESC LIMIT $3`,
		userID(r), beforeParam(r), limitParam(r, 20, 50), author)
	if err != nil {
		return err
	}
	ps, err := scanPosts(rows)
	if err != nil {
		return err
	}
	writeJSON(w, 200, ps)
	return nil
}

// visiblePost returns the author id if the caller may see the post, else notFound.
func (s *Server) visiblePost(r *http.Request) (id int64, author uuid.UUID, err error) {
	id, perr := strconv.ParseInt(r.PathValue("pid"), 10, 64)
	if perr != nil {
		return 0, uuid.Nil, bad("bad post id")
	}
	err = s.DB.QueryRow(r.Context(), `SELECT p.author_id FROM posts p WHERE p.id=$2 AND `+postVisibleSQL("$1::uuid", "p"), userID(r), id).Scan(&author)
	if err == pgx.ErrNoRows {
		return 0, uuid.Nil, notFound()
	}
	return
}

func (s *Server) deletePost(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.visiblePost(r)
	if err != nil {
		return err
	}
	if author != userID(r) {
		return forbidden()
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM posts WHERE id=$1`, id); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// postLikes lists who liked a post, newest first, for anyone who can see the post.
func (s *Server) postLikes(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.visiblePost(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key FROM post_likes l JOIN users u ON u.id=l.user_id
		WHERE l.post_id=$1 AND `+notBlocked("u.id", "$2")+` ORDER BY l.created_at DESC LIMIT 200`, id, userID(r))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []personDTO{}
	for rows.Next() {
		var p personDTO
		if err := rows.Scan(&p.ID, &p.Username, &p.DisplayName, &p.AvatarKey); err != nil {
			return err
		}
		out = append(out, p)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

// editPost changes the words of a post. Only the author can; the pictures stay as they were.
func (s *Server) editPost(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.visiblePost(r)
	if err != nil {
		return err
	}
	if author != userID(r) {
		return forbidden()
	}
	var in struct {
		Caption string `json:"caption"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Caption = strings.TrimSpace(in.Caption)
	if len(in.Caption) > 2000 {
		return bad("the caption is too long")
	}
	var photos int
	s.DB.QueryRow(r.Context(), `SELECT coalesce(array_length(media_keys,1),0) FROM posts WHERE id=$1`, id).Scan(&photos)
	if in.Caption == "" && photos == 0 {
		return bad("a post needs words or a picture")
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE posts SET caption=$2 WHERE id=$1`, id, in.Caption); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) likePost(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.visiblePost(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if r.Method == http.MethodDelete {
		s.DB.Exec(r.Context(), `DELETE FROM post_likes WHERE post_id=$1 AND user_id=$2`, id, me)
		w.WriteHeader(204)
		return nil
	}
	tag, err := s.DB.Exec(r.Context(), `INSERT INTO post_likes(post_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, id, me)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 1 && author != me {
		who := s.displayName(r.Context(), me)
		s.notifyUser(r.Context(), author, "post_like", map[string]any{"post_id": id, "user_id": me, "name": who},
			&push.Notification{Title: who, Body: "liked your post", Thread: "post:" + strconv.FormatInt(id, 10),
				Data: map[string]string{"type": "post_like", "post_id": strconv.FormatInt(id, 10)}})
	}
	w.WriteHeader(204)
	return nil
}

type commentDTO struct {
	ID        int64     `json:"id"`
	PostID    int64     `json:"post_id"`
	Author    personDTO `json:"author"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

func (s *Server) addComment(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.visiblePost(r)
	if err != nil {
		return err
	}
	var in struct {
		Body string `json:"body"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	in.Body = clip(in.Body, 1000)
	if in.Body == "" {
		return bad("comment is empty")
	}
	me := userID(r)
	if !s.allow("comment:"+me.String(), 120, time.Hour) {
		return tooMany()
	}
	var c commentDTO
	c.PostID, c.Body, c.Author.ID = id, in.Body, me
	if err := s.DB.QueryRow(r.Context(), `WITH ins AS (INSERT INTO post_comments(post_id,author_id,body) VALUES($1,$2,$3) RETURNING id,created_at)
		SELECT ins.id, ins.created_at, u.username, u.display_name, u.avatar_key FROM ins, users u WHERE u.id=$2`, id, me, in.Body).
		Scan(&c.ID, &c.CreatedAt, &c.Author.Username, &c.Author.DisplayName, &c.Author.AvatarKey); err != nil {
		return err
	}
	if author != me {
		s.notifyUser(r.Context(), author, "post_comment", map[string]any{"post_id": id, "user_id": me, "name": c.Author.DisplayName, "body": clip(in.Body, 100)},
			&push.Notification{Title: c.Author.DisplayName, Body: "commented: " + clip(in.Body, 100), Thread: "post:" + strconv.FormatInt(id, 10),
				Data: map[string]string{"type": "post_comment", "post_id": strconv.FormatInt(id, 10)}})
	}
	writeJSON(w, 201, c)
	return nil
}

func (s *Server) listComments(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.visiblePost(r)
	if err != nil {
		return err
	}
	after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	rows, err := s.DB.Query(r.Context(), `SELECT c.id,c.post_id,u.id,u.username,u.display_name,u.avatar_key,c.body,c.created_at
		FROM post_comments c JOIN users u ON u.id=c.author_id WHERE c.post_id=$1 AND c.id>$2 ORDER BY c.id LIMIT 100`, id, after)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []commentDTO{}
	for rows.Next() {
		var c commentDTO
		if err := rows.Scan(&c.ID, &c.PostID, &c.Author.ID, &c.Author.Username, &c.Author.DisplayName, &c.Author.AvatarKey, &c.Body, &c.CreatedAt); err != nil {
			return err
		}
		out = append(out, c)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) deleteComment(w http.ResponseWriter, r *http.Request) error {
	cid, err := strconv.ParseInt(r.PathValue("cid"), 10, 64)
	if err != nil {
		return bad("bad comment id")
	}
	tag, err := s.DB.Exec(r.Context(), `DELETE FROM post_comments c USING posts p WHERE c.id=$1 AND p.id=c.post_id AND (c.author_id=$2 OR p.author_id=$2)`, cid, userID(r))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound()
	}
	w.WriteHeader(204)
	return nil
}

// ---- stories (24 hours) ----

type storyDTO struct {
	ID        int64     `json:"id"`
	MediaKey  string    `json:"media_key"`
	Caption   string    `json:"caption"`
	CreatedAt time.Time `json:"created_at"`
	ExpiresAt time.Time `json:"expires_at"`
	Viewed    bool      `json:"viewed"`
}

func (s *Server) createStory(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		MediaKey string `json:"media_key"`
		Caption  string `json:"caption"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	me := userID(r)
	if !ownsKey(me, in.MediaKey) || in.MediaKey[:6] != "story/" {
		return bad("media_key must be your story upload")
	}
	if !s.allow("story:"+me.String(), 60, time.Hour) {
		return tooMany()
	}
	st := storyDTO{MediaKey: in.MediaKey, Caption: clip(in.Caption, 200)}
	if err := s.DB.QueryRow(r.Context(), `INSERT INTO stories(author_id,media_key,caption,expires_at) VALUES($1,$2,$3,now()+interval '24 hours')
		RETURNING id,created_at,expires_at`, me, st.MediaKey, st.Caption).Scan(&st.ID, &st.CreatedAt, &st.ExpiresAt); err != nil {
		return err
	}
	s.background(func(ctx context.Context) { s.announceContent(ctx, me, "story", "/chat", nil) })
	writeJSON(w, 201, st)
	return nil
}

func (s *Server) listStories(w http.ResponseWriter, r *http.Request) error {
	me := userID(r)
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key, st.id,st.media_key,st.caption,st.created_at,st.expires_at,
		EXISTS(SELECT 1 FROM story_views v WHERE v.story_id=st.id AND v.user_id=$1)
		FROM stories st JOIN users u ON u.id=st.author_id
		WHERE st.expires_at>now() AND (st.author_id=$1 OR `+connectedSQL("$1::uuid", "st.author_id")+`)
		ORDER BY st.author_id=$1 DESC, u.id, st.id`, me)
	if err != nil {
		return err
	}
	defer rows.Close()
	type group struct {
		User      personDTO  `json:"user"`
		Stories   []storyDTO `json:"stories"`
		HasUnseen bool       `json:"has_unseen"`
	}
	out := []group{}
	for rows.Next() {
		var p personDTO
		var st storyDTO
		if err := rows.Scan(&p.ID, &p.Username, &p.DisplayName, &p.AvatarKey, &st.ID, &st.MediaKey, &st.Caption, &st.CreatedAt, &st.ExpiresAt, &st.Viewed); err != nil {
			return err
		}
		if len(out) == 0 || out[len(out)-1].User.ID != p.ID {
			out = append(out, group{User: p, Stories: []storyDTO{}})
		}
		g := &out[len(out)-1]
		g.Stories = append(g.Stories, st)
		if !st.Viewed {
			g.HasUnseen = true
		}
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) storyAccess(r *http.Request) (id int64, author uuid.UUID, err error) {
	id, perr := strconv.ParseInt(r.PathValue("sid"), 10, 64)
	if perr != nil {
		return 0, uuid.Nil, bad("bad story id")
	}
	err = s.DB.QueryRow(r.Context(), `SELECT st.author_id FROM stories st WHERE st.id=$2 AND st.expires_at>now()
		AND (st.author_id=$1 OR `+connectedSQL("$1::uuid", "st.author_id")+`)`, userID(r), id).Scan(&author)
	if err == pgx.ErrNoRows {
		return 0, uuid.Nil, notFound()
	}
	return
}

func (s *Server) viewStory(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.storyAccess(r)
	if err != nil {
		return err
	}
	me := userID(r)
	if author != me {
		tag, err := s.DB.Exec(r.Context(), `INSERT INTO story_views(story_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, id, me)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 1 {
			s.deliver([]uuid.UUID{author}, &frame{T: "story_view", U: &me, D: map[string]any{"story_id": id}}, nil, false)
		}
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) storyViewers(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.storyAccess(r)
	if err != nil {
		return err
	}
	if author != userID(r) {
		return forbidden()
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id,u.username,u.display_name,u.avatar_key FROM story_views v JOIN users u ON u.id=v.user_id
		WHERE v.story_id=$1 ORDER BY v.viewed_at DESC LIMIT 200`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []personDTO{}
	for rows.Next() {
		var p personDTO
		if err := rows.Scan(&p.ID, &p.Username, &p.DisplayName, &p.AvatarKey); err != nil {
			return err
		}
		out = append(out, p)
	}
	writeJSON(w, 200, out)
	return rows.Err()
}

func (s *Server) deleteStory(w http.ResponseWriter, r *http.Request) error {
	id, author, err := s.storyAccess(r)
	if err != nil {
		return err
	}
	if author != userID(r) {
		return forbidden()
	}
	s.DB.Exec(r.Context(), `DELETE FROM stories WHERE id=$1`, id)
	w.WriteHeader(204)
	return nil
}

// getPost returns one post, only to people allowed to see it.
func (s *Server) getPost(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.visiblePost(r)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), postSelect+` WHERE p.id=$2`, userID(r), id)
	if err != nil {
		return err
	}
	ps, err := scanPosts(rows)
	if err != nil {
		return err
	}
	if len(ps) == 0 {
		return notFound()
	}
	writeJSON(w, 200, ps[0])
	return nil
}
