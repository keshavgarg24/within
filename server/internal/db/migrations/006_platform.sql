-- Accounts: roles, suspension, scheduled deletion, activity.
ALTER TABLE users
  ADD COLUMN is_admin            boolean     NOT NULL DEFAULT false,
  ADD COLUMN suspended_at        timestamptz,
  ADD COLUMN suspended_reason    text        NOT NULL DEFAULT '',
  ADD COLUMN deletion_requested_at timestamptz,
  ADD COLUMN deletion_due_at     timestamptz,
  ADD COLUMN last_seen_at        timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN timezone            text        NOT NULL DEFAULT 'UTC',
  ADD COLUMN locale              text        NOT NULL DEFAULT 'en',
  ADD COLUMN status_emoji        text        NOT NULL DEFAULT '',
  ADD COLUMN status_until        timestamptz;
CREATE INDEX users_deletion_due ON users(deletion_due_at) WHERE deletion_due_at IS NOT NULL;
CREATE INDEX users_last_seen ON users(last_seen_at);
CREATE INDEX users_status_until ON users(status_until) WHERE status_until IS NOT NULL;

-- Sessions remember where they came from; a 'siri' session can only call the small Siri API.
ALTER TABLE sessions
  ADD COLUMN scope       text NOT NULL DEFAULT 'full' CHECK (scope IN ('full','siri')),
  ADD COLUMN ip          text NOT NULL DEFAULT '',
  ADD COLUMN platform    text NOT NULL DEFAULT '',
  ADD COLUMN app_version text NOT NULL DEFAULT '';

-- Per-user privacy and preferences.
CREATE TABLE user_settings (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_online     boolean NOT NULL DEFAULT true,
  read_receipts   boolean NOT NULL DEFAULT true,
  friend_requests text    NOT NULL DEFAULT 'everyone' CHECK (friend_requests IN ('everyone','circles','nobody')),
  units           text    NOT NULL DEFAULT 'metric'   CHECK (units IN ('metric','imperial')),
  quiet_start     smallint CHECK (quiet_start BETWEEN 0 AND 1439), -- minutes after local midnight
  quiet_end       smallint CHECK (quiet_end   BETWEEN 0 AND 1439),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Which notifications each person wants, by category and channel. Missing rows mean "on".
CREATE TABLE notification_prefs (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL,
  push     boolean NOT NULL DEFAULT true,
  email    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, category)
);

ALTER TABLE notifications ADD COLUMN category text NOT NULL DEFAULT '';

