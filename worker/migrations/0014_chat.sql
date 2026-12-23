-- 1 on a typed chat from the website's call page (chat.js). It is kept like a call, so the inbox, transcripts,
-- messages, notes and search need no special case.
ALTER TABLE calls ADD COLUMN chat INTEGER NOT NULL DEFAULT 0;
