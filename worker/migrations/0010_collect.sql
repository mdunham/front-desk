-- 'accepted', 'refused' or 'limit' on collect-style calls. Empty on every other call.
ALTER TABLE calls ADD COLUMN collect TEXT;
