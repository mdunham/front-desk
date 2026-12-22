// Incoming texts (plan 6.1). Nothing here ever sends one. Twilio itself answers STOP, START and HELP, so
// this only remembers who opted out, for when Matthew can text back.
import { BUSINESS } from "./store.js";
import { digitsSaid } from "./search.js";

export const TEXT_ID = /^(SM|MM)[0-9a-f]{32}$/;

// The words Twilio treats as opting out or back in, when they are the whole message.
const STOP = ["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout"];
const START = ["start", "unstop", "yes"];
// These three can't mean anything else, so there is nothing for Matthew to do. "Cancel" or "yes" may well
// be about an appointment, so those still ask for him.
const ONLY_A_KEYWORD = ["stop", "stopall", "unsubscribe"];

// What Twilio posted, as the row to save.
export function incoming(p, now = Date.now()) {
  const id = p.get("MessageSid") || "", from = (p.get("From") || "").trim();
  if (!TEXT_ID.test(id) || !from) return null;
  const body = (p.get("Body") || "").trim().slice(0, 1600), word = body.toLowerCase();
  // OptOutType is sent only if a Messaging Service handles the keywords. Its word wins.
  const type = p.get("OptOutType");
  const keyword = type === "STOP" || STOP.includes(word) ? "stop" : type === "START" || START.includes(word) ? "start" : null;
  return { id, from, to: p.get("To") || "", body, media: Math.min(+p.get("NumMedia") || 0, 10), keyword, at: now, quiet: ONLY_A_KEYWORD.includes(word) };
}

// Safe to repeat: Twilio sending the same text again changes nothing.
export async function saveText(env, t) {
  if (!env.DB) throw new Error("not connected");
  const db = env.DB, digits = digitsSaid(t.body);
  await db.batch([
    db.prepare("INSERT INTO people (business_id, number, created_at) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING").bind(BUSINESS, t.from, t.at),
    db.prepare(`INSERT INTO texts (id, business_id, person_id, from_number, to_number, body, media, keyword, blocked, at, done_at)
      VALUES (?1, ?2, (SELECT id FROM people WHERE business_id = ?2 AND number = ?3), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT DO NOTHING`)
      .bind(t.id, BUSINESS, t.from, t.to, t.body, t.media, t.keyword, t.blocked ? 1 : 0, t.at, t.blocked || t.quiet ? t.at : null),
    ...(digits ? [db.prepare("UPDATE search_docs SET digits = ?2 WHERE source = 'text' AND ref = ?1").bind(t.id, digits)] : []),
  ]);
}

export async function setTextDone(env, id, done) {
  const r = await env.DB.prepare("UPDATE texts SET done_at = CASE WHEN ?3 THEN coalesce(done_at, ?4) END WHERE business_id = ?1 AND id = ?2")
    .bind(BUSINESS, id, done ? 1 : 0, Date.now()).run();
  return r.meta.changes > 0;
}
