-- Location points record whether they were shared with the circle when received, and when the server got them.
-- Circle members only ever see shared points received after they joined.
ALTER TABLE locations
  ADD COLUMN shared      boolean     NOT NULL DEFAULT true,
  ADD COLUMN received_at timestamptz NOT NULL DEFAULT now();

-- A media object belongs to exactly one message, so a view-once claim is unambiguous.
CREATE UNIQUE INDEX messages_media_key ON messages(media_key) WHERE media_key IS NOT NULL;
