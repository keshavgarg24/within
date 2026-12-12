-- More switches the console can flip without an app update. Every one is on to begin with.
INSERT INTO feature_flags(key, description, enabled, public) VALUES
 ('mashups',          'Emoji Kitchen mashups in the sticker panel', true, false),
 ('places_journal',   'Places you have been, with photos and suggestions', true, false),
 ('place_ideas',      'Offer to save a place when someone stays somewhere for days (push and sheet)', true, false),
 ('smart_push',       'Occasional tips and reminders by push notification', true, false),
 ('live_trails',      'Show the path of people who are moving on the home map', true, false),
 ('trip_outline',     'Main points and tooltips on trip screens', true, false),
 ('sponsor_prompt',   'The one-time hello from the developer after creating or joining a space', true, false),
 ('notify_prompt',    'The gentle sheet asking to turn notifications on', true, false),
 ('quick_greetings',  'Short greetings such as love ya shown as a big animated emoji', true, false),
 ('post_editing',     'Edit and delete posts and stories', true, false)
ON CONFLICT (key) DO NOTHING;