-- Outgoing mail, processed by a worker so a slow provider never blocks a request.
CREATE TABLE email_outbox (
  id          bigserial PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  to_email    text NOT NULL,
  template    text NOT NULL,
  category    text NOT NULL DEFAULT 'account',
  data        jsonb NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','skipped')),
  attempts    int  NOT NULL DEFAULT 0,
  last_error  text NOT NULL DEFAULT '',
  send_after  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  message_id  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_outbox_due ON email_outbox(send_after) WHERE status = 'queued';
CREATE INDEX email_outbox_user ON email_outbox(user_id, id DESC);

-- One-time codes (email verification, password reset, email change). Only hashes are stored.
CREATE TABLE email_codes (
  id         bigserial PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  email      text NOT NULL,
  purpose    text NOT NULL CHECK (purpose IN ('verify','reset','email_change')),
  code_hash  bytea NOT NULL,
  target     text NOT NULL DEFAULT '',
  attempts   int  NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_codes_lookup ON email_codes(email, purpose, id DESC);

-- Limits: defaults live in code; a row overrides them for one person.
CREATE TABLE user_limits (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  max_circles int,
  max_members int,
  max_places  int,
  max_pets    int,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE limit_requests (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('circles','members','places','pets')),
  requested  int  NOT NULL CHECK (requested > 0),
  reason     text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  granted    int,
  note       text NOT NULL DEFAULT '',
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX limit_requests_status ON limit_requests(status, created_at);
CREATE UNIQUE INDEX limit_requests_one_open ON limit_requests(user_id, kind) WHERE status = 'pending';

-- Circles: rules, look, and who may join.
ALTER TABLE circles
  ADD COLUMN description        text    NOT NULL DEFAULT '',
  ADD COLUMN emoji              text    NOT NULL DEFAULT '',
  ADD COLUMN join_approval      boolean NOT NULL DEFAULT false,
  ADD COLUMN members_add_places boolean NOT NULL DEFAULT true,
  ADD COLUMN reports_visible_to text    NOT NULL DEFAULT 'members' CHECK (reports_visible_to IN ('members','admins')),
  ADD COLUMN speed_alert_kmh    int     CHECK (speed_alert_kmh BETWEEN 30 AND 250),
  ADD COLUMN invite_expires_at  timestamptz;

ALTER TABLE circle_members ADD COLUMN sharing_resume_at timestamptz;
CREATE INDEX circle_members_resume ON circle_members(sharing_resume_at) WHERE sharing_resume_at IS NOT NULL;

CREATE TABLE circle_join_requests (
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (circle_id, user_id)
);

CREATE TABLE circle_bans (
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  banned_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (circle_id, user_id)
);

-- Rows that outlive their creator must not block deleting the account.
ALTER TABLE places ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE places DROP CONSTRAINT places_created_by_fkey;
ALTER TABLE places ADD CONSTRAINT places_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE pets ADD COLUMN created_by uuid REFERENCES users(id) ON DELETE SET NULL;

-- Safety and moderation between people.
CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX blocks_blocked ON blocks(blocked_id);

CREATE TABLE reports (
  id          uuid PRIMARY KEY,
  reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_user uuid REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('user','post','message','story','other')),
  target_ref  text NOT NULL DEFAULT '',
  reason      text NOT NULL,
  details     text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  resolved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reports_status ON reports(status, created_at DESC);

-- What a phone says about itself, so the circle can tell "location off" from "just still".
CREATE TABLE device_state (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  location_perm text NOT NULL DEFAULT 'unknown' CHECK (location_perm IN ('always','while_using','denied','undetermined','unknown')),
  precise       boolean NOT NULL DEFAULT true,
  notifications boolean NOT NULL DEFAULT true,
  battery_saver boolean NOT NULL DEFAULT false,
  network       text NOT NULL DEFAULT '',
  app_version   text NOT NULL DEFAULT '',
  os            text NOT NULL DEFAULT '',
  model         text NOT NULL DEFAULT '',
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE devices
  ADD COLUMN app_version text NOT NULL DEFAULT '',
  ADD COLUMN os          text NOT NULL DEFAULT '',
  ADD COLUMN model       text NOT NULL DEFAULT '';

-- Live location links for people who are not in the app.
CREATE TABLE share_links (
  id            uuid PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    bytea NOT NULL UNIQUE,
  label         text NOT NULL DEFAULT '',
  show_battery  boolean NOT NULL DEFAULT true,
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  views         int NOT NULL DEFAULT 0,
  last_view_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX share_links_user ON share_links(user_id, created_at DESC);

-- "Meet me here": a point the circle is heading to, with everyone's ETA.
CREATE TABLE meetups (
  id         uuid PRIMARY KEY,
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  name       text NOT NULL,
  address    text NOT NULL DEFAULT '',
  lat        double precision NOT NULL,
  lng        double precision NOT NULL,
  expires_at timestamptz NOT NULL,
  ended_at   timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meetups_circle ON meetups(circle_id, expires_at) WHERE ended_at IS NULL;

CREATE TABLE meetup_arrivals (
  meetup_id  uuid NOT NULL REFERENCES meetups(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  arrived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meetup_id, user_id)
);

-- Journeys can be a "safe walk" with a deadline: no arrival by then alerts the circle.
ALTER TABLE journeys
  ADD COLUMN kind             text NOT NULL DEFAULT 'journey' CHECK (kind IN ('journey','safe_walk')),
  ADD COLUMN deadline_at      timestamptz,
  ADD COLUMN overdue_notified boolean NOT NULL DEFAULT false;
CREATE INDEX journeys_deadline ON journeys(deadline_at) WHERE ended_at IS NULL AND deadline_at IS NOT NULL;

-- Chats: groups can be managed, and everyone can mute or pin a conversation.
ALTER TABLE rooms ADD COLUMN created_by uuid REFERENCES users(id) ON DELETE SET NULL, ADD COLUMN avatar_key text;
ALTER TABLE room_members
  ADD COLUMN role        text NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  ADD COLUMN muted_until timestamptz,
  ADD COLUMN pinned      boolean NOT NULL DEFAULT false;

-- Every push attempt, for the admin console and for debugging delivery.
CREATE TABLE push_log (
  id         bigserial PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  category   text NOT NULL DEFAULT '',
  kind       text NOT NULL DEFAULT '',
  title      text NOT NULL DEFAULT '',
  body       text NOT NULL DEFAULT '',
  platform   text NOT NULL DEFAULT '',
  status     text NOT NULL,
  error      text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_log_user ON push_log(user_id, id DESC);
CREATE INDEX push_log_created ON push_log(created_at);

-- Remembers which one-off messages (reminders, digests) were already sent, so a restart never repeats them.
CREATE TABLE sent_markers (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    text NOT NULL,
  ref     text NOT NULL DEFAULT '',
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, ref)
);
CREATE INDEX sent_markers_sent ON sent_markers(sent_at);

-- Heartbeat of the background jobs, visible to admins.
CREATE TABLE job_runs (
  name        text PRIMARY KEY,
  last_run_at timestamptz NOT NULL,
  last_ok     boolean NOT NULL DEFAULT true,
  last_error  text NOT NULL DEFAULT '',
  runs        bigint NOT NULL DEFAULT 0
);

CREATE INDEX audit_kind ON audit_log(kind, id DESC);
