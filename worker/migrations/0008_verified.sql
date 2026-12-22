-- 1 when the caller's phone company vouched for the number.
ALTER TABLE calls ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
