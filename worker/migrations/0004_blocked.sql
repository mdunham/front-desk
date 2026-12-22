-- A call from a number Matthew blocked. It goes straight to voicemail and never counts as missed.
ALTER TABLE calls ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
