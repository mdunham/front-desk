-- 1 on a call Matthew made with Call back. from_number is still the other person's and to_number the
-- business's, as on every other call, so history and search need no special case.
ALTER TABLE calls ADD COLUMN outgoing INTEGER NOT NULL DEFAULT 0;
