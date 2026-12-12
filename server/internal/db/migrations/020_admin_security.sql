-- Security keys (and device passkeys such as Touch ID) that an administrator signs in to the console with.
CREATE TABLE admin_credentials (
  id         bytea PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL DEFAULT '',
  credential jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX admin_credentials_user ON admin_credentials(user_id);
