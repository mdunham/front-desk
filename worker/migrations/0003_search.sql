-- Search. Everything searchable is copied into search_docs, and search_fts indexes its words.
-- Triggers keep both in step, so deleting a call or an old transcript deletes it from search too.
-- Texts (phase 6) become one more "source" here, with their own triggers.
CREATE TABLE search_docs (
  id INTEGER PRIMARY KEY,
  business_id TEXT NOT NULL,
  source TEXT NOT NULL, -- line, message, number, note or person
  ref TEXT NOT NULL,    -- which row it was copied from
  call_id TEXT,
  person_id INTEGER,    -- only for a person's own name and note
  who TEXT,             -- who said a transcript line
  body TEXT NOT NULL,
  digits TEXT,          -- phone numbers and other long numbers, digits only
  UNIQUE (source, ref)
);
CREATE INDEX search_docs_by_call ON search_docs (call_id);
CREATE INDEX search_docs_by_digits ON search_docs (business_id, digits) WHERE digits IS NOT NULL;

CREATE VIRTUAL TABLE search_fts USING fts5 (body, content = 'search_docs', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');
CREATE TRIGGER search_docs_added AFTER INSERT ON search_docs BEGIN
  INSERT INTO search_fts (rowid, body) VALUES (new.id, new.body);
END;
CREATE TRIGGER search_docs_removed AFTER DELETE ON search_docs BEGIN
  INSERT INTO search_fts (search_fts, rowid, body) VALUES ('delete', old.id, old.body);
END;
CREATE TRIGGER search_docs_changed AFTER UPDATE OF body ON search_docs BEGIN
  INSERT INTO search_fts (search_fts, rowid, body) VALUES ('delete', old.id, old.body);
  INSERT INTO search_fts (rowid, body) VALUES (new.id, new.body);
END;

CREATE TRIGGER search_line_added AFTER INSERT ON transcript_lines BEGIN
  INSERT INTO search_docs (business_id, source, ref, call_id, who, body) VALUES (new.business_id, 'line', new.call_id || ':' || new.n, new.call_id, new.who, new.text);
END;
CREATE TRIGGER search_line_changed AFTER UPDATE OF text ON transcript_lines BEGIN
  UPDATE search_docs SET body = new.text WHERE source = 'line' AND ref = new.call_id || ':' || new.n;
END;
CREATE TRIGGER search_line_removed AFTER DELETE ON transcript_lines BEGIN
  DELETE FROM search_docs WHERE source = 'line' AND ref = old.call_id || ':' || old.n;
END;

CREATE TRIGGER search_message_added AFTER INSERT ON messages
WHEN coalesce(new.reason, new.name, new.company, new.callback, new.best_time) IS NOT NULL BEGIN
  INSERT INTO search_docs (business_id, source, ref, call_id, body) VALUES (new.business_id, 'message', new.id, new.call_id,
    trim(coalesce(new.reason, '') || ' · ' || coalesce(new.name, '') || ' · ' || coalesce(new.company, '') || ' · ' || coalesce(new.callback, '') || ' · ' || coalesce(new.best_time, ''), ' ·'));
END;
CREATE TRIGGER search_message_removed AFTER DELETE ON messages BEGIN
  DELETE FROM search_docs WHERE source = 'message' AND ref = old.id;
END;

-- A withheld caller has no person, and the digits Twilio sends for them aren't a number.
CREATE TRIGGER search_call_added AFTER INSERT ON calls BEGIN
  INSERT INTO search_docs (business_id, source, ref, call_id, body, digits)
    SELECT new.business_id, 'number', new.id, new.id, new.from_number, replace(new.from_number, '+', '') WHERE new.person_id IS NOT NULL;
  INSERT INTO search_docs (business_id, source, ref, call_id, body) SELECT new.business_id, 'note', new.id, new.id, new.note WHERE new.note IS NOT NULL;
END;
CREATE TRIGGER search_call_noted AFTER UPDATE OF note ON calls BEGIN
  DELETE FROM search_docs WHERE source = 'note' AND ref = new.id;
  INSERT INTO search_docs (business_id, source, ref, call_id, body) SELECT new.business_id, 'note', new.id, new.id, new.note WHERE new.note IS NOT NULL;
END;
CREATE TRIGGER search_call_removed AFTER DELETE ON calls BEGIN
  DELETE FROM search_docs WHERE call_id = old.id;
END;

CREATE TRIGGER search_person_added AFTER INSERT ON people WHEN coalesce(new.name, new.note) IS NOT NULL BEGIN
  INSERT INTO search_docs (business_id, source, ref, person_id, body) VALUES (new.business_id, 'person', new.id, new.id, trim(coalesce(new.name, '') || ' · ' || coalesce(new.note, ''), ' ·'));
END;
CREATE TRIGGER search_person_changed AFTER UPDATE OF name, note ON people BEGIN
  DELETE FROM search_docs WHERE source = 'person' AND ref = new.id;
  INSERT INTO search_docs (business_id, source, ref, person_id, body)
    SELECT new.business_id, 'person', new.id, new.id, trim(coalesce(new.name, '') || ' · ' || coalesce(new.note, ''), ' ·') WHERE coalesce(new.name, new.note) IS NOT NULL;
END;
CREATE TRIGGER search_person_removed AFTER DELETE ON people BEGIN
  DELETE FROM search_docs WHERE source = 'person' AND ref = old.id;
END;

-- What was saved before search existed.
INSERT INTO search_docs (business_id, source, ref, call_id, who, body)
  SELECT business_id, 'line', call_id || ':' || n, call_id, who, text FROM transcript_lines;
INSERT INTO search_docs (business_id, source, ref, call_id, body, digits)
  SELECT business_id, 'message', id, call_id,
    trim(coalesce(reason, '') || ' · ' || coalesce(name, '') || ' · ' || coalesce(company, '') || ' · ' || coalesce(callback, '') || ' · ' || coalesce(best_time, ''), ' ·'),
    nullif(replace(replace(replace(replace(replace(replace(callback, '-', ''), ' ', ''), '(', ''), ')', ''), '.', ''), '+', ''), '')
  FROM messages WHERE coalesce(reason, name, company, callback, best_time) IS NOT NULL;
INSERT INTO search_docs (business_id, source, ref, call_id, body, digits)
  SELECT business_id, 'number', id, id, from_number, replace(from_number, '+', '') FROM calls WHERE person_id IS NOT NULL;
INSERT INTO search_docs (business_id, source, ref, call_id, body) SELECT business_id, 'note', id, id, note FROM calls WHERE note IS NOT NULL;
INSERT INTO search_docs (business_id, source, ref, person_id, body)
  SELECT business_id, 'person', id, id, trim(coalesce(name, '') || ' · ' || coalesce(note, ''), ' ·') FROM people WHERE coalesce(name, note) IS NOT NULL;
