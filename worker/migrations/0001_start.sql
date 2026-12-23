-- Times are milliseconds since 1970, UTC. Every table has a business_id so more customers can be added later.

CREATE TABLE people (
  id INTEGER PRIMARY KEY,
  business_id TEXT NOT NULL,
  number TEXT NOT NULL,
  name TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (business_id, number)
);

CREATE TABLE calls (
  id TEXT PRIMARY KEY, -- Twilio's CallSid
  business_id TEXT NOT NULL,
  person_id INTEGER REFERENCES people (id) ON DELETE SET NULL, -- empty when the number was withheld
  from_number TEXT NOT NULL,
  to_number TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  outcome TEXT NOT NULL CHECK (outcome IN ('missed', 'owner', 'assistant', 'voicemail')), -- who took it last
  assistant_ended TEXT CHECK (assistant_ended IN ('done', 'transfer', 'failed')),
  assistant_seconds INTEGER,
  owner_seconds INTEGER, -- includes the few seconds before pressing 1
  note TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX calls_by_time ON calls (business_id, started_at);
CREATE INDEX calls_by_person ON calls (person_id, started_at);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  call_id TEXT NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('message', 'voicemail')),
  name TEXT,
  callback TEXT,
  company TEXT,
  reason TEXT,
  best_time TEXT,
  urgent INTEGER NOT NULL DEFAULT 0,
  recording_url TEXT,
  seconds INTEGER,
  created_at INTEGER NOT NULL,
  done_at INTEGER
);
CREATE INDEX messages_by_call ON messages (call_id);

CREATE TABLE transcript_lines (
  business_id TEXT NOT NULL,
  call_id TEXT NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  who TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (call_id, n)
);
CREATE INDEX transcript_lines_by_time ON transcript_lines (at);

CREATE TABLE reminders (
  id INTEGER PRIMARY KEY,
  business_id TEXT NOT NULL,
  call_id TEXT NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
  due_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  done_at INTEGER
);
CREATE INDEX reminders_by_call ON reminders (call_id);
CREATE INDEX reminders_by_due ON reminders (business_id, due_at);

-- Not tied to calls, so deleting a call doesn't change what the month cost.
CREATE TABLE usage (
  business_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  kind TEXT NOT NULL, -- assistant_seconds, owner_seconds or voicemail_seconds
  amount INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (business_id, call_id, kind)
);
CREATE INDEX usage_by_time ON usage (business_id, at);
