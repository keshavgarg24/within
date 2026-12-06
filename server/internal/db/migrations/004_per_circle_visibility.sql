-- Per-circle visibility: each point records which circles it was shared with at the moment it was stored.
-- Legacy rows (before this column) are NOT visible to other members: they default to no circles, and
-- received_at is backfilled from the point's own timestamp rather than the migration time.
ALTER TABLE locations ADD COLUMN shared_with uuid[] NOT NULL DEFAULT '{}';
UPDATE locations SET received_at = ts;
ALTER TABLE locations DROP COLUMN shared;
