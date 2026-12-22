// The inbox: one conversation per phone number. Callers with a withheld number stay separate, one per call.
import { BUSINESS } from "./store.js";
import { nextThree } from "./reminders.js";

const SHOWN = 100;
// A call that nobody has taken or finished yet may still be ringing, so it isn't called missed for a minute.
const FRESH = "(outcome = 'missed' AND ended_at IS NULL AND started_at > ?2)";
const freshSince = () => Date.now() - 60e3;

// Each conversation's newest call, and what is still open in it. ?1 is the business, ?2 is freshSince().
const THREADS = `WITH c AS (
    SELECT id, person_id, from_number, started_at, ended_at, outcome, assistant_seconds, owner_seconds, blocked, collect,
      coalesce('p' || person_id, id) AS key,
      row_number() OVER (PARTITION BY coalesce('p' || person_id, id) ORDER BY started_at DESC, id DESC) AS rn
    FROM calls WHERE business_id = ?1),
  waiting AS (
    SELECT c.key, count(*) AS open, max(m.urgent) AS urgent FROM messages m JOIN c ON c.id = m.call_id
    WHERE m.business_id = ?1 AND m.done_at IS NULL GROUP BY c.key),
  t AS (
    SELECT c.*, coalesce(open, 0) AS open, coalesce(urgent, 0) AS urgent, ${FRESH} AS fresh,
      outcome IN ('missed', 'voicemail') AND NOT blocked AND NOT ${FRESH} AS missed
    FROM c LEFT JOIN waiting USING (key) WHERE rn = 1)`;
const FILTERS = { all: "true", needs: "open > 0", missed: "missed" };
// Conversations with any call tagged topic ?3. Zero means every topic.
const ABOUT = `(?3 = 0 OR key IN (SELECT coalesce('p' || k.person_id, k.id) FROM call_topics ct JOIN calls k ON k.id = ct.call_id
  WHERE ct.business_id = ?1 AND ct.topic_id = ?3))`;

// Something a message said, looked up across every call in one conversation.
const said = (column, where) => `(SELECT m.${column} FROM messages m JOIN calls k ON k.id = m.call_id
  WHERE k.business_id = ?1 AND (k.person_id = t.person_id OR k.id = t.id) AND ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT 1)`;

export async function inbox(env, filter, topic) {
  const about = /^\d{1,15}$/.test(topic) ? +topic : 0;
  const bind = (sql) => env.DB.prepare(sql).bind(BUSINESS, freshSince(), about);
  const [list, counts, topics] = await env.DB.batch([
    bind(`${THREADS}
      SELECT key, from_number, started_at, outcome, assistant_seconds, owner_seconds, blocked, collect, open, urgent, fresh,
        coalesce((SELECT name FROM people WHERE id = t.person_id), ${said("name", "m.name IS NOT NULL")}) AS name,
        coalesce(${said("reason", "k.id = t.id AND m.reason IS NOT NULL")}, ${said("reason", "m.done_at IS NULL AND m.reason IS NOT NULL")}) AS reason,
        ${said("seconds", "k.id = t.id AND m.kind = 'voicemail'")} AS voicemail_seconds,
        ${said("id", "k.id = t.id AND m.kind = 'message'")} IS NOT NULL AS took_message
      FROM t WHERE ${FILTERS[filter] || FILTERS.all} AND ${ABOUT} ORDER BY started_at DESC, key LIMIT ${SHOWN}`),
    bind(`${THREADS} SELECT coalesce(sum(open > 0), 0) AS needs, coalesce(sum(missed), 0) AS missed FROM t WHERE ${ABOUT}`),
    // The topics worth picking: those in use, and retired ones that are still on a call.
    env.DB.prepare(`SELECT id, name, retired_at IS NOT NULL AS retired FROM topics t WHERE business_id = ?1 AND (retired_at IS NULL
      OR EXISTS (SELECT 1 FROM call_topics ct WHERE ct.business_id = ?1 AND ct.topic_id = t.id)) ORDER BY retired, id`).bind(BUSINESS),
  ]);
  return {
    topics: topics.results.map((t) => ({ ...t, retired: !!t.retired })),
    counts: counts.results[0],
    conversations: list.results.map((r) => ({
      id: r.key, number: r.from_number, name: r.name, at: r.started_at, outcome: r.outcome, fresh: !!r.fresh, blocked: !!r.blocked, collect: r.collect, open: r.open, urgent: !!r.urgent,
      assistantSeconds: r.assistant_seconds, ownerSeconds: r.owner_seconds, tookMessage: !!r.took_message, voicemailSeconds: r.voicemail_seconds, reason: r.reason,
    })),
  };
}

