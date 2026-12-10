-- Logo and launch picture uploaded from the admin console. Empty means the app uses what it was built with.
CREATE TABLE brand_assets (
  kind         text PRIMARY KEY CHECK (kind IN ('logo','splash')),
  content_type text NOT NULL,
  data         bytea NOT NULL,
  version      int NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL
);
