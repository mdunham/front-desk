-- Incoming texts (plan 6.1). One row per text, shown in the same conversation as the sender's calls.
CREATE TABLE texts (
  id TEXT PRIMARY KEY, -- Twilio's MessageSid
  business_id TEXT NOT NULL,
  person_id INTEGER REFERENCES people (id) ON DELETE SET NULL,
  from_number TEXT NOT NULL,
  to_number TEXT NOT NULL,
  body TEXT NOT NULL,
  media INTEGER NOT NULL DEFAULT 0, -- attachments, which stay at Twilio
  keyword TEXT CHECK (keyword IN ('stop', 'start')), -- the newest one says whether they can be texted
  blocked INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  done_at INTEGER
);
CREATE INDEX texts_by_time ON texts (business_id, at);
CREATE INDEX texts_by_person ON texts (person_id, at);

-- Searched like a call: the text's own id stands where a call's would.
CREATE TRIGGER search_text_added AFTER INSERT ON texts BEGIN
  INSERT INTO search_docs (business_id, source, ref, call_id, body) SELECT new.business_id, 'text', new.id, new.id, new.body WHERE new.body <> '';
  INSERT INTO search_docs (business_id, source, ref, call_id, body, digits)
    VALUES (new.business_id, 'number', new.id, new.id, new.from_number, replace(new.from_number, '+', ''));
END;
CREATE TRIGGER search_text_removed AFTER DELETE ON texts BEGIN
  DELETE FROM search_docs WHERE call_id = old.id;
END;
