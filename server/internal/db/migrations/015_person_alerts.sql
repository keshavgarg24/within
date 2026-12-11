-- What one person wants to hear about another: switching off, say, driving alerts about one family member only.
CREATE TABLE person_alert_prefs (
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted     text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (viewer_id, target_id)
);
