-- The assistant's setup, saved in versions: at most one draft, at most one live, and every past one.
CREATE TABLE versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused, because calls point at it
  business_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('draft', 'live', 'past')),
  data TEXT NOT NULL, -- JSON, the shape of builtIn in src/setup.js
  created_at INTEGER NOT NULL,
  published_at INTEGER -- the last time it went live
);
CREATE UNIQUE INDEX versions_one_each ON versions (business_id, state) WHERE state <> 'past';

-- Which version a call used. Empty means the built-in one.
ALTER TABLE calls ADD COLUMN version_id INTEGER;
