CREATE TABLE users (
  id            uuid PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  username      text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  bio           text NOT NULL DEFAULT '',
  status        text NOT NULL DEFAULT '',
  avatar_key    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_hash bytea NOT NULL,
  prev_hash    bytea,
  device_name  text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked      boolean NOT NULL DEFAULT false
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE devices (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform   text NOT NULL CHECK (platform IN ('ios','android')),
  push_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (push_token)
);
CREATE INDEX devices_user ON devices(user_id);

CREATE TABLE circles (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  invite_code text NOT NULL UNIQUE,
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE circle_members (
  circle_id uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      text NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  sharing   boolean NOT NULL DEFAULT true,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (circle_id, user_id)
);
CREATE INDEX circle_members_user ON circle_members(user_id);

CREATE TABLE locations (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ts       timestamptz NOT NULL,
  lat      double precision NOT NULL,
  lng      double precision NOT NULL,
  accuracy real NOT NULL DEFAULT 0,
  speed    real NOT NULL DEFAULT 0,
  heading  real NOT NULL DEFAULT 0,
  battery  smallint NOT NULL DEFAULT -1,
  charging boolean NOT NULL DEFAULT false,
  activity text NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, ts)
);

CREATE TABLE last_location (
  user_id  uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ts       timestamptz NOT NULL,
  lat      double precision NOT NULL,
  lng      double precision NOT NULL,
  accuracy real NOT NULL DEFAULT 0,
  speed    real NOT NULL DEFAULT 0,
  heading  real NOT NULL DEFAULT 0,
  battery  smallint NOT NULL DEFAULT -1,
  charging boolean NOT NULL DEFAULT false,
  activity text NOT NULL DEFAULT ''
);

CREATE TABLE places (
  id         uuid PRIMARY KEY,
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  name       text NOT NULL,
  lat        double precision NOT NULL,
  lng        double precision NOT NULL,
  radius     real NOT NULL CHECK (radius BETWEEN 25 AND 5000),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX places_circle ON places(circle_id);

CREATE TABLE place_state (
  place_id uuid NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  inside   boolean NOT NULL,
  PRIMARY KEY (place_id, user_id)
);

CREATE TABLE events (
  id         bigserial PRIMARY KEY,
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  data       jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_circle ON events(circle_id, id DESC);

CREATE TABLE rooms (
  id         uuid PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('dm','group','circle')),
  name       text NOT NULL DEFAULT '',
  circle_id  uuid REFERENCES circles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX rooms_circle ON rooms(circle_id) WHERE kind = 'circle';

CREATE TABLE room_members (
  room_id      uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX room_members_user ON room_members(user_id);

CREATE TABLE messages (
  id         bigserial PRIMARY KEY,
  room_id    uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  sender_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       text NOT NULL DEFAULT '',
  media_key  text,
  kind       text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','image','video','voice','snap','location')),
  view_once  boolean NOT NULL DEFAULT false,
  reply_to   bigint REFERENCES messages(id) ON DELETE SET NULL,
  client_id  text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sender_id, client_id)
);
CREATE INDEX messages_room ON messages(room_id, id DESC);

CREATE TABLE message_reactions (
  message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      text NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE message_views (
  message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
