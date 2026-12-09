-- An admin-scheduled deletion must not be undone by the person; and restoring must put discoverability back as it was.
ALTER TABLE users
  ADD COLUMN deletion_by_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN discoverable_before_deletion boolean;
