-- End-to-end encryption: the PUBLIC halves of each phone's keys. Private keys never leave the phone.
CREATE TABLE e2e_devices (
  user_id    uuid    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  text    NOT NULL,
  session_id uuid    NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  sign_pub   text    NOT NULL, -- the phone's long-term identity (Ed25519)
  key_id     integer NOT NULL, -- the current message key, rotated weekly
  pub        text    NOT NULL, -- X25519
  sig        text    NOT NULL, -- the identity's signature over the message key
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id)
);

-- Live location shared into a chat for a while.
CREATE TABLE live_shares (
  message_id bigint PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  room_id    uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  until      timestamptz NOT NULL,
  lat        double precision,
  lng        double precision,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX live_shares_user ON live_shares(user_id);
