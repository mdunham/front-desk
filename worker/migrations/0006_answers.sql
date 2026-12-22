-- Answers to the assistant's questions, as JSON: [{"question": "...", "answer": "..."}].
ALTER TABLE messages ADD COLUMN answers TEXT;

-- Search finds them too.
DROP TRIGGER search_message_added;
CREATE TRIGGER search_message_added AFTER INSERT ON messages
WHEN coalesce(new.reason, new.name, new.company, new.callback, new.best_time, new.answers) IS NOT NULL BEGIN
  INSERT INTO search_docs (business_id, source, ref, call_id, body) VALUES (new.business_id, 'message', new.id, new.call_id,
    trim(coalesce(new.reason, '') || ' · ' || coalesce(new.name, '') || ' · ' || coalesce(new.company, '') || ' · ' || coalesce(new.callback, '') || ' · ' || coalesce(new.best_time, '')
      || coalesce((SELECT ' · ' || group_concat(value->>'answer', ' · ') FROM json_each(new.answers)), ''), ' ·'));
END;
