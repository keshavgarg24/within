ALTER TABLE users
  ADD COLUMN google_sub    text UNIQUE,
  ADD COLUMN email_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN discoverable   boolean NOT NULL DEFAULT true;

ALTER TABLE circles ADD COLUMN kind text NOT NULL DEFAULT 'family' CHECK (kind IN ('family','friends','other'));
ALTER TABLE circle_members ADD COLUMN label text NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN edited_at timestamptz;
DROP TABLE place_state; -- geofence state now lives in Redis

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  user_id    uuid,
  kind       text NOT NULL,
  ip         text NOT NULL DEFAULT '',
  data       jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_user ON audit_log(user_id, id DESC);

CREATE TABLE friendships (
  user_a       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       text NOT NULL CHECK (status IN ('pending','accepted')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX friendships_b ON friendships(user_b);

CREATE TABLE posts (
  id         bigserial PRIMARY KEY,
  author_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caption    text NOT NULL DEFAULT '',
  media_keys text[] NOT NULL DEFAULT '{}',
  visibility text NOT NULL DEFAULT 'connections' CHECK (visibility IN ('connections','circle','private')),
  circle_id  uuid REFERENCES circles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX posts_author ON posts(author_id, id DESC);

CREATE TABLE post_likes (
  post_id    bigint NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE post_comments (
  id         bigserial PRIMARY KEY,
  post_id    bigint NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX post_comments_post ON post_comments(post_id, id);

CREATE TABLE stories (
  id         bigserial PRIMARY KEY,
  author_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_key  text NOT NULL,
  caption    text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX stories_author ON stories(author_id, id DESC);
CREATE INDEX stories_exp ON stories(expires_at);

CREATE TABLE story_views (
  story_id  bigint NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, user_id)
);

CREATE TABLE lists (
  id         uuid PRIMARY KEY,
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  title      text NOT NULL,
  kind       text NOT NULL DEFAULT 'todo' CHECK (kind IN ('todo','shopping','chores')),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lists_circle ON lists(circle_id);

CREATE TABLE list_items (
  id          bigserial PRIMARY KEY,
  list_id     uuid NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  text        text NOT NULL,
  done        boolean NOT NULL DEFAULT false,
  assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  done_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX list_items_list ON list_items(list_id, id);

CREATE TABLE emergency_contacts (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  phone      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX emergency_user ON emergency_contacts(user_id);

CREATE TABLE notifications (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  data       jsonb NOT NULL DEFAULT '{}',
  read       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, id DESC);
