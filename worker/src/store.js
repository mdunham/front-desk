// Writes calls to the database. Each call's Durable Object keeps the record first, so a database
// that is slow or down never touches the caller. Every write here is safe to repeat.
export const BUSINESS = "consult-matt";
import { digitsSaid } from "./search.js";

// Twilio turns withheld caller IDs into digits that spell a word (ANONYMOUS, BLOCKED and so on).
// Those callers are strangers to each other, so they must never share one person.
const WITHHELD = /^\+?1?(7378742833|2562533|8656696|266696687|86282452253|464)$/;
export const personNumber = (from, to) => (/^\+[1-9]\d{6,14}$/.test(from) && from !== to && !WITHHELD.test(from) ? from : null);

// Someone who called from the button on the website. They have no number (webcall.js).
export const isWeb = (from) => typeof from === "string" && from.startsWith("web:");

const text = (v) => (v == null || v === "" ? null : (typeof v === "string" ? v : JSON.stringify(v)).trim().slice(0, 4000));

export async function writeCall(env, rec) {
  if (!env.DB) throw new Error("not connected");
  const db = env.DB, person = personNumber(rec.from || "", rec.to || ""), start = rec.startedAt;
  const messages = (rec.messages || []).map((m, i) => ({
    id: `${rec.id}:${i}`, kind: "message", name: text(m.name), callback: text(m.callback), company: text(m.business),
    reason: text(m.reason), best_time: text(m.best_time), urgent: m.urgent ? 1 : 0, at: m.at,
    ...(m.answers?.length && { answers: m.answers }), ...(rec.blocked && { done_at: m.at }),
  }));
  if (rec.voicemail) messages.push({ id: `${rec.id}:voicemail`, kind: "voicemail", urgent: 0, ...rec.voicemail, ...(rec.blocked && { done_at: rec.voicemail.at }) }); // blocked: nothing for Matthew to do
  const lines = (rec.lines || []).map((l, n) => ({ n, who: l.who, text: l.text.trim(), at: l.at }));
  const usage = Object.entries({ assistant_seconds: rec.paidSeconds, owner_seconds: rec.ownerSeconds, voicemail_seconds: rec.voicemail?.seconds })
    .filter(([, amount]) => amount > 0).map(([kind, amount]) => ({ kind, amount }));
  // What a caller rule tags it with, and what the assistant picked.
  const topics = [...(rec.ruleTopic ? [{ id: rec.ruleTopic, by: "rule" }] : []), ...(rec.topics || []).map((id) => ({ id, by: "assistant" }))];
  // Numbers read out as words are kept as digits too, so search finds them.
  const numbers = [
    ...lines.map((l) => ({ source: "line", ref: `${rec.id}:${l.n}`, body: l.text, digits: digitsSaid(l.text) })),
    ...messages.map((m) => ({ source: "message", ref: m.id, digits: digitsSaid(m.callback || "") })),
  ].filter((x) => x.digits);

  await db.batch([
    ...(person ? [db.prepare("INSERT INTO people (business_id, number, created_at) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING").bind(BUSINESS, person, start)] : []),
    // A call starts as missed and stays that way until someone takes it. On a call back, "missed" means they
    // didn't answer (owner_seconds 0), or that Twilio never said (no owner_seconds).
    db.prepare(`INSERT INTO calls (id, business_id, person_id, from_number, to_number, started_at, ended_at, outcome, assistant_ended, assistant_seconds, owner_seconds, updated_at, blocked, version_id, rule, verified, collect, outgoing, chat)
      VALUES (?1, ?2, (SELECT id FROM people WHERE business_id = ?2 AND number = ?3), ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
      ON CONFLICT (id) DO UPDATE SET ended_at = excluded.ended_at, outcome = excluded.outcome, assistant_ended = excluded.assistant_ended,
        assistant_seconds = excluded.assistant_seconds, owner_seconds = excluded.owner_seconds, updated_at = excluded.updated_at, blocked = excluded.blocked,
        version_id = coalesce(excluded.version_id, calls.version_id), rule = coalesce(excluded.rule, calls.rule),
        verified = max(excluded.verified, calls.verified), collect = coalesce(excluded.collect, calls.collect)
      WHERE excluded.updated_at >= calls.updated_at`)
      .bind(rec.id, BUSINESS, person, rec.from || "unknown", rec.to || "", start, rec.endedAt ?? null, rec.outcome || "missed",
        rec.assistantEnded ?? null, rec.assistantSeconds ?? null, rec.ownerSeconds ?? null, rec.updatedAt, rec.blocked ? 1 : 0, rec.version ?? null, rec.rule ?? null, rec.verified ? 1 : 0, rec.collect ?? null, rec.outgoing ? 1 : 0, rec.chat ? 1 : 0),
    // Not once Matthew has changed this call's tags.
    ...(topics.length ? [db.prepare(`INSERT INTO call_topics (business_id, call_id, topic_id, set_by, at)
      SELECT ?1, ?2, t.id, j.value->>'by', ?4 FROM json_each(?3) AS j JOIN topics t ON t.id = j.value->>'id' AND t.business_id = ?1
      WHERE (SELECT topics_fixed FROM calls WHERE business_id = ?1 AND id = ?2) = 0 ON CONFLICT DO NOTHING`).bind(BUSINESS, rec.id, JSON.stringify(topics), start)] : []),
    // Lists go in as one statement each, because the free plan limits queries per request.
    ...(messages.length ? [db.prepare(`INSERT INTO messages (id, business_id, call_id, kind, name, callback, company, reason, best_time, urgent, recording_url, seconds, created_at, done_at, answers)
      SELECT value->>'id', ?1, ?2, value->>'kind', value->>'name', value->>'callback', value->>'company', value->>'reason', value->>'best_time',
        value->>'urgent', value->>'url', value->>'seconds', value->>'at', value->>'done_at', value->>'answers' FROM json_each(?3) WHERE true ON CONFLICT DO NOTHING`).bind(BUSINESS, rec.id, JSON.stringify(messages))] : []),
    ...(lines.length ? [db.prepare(`INSERT INTO transcript_lines (business_id, call_id, n, who, text, at)
      SELECT ?1, ?2, value->>'n', value->>'who', value->>'text', value->>'at' FROM json_each(?3) WHERE true
      ON CONFLICT DO UPDATE SET text = excluded.text WHERE length(excluded.text) > length(text)`).bind(BUSINESS, rec.id, JSON.stringify(lines))] : []),
    ...(numbers.length ? [db.prepare(`UPDATE search_docs SET digits = j.value->>'digits' FROM json_each(?1) AS j
      WHERE search_docs.source = j.value->>'source' AND search_docs.ref = j.value->>'ref' AND search_docs.body = coalesce(j.value->>'body', search_docs.body)`).bind(JSON.stringify(numbers))] : []),
    ...(usage.length ? [db.prepare(`INSERT INTO usage (business_id, call_id, kind, amount, at)
      SELECT ?1, ?2, value->>'kind', value->>'amount', ?4 FROM json_each(?3) WHERE true
      ON CONFLICT DO UPDATE SET amount = excluded.amount WHERE excluded.amount > amount`).bind(BUSINESS, rec.id, JSON.stringify(usage), start)] : []),
  ]);
}

// Transcripts older than the setting on the Business line screen. Messages and calls stay. Triggers clear search.
const before = (days) => Date.now() - days * 86400e3;
export async function forgetOldTranscripts(env, days) {
  if (!env.DB || !(days >= 1)) return;
  await env.DB.prepare("DELETE FROM transcript_lines WHERE business_id = ?1 AND at < ?2").bind(BUSINESS, before(days)).run();
}
// How many calls that would touch.
export async function oldTranscripts(env, days) {
  return (await env.DB.prepare("SELECT count(DISTINCT call_id) AS n FROM transcript_lines WHERE business_id = ?1 AND at < ?2").bind(BUSINESS, before(days)).first()).n;
}
