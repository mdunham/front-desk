-- One row per emailed code. Kept a day, because the daily limits count them.
CREATE TABLE sign_in_codes (
  id TEXT PRIMARY KEY, -- hash of the secret held by the browser that asked
  business_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  visitor TEXT NOT NULL, -- network address, for the limit per visitor
  tries INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  used_at INTEGER -- when it signed someone in, or was cancelled
);
CREATE INDEX sign_in_codes_by_time ON sign_in_codes (business_id, created_at);

-- One row per signed-in device. Deleting it signs that device out.
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused, so a late tap can't sign out a newer device
  business_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
