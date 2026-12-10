-- Notifications sent from the admin console (now or later), and the automatic ones the team can edit and switch off.
CREATE TABLE campaigns (
  id         uuid PRIMARY KEY,
  title      text NOT NULL,
  body       text NOT NULL,
  audience   jsonb NOT NULL,
  priority   text NOT NULL DEFAULT 'normal' CHECK (priority IN ('quiet','normal','urgent')),
  link       text NOT NULL DEFAULT '',
  push       boolean NOT NULL DEFAULT true,
  email      boolean NOT NULL DEFAULT false,
  send_at    timestamptz NOT NULL DEFAULT now(),
  sent_at    timestamptz,
  recipients integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaigns_due ON campaigns(send_at) WHERE sent_at IS NULL;

ALTER TABLE push_log ADD COLUMN campaign_id uuid;
CREATE INDEX push_log_campaign ON push_log(campaign_id) WHERE campaign_id IS NOT NULL;

CREATE TABLE automations (
  key     text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  title   text NOT NULL,
  body    text NOT NULL,
  link    text NOT NULL DEFAULT ''
);
INSERT INTO automations(key,title,body,link) VALUES
 ('welcome',     'Welcome to Within', 'Your people, on one quiet map. Create a space and invite them.', '/'),
 ('no_space',    'Make your first space', 'Family, flatmates or the trip group. It takes a minute.', '/'),
 ('invite',      'Your space is quiet', 'Share the invite code so your people show up on the map.', '/'),
 ('add_places',  'Never ask "reached?" again', 'Add Home and Work to get arrival alerts.', '/'),
 ('first_chat',  'Say hello', 'Send a voice note or a sticker to your space.', '/chat'),
 ('first_post',  'Share a moment', 'Post a photo only your people can see.', '/feed'),
 ('come_back',   'Your people are on the map', 'See where everyone is today.', '/'),
 ('weekend',     'Plans for the weekend?', 'Drop a meet-up point and watch everyone arrive.', '/');
