-- Matthew's topics, and which calls are tagged with them. Tags point at the topic's number, so a rename follows.
CREATE TABLE topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  hint TEXT NOT NULL DEFAULT '',
  retired_at INTEGER,
  UNIQUE (business_id, name)
);
CREATE TABLE call_topics (
  business_id TEXT NOT NULL,
  call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  topic_id INTEGER NOT NULL REFERENCES topics(id),
  set_by TEXT NOT NULL, -- assistant, rule or owner
  at INTEGER NOT NULL,
  PRIMARY KEY (call_id, topic_id)
);
-- Once Matthew changes a call's tags, a late save can't change them back.
ALTER TABLE calls ADD COLUMN topics_fixed INTEGER NOT NULL DEFAULT 0;