export const CONVERSATION = /^\/api\/conversations\/(p\d{1,15}|CA[0-9a-f]{32})$/;
export const CALL_BACK = /^\/api\/conversations\/(p\d{1,15}|CA[0-9a-f]{32})\/call$/;

// One call as the page shows it, for every call in "ids" (an SQL query using ?1, ?2 and maybe more).
const CALLS = (ids) => `SELECT id, person_id, from_number, started_at, outcome, assistant_seconds, owner_seconds, blocked, rule, verified, collect,
  (outcome = 'missed' AND ended_at IS NULL AND started_at > ?3) AS fresh,
  EXISTS (SELECT 1 FROM transcript_lines l WHERE l.call_id = calls.id) AS transcript,
  (SELECT due_at FROM reminders r WHERE r.call_id = calls.id AND r.done_at IS NULL) AS remind_at,
  (SELECT json_group_array(json_object('id', t.id, 'name', t.name, 'by', ct.set_by)) FROM call_topics ct JOIN topics t ON t.id = ct.topic_id
    WHERE ct.business_id = ?1 AND ct.call_id = calls.id) AS topics
  FROM calls WHERE business_id = ?1 AND id IN (${ids}) ORDER BY started_at, id`;
const MESSAGES = (ids) => `SELECT id, call_id, kind, name, callback, company, reason, best_time, urgent, seconds, done_at, answers FROM messages
  WHERE business_id = ?1 AND call_id IN (${ids}) ORDER BY created_at, id`;
const shown = (c, messages) => ({
  id: c.id, at: c.started_at, outcome: c.outcome, fresh: !!c.fresh, blocked: !!c.blocked, collect: c.collect, assistantSeconds: c.assistant_seconds, ownerSeconds: c.owner_seconds,
  transcript: !!c.transcript, remindAt: c.remind_at, rule: c.rule, verified: !!c.verified, topics: JSON.parse(c.topics),
  messages: messages.filter((m) => m.call_id === c.id).map((m) => ({
    id: m.id, kind: m.kind, name: m.name, callback: m.callback, company: m.company, reason: m.reason, bestTime: m.best_time,
    urgent: !!m.urgent, seconds: m.seconds, done: m.done_at != null, answers: JSON.parse(m.answers || "[]"),
  })),
});

// The newest 50 calls in one conversation, plus any with an open request, oldest first. Returns nothing if there is no such conversation.
export async function conversation(env, key) {
  const person = key.startsWith("p") ? +key.slice(1) : null;
  const which = person === null ? "id = ?2 AND person_id IS NULL" : "person_id = ?2";
  // An open request is always included, however old, so "Needs you" never points at nothing.
  const newest = `SELECT id FROM (SELECT id FROM calls WHERE business_id = ?1 AND ${which} ORDER BY started_at DESC, id DESC LIMIT 50)
    UNION SELECT k.id FROM calls k JOIN messages o ON o.call_id = k.id AND o.done_at IS NULL WHERE k.business_id = ?1 AND k.id IN (SELECT id FROM calls WHERE business_id = ?1 AND ${which})`;
  const bind = (sql, ...more) => env.DB.prepare(sql).bind(BUSINESS, person ?? key, ...more);
  const [calls, messages, known] = await env.DB.batch([
    bind(CALLS(newest), freshSince()),
    bind(MESSAGES(newest)),
    env.DB.prepare("SELECT name FROM people WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, person),
  ]);
  if (!calls.results.length) return null;
  const last = (column) => messages.results.findLast((m) => m[column])?.[column] ?? null;
  return {
    number: calls.results.at(-1).from_number, name: known.results[0]?.name || last("name"), company: last("company"),
    nextThree: nextThree(), calls: calls.results.map((c) => shown(c, messages.results)),
  };
}

// One call with what was said. Returns nothing if there is no such call.
export async function transcript(env, sid) {
  const bind = (sql, ...more) => env.DB.prepare(sql).bind(BUSINESS, sid, ...more);
  const [calls, messages, lines, known] = await env.DB.batch([
    bind(CALLS("?2"), freshSince()),
    bind(MESSAGES("?2")),
    bind("SELECT who, text FROM transcript_lines WHERE business_id = ?1 AND call_id = ?2 ORDER BY n"),
    bind("SELECT p.name FROM calls c JOIN people p ON p.id = c.person_id WHERE c.business_id = ?1 AND c.id = ?2"),
  ]);
  const c = calls.results[0];
  if (!c) return null;
  const name = known.results[0]?.name || messages.results.findLast((m) => m.name)?.name || null;
  return { conversation: c.person_id ? `p${c.person_id}` : c.id, number: c.from_number, name, nextThree: nextThree(), call: shown(c, messages.results), lines: lines.results };
}
