-- Feature flags, festival looks, remote app settings and admin grants. All managed from the admin console.

CREATE TABLE feature_flags (
  key          text PRIMARY KEY,
  description  text NOT NULL DEFAULT '',
  enabled      boolean NOT NULL DEFAULT false,
  rollout_pct  int NOT NULL DEFAULT 100 CHECK (rollout_pct BETWEEN 0 AND 100),
  platforms    text[] NOT NULL DEFAULT '{ios,android}',
  min_version  text NOT NULL DEFAULT '',
  public       boolean NOT NULL DEFAULT false,   -- readable before sign-in (splash, sign-in screens)
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE seasons (
  id            bigserial PRIMARY KEY,
  key           text NOT NULL UNIQUE,
  name          text NOT NULL,
  starts_on     date NOT NULL,
  ends_on       date NOT NULL,
  yearly        boolean NOT NULL DEFAULT true,  -- repeats every year on the same dates (fixed-date festivals)
  colors        text[] NOT NULL DEFAULT '{#c24a72,#a63d60,#7d2848}',
  tagline       text NOT NULL DEFAULT '',
  greeting_title text NOT NULL DEFAULT '',
  greeting_body  text NOT NULL DEFAULT '',
  icon_key      text NOT NULL DEFAULT '',       -- which alternate app icon to offer
  enabled       boolean NOT NULL DEFAULT true,
  greeted_year  int NOT NULL DEFAULT 0,         -- last year the greeting push went out
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_config (
  key        text PRIMARY KEY,
  value      text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_grants (
  email      text PRIMARY KEY,
  granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO feature_flags(key, description, enabled, public) VALUES
 ('stories',          'Stories row in Chat and story posting', true, false),
 ('feed',             'The Feed tab', true, false),
 ('snaps',            'View-once photo messages', true, false),
 ('meetups',          'Meet up with everyone''s travel time', true, false),
 ('live_links',       'Shareable live location links', true, false),
 ('driving_reports',  'Driving tab and weekly drive reports', true, false),
 ('pets',             'Pets in a space', true, false),
 ('festival_themes',  'Festival looks for the launch screen and icon', true, true),
 ('google_signin',    'Show Sign in with Google', true, true),
 ('limit_requests',   'Let people ask for higher limits', true, false);

INSERT INTO seasons(key, name, starts_on, ends_on, yearly, colors, tagline, greeting_title, greeting_body, icon_key) VALUES
 ('new_year',     'New Year',          '2027-01-01', '2027-01-02', true,  '{#2b2f77,#1f2260,#121442}', 'A new year, together', 'Happy New Year',         'Wishing you and your people a safe and happy year.', 'new_year'),
 ('republic_day', 'Republic Day',      '2027-01-25', '2027-01-26', true,  '{#e6862f,#b8622a,#1c7a4a}', 'Jai Hind',              'Happy Republic Day',     'Wishing you a proud Republic Day.',                  'republic'),
 ('holi',         'Holi',              '2027-03-21', '2027-03-23', false, '{#d6458a,#8a4cc2,#e6862f}', 'Happy Holi',            'Happy Holi',             'Play safe and stay close.',                          'holi'),
 ('independence', 'Independence Day',  '2027-08-14', '2027-08-15', true,  '{#e6862f,#b8622a,#1c7a4a}', 'Jai Hind',              'Happy Independence Day', 'Wishing you a proud Independence Day.',              'independence'),
 ('diwali',       'Diwali',            '2027-10-28', '2027-10-30', false, '{#c9791d,#8a3d12,#4a1a10}', 'Happy Diwali',          'Happy Diwali',           'Wishing you light and safe travels.',                'diwali'),
 ('christmas',    'Christmas',         '2026-12-23', '2026-12-26', true,  '{#a8353a,#7d2430,#1f5a3b}', 'Merry Christmas',       'Merry Christmas',        'Wishing you a warm and safe Christmas.',             'christmas');
