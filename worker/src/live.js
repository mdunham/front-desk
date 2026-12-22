// The calls the assistant is on right now, with what has been said so far. It only reads, and it keeps
// nothing of its own: the database says which calls to ask, and each call's object says what it has heard.
import { BUSINESS } from "./store.js";

const OLDEST = 15 * 60e3; // longer than ringing plus the longest call

export async function liveCalls(env, now = Date.now()) {
  const { results } = await env.DB.prepare(`SELECT id FROM calls WHERE business_id = ?1 AND started_at > ?2 AND outcome = 'assistant' AND ended_at IS NULL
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
