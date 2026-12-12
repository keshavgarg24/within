-- A feature switched on or off for one person, whatever the flag says for everyone else (by email in the console).
CREATE TABLE feature_flag_users (
  flag_key   text NOT NULL REFERENCES feature_flags(key) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enabled    boolean NOT NULL,
  set_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flag_key, user_id)
);
CREATE INDEX feature_flag_users_user ON feature_flag_users(user_id);
