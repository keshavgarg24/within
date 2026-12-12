-- Places a person has been, kept as a little journal: a name, a day, photos and who was there.
CREATE TABLE visited_places (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  note        text NOT NULL DEFAULT '',
  media_keys  text[] NOT NULL DEFAULT '{}',
  with_users  uuid[] NOT NULL DEFAULT '{}',
  visited_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visited_places_user ON visited_places(user_id, visited_at DESC);

-- Spots the person said "not this one" to, so the same suggestion does not come back.
CREATE TABLE visited_dismissed (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cell    text NOT NULL,
  PRIMARY KEY (user_id, cell)
);
