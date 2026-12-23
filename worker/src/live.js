// The calls the assistant is on right now, with what has been said so far. It only reads, and it keeps
// nothing of its own: the database says which calls to ask, and each call's object says what it has heard.
import { BUSINESS } from "./store.js";

const OLDEST = 15 * 60e3; // longer than ringing plus the longest call

export async function liveCalls(env, now = Date.now()) {
  const { results } = await env.DB.prepare(`SELECT id FROM calls WHERE business_id = ?1 AND started_at > ?2 AND outcome = 'assistant' AND NOT chat AND ended_at IS NULL
    ORDER BY started_at DESC, id LIMIT 5`).bind(BUSINESS, now - OLDEST).all();
  const calls = await Promise.all(results.map(async ({ id }) => {
    let t;
    try {
      const slow = new Promise((_, no) => (t = setTimeout(() => no(new Error("too slow")), 2000)));
      const heard = await Promise.race([env.CALL.get(env.CALL.idFromName(id)).live(), slow]);
      return heard && { id, ...heard };
    } catch (e) {
      console.error("live words", e.message);
      return { id, unsure: true }; // no telling, so the screen keeps what it had
    } finally { clearTimeout(t); }
  }));
  return calls.filter(Boolean);
}

// The calls Matthew is on, which he can hand to the assistant. A website call can't be handed over, and the
// screen he answered it on shows it.
export async function ownerCalls(env, now = Date.now()) {
  const { results } = await env.DB.prepare(`SELECT id, from_number AS "from", (SELECT name FROM people WHERE id = calls.person_id) AS name, started_at
    FROM calls WHERE business_id = ?1 AND started_at > ?2 AND outcome = 'owner' AND NOT outgoing AND from_number NOT LIKE 'web:%' AND ended_at IS NULL ORDER BY started_at DESC, id LIMIT 5`)
    .bind(BUSINESS, now - 4 * 3600e3).all(); // Twilio ends any call at four hours
  return results.map(({ started_at, ...c }) => ({ ...c, seconds: Math.round((now - started_at) / 1000) }));
}
