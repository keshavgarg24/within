-- Help requests. There is no support inbox: everything arrives here and answers are sent from the admin console.
CREATE TABLE support_tickets (
  id         bigserial PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE, -- empty for the website form
  email      text NOT NULL,
  name       text NOT NULL DEFAULT '',
  subject    text NOT NULL,
  source     text NOT NULL DEFAULT 'app' CHECK (source IN ('app','web')),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  unread     boolean NOT NULL DEFAULT true, -- something the team has not answered
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_tickets_open ON support_tickets(status, updated_at DESC);
CREATE INDEX support_tickets_user ON support_tickets(user_id, updated_at DESC);

CREATE TABLE support_messages (
  id         bigserial PRIMARY KEY,
  ticket_id  bigint NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  from_team  boolean NOT NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_ticket ON support_messages(ticket_id, id);

-- An email campaign carries what to render (custom or app update); push campaigns leave it empty.
ALTER TABLE campaigns ADD COLUMN mail jsonb;
