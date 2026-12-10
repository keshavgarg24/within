-- Messaging, groups, privacy and calls.

-- rooms.rev counts every change inside a room. Writing it locks the room row until commit, so a reader that has seen
-- revision N has seen every change up to N: clients catch up with "everything after N".
ALTER TABLE rooms
  ADD COLUMN rev               bigint NOT NULL DEFAULT 0,
  ADD COLUMN description       text   NOT NULL DEFAULT '',
  ADD COLUMN send_policy       text   NOT NULL DEFAULT 'all'    CHECK (send_policy IN ('all','admins')),
  ADD COLUMN edit_policy       text   NOT NULL DEFAULT 'admins' CHECK (edit_policy IN ('all','admins')),
  ADD COLUMN add_policy        text   NOT NULL DEFAULT 'admins' CHECK (add_policy IN ('all','admins')),
  ADD COLUMN mention_all       text   NOT NULL DEFAULT 'all'    CHECK (mention_all IN ('all','admins')),
  ADD COLUMN slow_seconds      integer NOT NULL DEFAULT 0 CHECK (slow_seconds BETWEEN 0 AND 3600),
  ADD COLUMN disappear_seconds integer NOT NULL DEFAULT 0 CHECK (disappear_seconds BETWEEN 0 AND 7776000),
  ADD COLUMN invite_code       text UNIQUE,
  ADD COLUMN invite_approval   boolean NOT NULL DEFAULT false;

ALTER TABLE room_members
  ADD COLUMN last_delivered_id bigint  NOT NULL DEFAULT 0,
  ADD COLUMN cleared_id        bigint  NOT NULL DEFAULT 0,
  ADD COLUMN joined_at         timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN archived          boolean NOT NULL DEFAULT false,
  ADD COLUMN locked            boolean NOT NULL DEFAULT false,
  ADD COLUMN hidden            boolean NOT NULL DEFAULT false,
  ADD COLUMN preview           text    NOT NULL DEFAULT 'full' CHECK (preview IN ('full','name','none')),
  ADD COLUMN marked_unread     boolean NOT NULL DEFAULT false,
  ADD COLUMN mentions_only     boolean NOT NULL DEFAULT false,
  ADD COLUMN look              jsonb   NOT NULL DEFAULT '{}', -- wallpaper, colour, nickname, folder names
  ADD COLUMN role_ids          uuid[]  NOT NULL DEFAULT '{}';

ALTER TABLE messages
  ADD COLUMN rev        bigint  NOT NULL DEFAULT 0,
  ADD COLUMN meta       jsonb   NOT NULL DEFAULT '{}',
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN forwarded  boolean NOT NULL DEFAULT false,
  ADD COLUMN topic_id   uuid,
  ADD COLUMN mentions   uuid[]  NOT NULL DEFAULT '{}';
ALTER TABLE messages DROP CONSTRAINT messages_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_kind_check
  CHECK (kind IN ('text','image','video','voice','snap','location','sticker','gif','file','poll','contact','system','call'));

UPDATE messages SET rev = id;
UPDATE rooms r SET rev = COALESCE((SELECT max(id) FROM messages m WHERE m.room_id = r.id), 0);
CREATE INDEX messages_room_rev ON messages(room_id, rev);

-- One upload still belongs to one original message; forwards point at the same object.
DROP INDEX IF EXISTS messages_media_key;
CREATE UNIQUE INDEX messages_media_key ON messages(media_key) WHERE media_key IS NOT NULL AND NOT forwarded;
CREATE INDEX messages_media_lookup ON messages(media_key) WHERE media_key IS NOT NULL;

CREATE TABLE message_stars (
  user_id    uuid   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);
CREATE TABLE message_hidden ( -- "delete for me"
  user_id    uuid   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, message_id)
);
CREATE TABLE room_pins (
  room_id    uuid   NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  pinned_by  uuid   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  until      timestamptz,
  PRIMARY KEY (room_id, message_id)
);
CREATE TABLE poll_votes (
  message_id bigint   NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    uuid     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option     smallint NOT NULL,
  PRIMARY KEY (message_id, user_id, option)
);
CREATE TABLE scheduled_messages (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id    uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  payload    jsonb NOT NULL,
  send_at    timestamptz NOT NULL,
  error      text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scheduled_due ON scheduled_messages(send_at) WHERE error = '';

CREATE TABLE room_topics ( -- channels inside a group
  id         uuid PRIMARY KEY,
  room_id    uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name       text NOT NULL,
  emoji      text NOT NULL DEFAULT '',
  admin_only boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE room_roles ( -- named, coloured, mentionable roles
  id      uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name    text NOT NULL,
  color   text NOT NULL DEFAULT '#8b8b93'
);
CREATE TABLE room_join_requests (
  room_id    uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
CREATE TABLE broadcast_lists (
  id         uuid PRIMARY KEY,
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  members    uuid[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Privacy: one rule per setting, plus per-person exceptions that always win.
CREATE TABLE privacy_rules (
  user_id  uuid   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key      text   NOT NULL,
  audience text   NOT NULL CHECK (audience IN ('everyone','contacts','only','except','nobody')),
  people   uuid[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, key)
);
CREATE TABLE privacy_overrides (
  user_id  uuid    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id uuid    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key      text    NOT NULL,
  allow    boolean NOT NULL,
  PRIMARY KEY (user_id, other_id, key)
);
ALTER TABLE user_settings ADD COLUMN chat_prefs jsonb NOT NULL DEFAULT '{}';

CREATE TABLE stickers ( -- stickers people make or save
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_key  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, media_key)
);

CREATE TABLE voip_devices (
  token      text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid REFERENCES sessions(id) ON DELETE CASCADE,
  platform   text NOT NULL CHECK (platform IN ('ios','android')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX voip_devices_user ON voip_devices(user_id);

CREATE TABLE calls (
  id          uuid PRIMARY KEY,
  room_id     uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  mode        text NOT NULL DEFAULT 'call' CHECK (mode IN ('call','broadcast','voiceroom')),
  created_by  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  ended_at    timestamptz
);
CREATE UNIQUE INDEX calls_active ON calls(room_id) WHERE ended_at IS NULL;
CREATE INDEX calls_room ON calls(room_id, created_at DESC);

CREATE TABLE call_participants (
  call_id    uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state      text NOT NULL CHECK (state IN ('ringing','joined','declined','left','missed')),
  can_speak  boolean NOT NULL DEFAULT true,
  hand       boolean NOT NULL DEFAULT false,
  muted      boolean NOT NULL DEFAULT false,
  joined_at  timestamptz,
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, user_id)
);
CREATE INDEX call_participants_user ON call_participants(user_id);
