-- Sign-up waits here until the emailed code is entered: no account exists for an address nobody has proved.
-- Each attempt has its own id and code, so a second sign-up with the same address cannot take over the first.
CREATE TABLE pending_signups (
  id            uuid PRIMARY KEY,
  email         text NOT NULL,
  username      text NOT NULL,
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  code_hash     bytea NOT NULL,
  attempts      int  NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);
CREATE INDEX pending_signups_email ON pending_signups(email);

-- sign in with an emailed code
ALTER TABLE email_codes DROP CONSTRAINT email_codes_purpose_check;
ALTER TABLE email_codes ADD CONSTRAINT email_codes_purpose_check CHECK (purpose IN ('verify','reset','email_change','signin'));
