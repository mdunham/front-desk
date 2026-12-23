// Matthew's note on a call, and what "After your call" shows when he hangs up. The calls he takes himself
// aren't transcribed, so his note is the only record of what was said.
import { BUSINESS } from "./store.js";
import { digitsSaid } from "./search.js";

const LONGEST = 2000;
const ASK_FOR = 30 * 60e3; // how long after hanging up the screens still ask

// "was" is the note his screen started from, so an old screen can't replace a newer one unseen. Sending the
// same note again, after a dropped answer, is fine.
export async function noteApi(request, env, sid) {
  if (+(request.headers.get("content-length") || 0) > LONGEST * 14) return [413, { error: "Too long." }]; // the note, "was", and room for accents
  const body = await request.json().catch(() => null);
  if (typeof body?.note !== "string" || !(body.was === null || typeof body.was === "string")) return [400, { error: "That note can't be read." }];
  const note = body.note.trim() || null;
  if (note?.length > LONGEST) return [400, { error: `A note can be up to ${LONGEST} letters.` }];
  const [saved, , now] = await env.DB.batch([
    env.DB.prepare("UPDATE calls SET note = ?3 WHERE business_id = ?1 AND id = ?2 AND (note IS ?4 OR note IS ?3)").bind(BUSINESS, sid, note, body.was),
    // A trigger has just put the note in search. This adds its phone numbers as digits.
    env.DB.prepare("UPDATE search_docs SET digits = ?3 WHERE business_id = ?1 AND source = 'note' AND ref = ?2 AND body = ?4").bind(BUSINESS, sid, note && digitsSaid(note), note),
    env.DB.prepare("SELECT note FROM calls WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, sid),
  ]);
  if (!now.results.length) return [404, { error: "That call isn't here any more." }];
  if (!saved.meta.changes) return [409, { error: "This note was changed somewhere else. Save again to replace it.", note: now.results[0].note }];
  return [200, { note }];
}

// Calls Matthew took, or made with Call back and got an answer, that ended a moment ago and have no note yet, newest first, each with what that caller
// still has open. A call he handed to the assistant isn't his any more, so it isn't here.
export async function endedCalls(env, now = Date.now()) {
  const { results } = await env.DB.prepare(`SELECT id, person_id, from_number, owner_seconds, outgoing, (SELECT name FROM people WHERE id = calls.person_id) AS name FROM calls
    WHERE business_id = ?1 AND started_at > ?2 AND outcome = 'owner' AND ended_at > ?3 AND note IS NULL ORDER BY ended_at DESC, id LIMIT 3`)
    .bind(BUSINESS, now - 4 * 3600e3 - ASK_FOR, now - ASK_FOR).all(); // Twilio ends any call at four hours
  if (!results.length) return [];
  const open = await env.DB.batch(results.map((c) => env.DB.prepare(`SELECT m.id, m.call_id, m.kind, m.name, m.reason, m.created_at AS at,
      (SELECT due_at FROM reminders r WHERE r.call_id = m.call_id AND r.done_at IS NULL) AS remind_at
      FROM messages m JOIN calls k ON k.id = m.call_id WHERE k.business_id = ?1 AND (k.id = ?2 OR k.person_id = ?3) AND m.done_at IS NULL
    UNION ALL SELECT id, id, 'text', NULL, body, at, NULL FROM texts WHERE business_id = ?1 AND person_id = ?3 AND done_at IS NULL
    ORDER BY at DESC LIMIT 5`).bind(BUSINESS, c.id, c.person_id)));
  return results.map((c, i) => ({
    id: c.id, conversation: c.person_id ? `p${c.person_id}` : c.id, from: c.from_number, seconds: c.owner_seconds, outgoing: !!c.outgoing,
    name: c.name || open[i].results.find((m) => m.name)?.name || null,
    requests: open[i].results.map((m) => ({ id: m.id, call: m.call_id, kind: m.kind, reason: m.reason, remindAt: m.remind_at })),
  }));
}
