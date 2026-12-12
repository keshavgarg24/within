-- The install counts in the console start from zero at the moment this runs; the console can start them again.
INSERT INTO app_config(key,value) VALUES('stats_since', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) ON CONFLICT (key) DO NOTHING;
