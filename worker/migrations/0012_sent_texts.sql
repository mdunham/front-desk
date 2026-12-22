-- Texts Matthew sends (plan 6.2). Kept apart from the incoming ones, so nothing he wrote can ask for him,
-- count as an opt-out, or show as something a caller said.
CREATE TABLE sent_texts (
  id TEXT PRIMARY KEY, -- made by the page, so one tap can't send twice
  business_id TEXT NOT NULL,
  person_id INTEGER REFERENCES people (id) ON DELETE SET NULL,
  from_number TEXT NOT NULL,
  to_number TEXT NOT NULL,
  body TEXT NOT NULL,
  sid TEXT, -- Twilio's MessageSid, once it says it has the text
  state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'sent', 'delivered', 'failed', 'unknown')),
  error INTEGER, -- Twilio's error code
  at INTEGER NOT NULL
);
CREATE INDEX sent_texts_by_person ON sent_texts (person_id, at);

CREATE TRIGGER search_sent_added AFTER INSERT ON sent_texts BEGIN
  INSERT INTO search_docs (business_id, source, ref, call_id, who, body) VALUES (new.business_id, 'text', new.id, new.id, 'You', new.body);
  INSERT INTO search_docs (business_id, source, ref, call_id, body, digits)
    VALUES (new.business_id, 'number', new.id, new.id, new.to_number, replace(new.to_number, '+', ''));
END;
CREATE TRIGGER search_sent_removed AFTER DELETE ON sent_texts BEGIN
  DELETE FROM search_docs WHERE call_id = old.id;
END;
