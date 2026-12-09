ALTER TABLE locations ADD COLUMN phone_use boolean NOT NULL DEFAULT false;

-- Where and since when the user has been (roughly) stationary.
ALTER TABLE last_location
  ADD COLUMN stay_since timestamptz,
  ADD COLUMN stay_lat   double precision,
  ADD COLUMN stay_lng   double precision;

ALTER TABLE places ADD COLUMN icon text NOT NULL DEFAULT 'pin';

-- A bubble hides the precise position from one circle for a while, showing only an area.
ALTER TABLE circle_members
  ADD COLUMN bubble_until  timestamptz,
  ADD COLUMN bubble_lat    double precision,
  ADD COLUMN bubble_lng    double precision,
  ADD COLUMN bubble_radius real;

-- Viewers who switched off arrive/leave pushes for one person. No row means alerts are on.
CREATE TABLE alert_mutes (
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (viewer_id, target_id)
);

CREATE TABLE pets (
  id         uuid PRIMARY KEY,
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  name       text NOT NULL,
  species    text NOT NULL DEFAULT 'dog',
  avatar_key text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pets_circle ON pets(circle_id);

CREATE TABLE pet_care (
  id         bigserial PRIMARY KEY,
  pet_id     uuid NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('walk','feed','meds','groom','vet','other')),
  note       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pet_care_pet ON pet_care(pet_id, id DESC);

CREATE TABLE gatherings (
  id         uuid PRIMARY KEY,
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  title      text NOT NULL,
  place      text NOT NULL DEFAULT '',
  starts_at  timestamptz NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gatherings_circle ON gatherings(circle_id, starts_at);

-- "Follow my journey": a destination shared with one circle until arrival.
CREATE TABLE journeys (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  circle_id  uuid NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  name       text NOT NULL,
  lat        double precision NOT NULL,
  lng        double precision NOT NULL,
  total_m    double precision NOT NULL DEFAULT 0,
  eta_at     timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz,
  arrived    boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX journeys_active ON journeys(user_id) WHERE ended_at IS NULL;

-- ActivityKit push tokens: kind 'start' (push-to-start) or 'update' (one running activity, ref = its subject).
CREATE TABLE activity_tokens (
  token      text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('start','update')),
  ref        text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_tokens_user ON activity_tokens(user_id, kind, ref);

-- Optional, shown only to circle members (for the Call button).
ALTER TABLE users ADD COLUMN phone text NOT NULL DEFAULT '';
