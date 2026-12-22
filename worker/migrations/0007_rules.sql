-- The name of the caller rule a call used, as it was then. Empty means none matched.
ALTER TABLE calls ADD COLUMN rule TEXT;
