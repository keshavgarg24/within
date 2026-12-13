-- When a refresh token was last replaced, and whether its predecessor has already been given its one retry.
ALTER TABLE sessions ADD COLUMN rotated_at timestamptz, ADD COLUMN prev_retried boolean NOT NULL DEFAULT false;
UPDATE sessions SET rotated_at = last_used_at;
