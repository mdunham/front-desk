// "Remind me at 3": one email to Matthew at 3 PM his time. Nothing is sent unless he pressed the button.
import { BUSINESS } from "./store.js";

const ZONE = "America/Chicago";
const inZone = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
export const inCentral = (t) => Object.fromEntries(inZone.formatToParts(t).map((p) => [p.type, +p.value]));

// The next 3 PM in Matthew's zone: today if that's still ahead, otherwise tomorrow. Daylight saving
// moves 3 PM between 20:00 and 21:00 UTC.
export function nextThree(now = Date.now()) {
  const { year, month, day } = inCentral(now);
  for (const d of [day, day + 1])
    for (const utc of [20, 21]) {
      const t = Date.UTC(year, month - 1, d, utc);
      if (inCentral(t).hour === 15 && t > now) return t;
    }
}

// Only for a call that still has an open request, and only one waiting at a time.
export async function setReminder(env, call, at) {
  const [, waiting] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO reminders (business_id, call_id, due_at, created_at) SELECT ?1, ?2, ?3, ?4
      WHERE EXISTS (SELECT 1 FROM messages WHERE business_id = ?1 AND call_id = ?2 AND done_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM reminders WHERE business_id = ?1 AND call_id = ?2 AND done_at IS NULL)`).bind(BUSINESS, call, at, Date.now()),
    env.DB.prepare("SELECT due_at FROM reminders WHERE business_id = ?1 AND call_id = ?2 AND done_at IS NULL").bind(BUSINESS, call),
  ]);
  return waiting.results[0]?.due_at ?? null;
}

export async function cancelReminder(env, call) {
  await env.DB.prepare("DELETE FROM reminders WHERE business_id = ?1 AND call_id = ?2 AND done_at IS NULL").bind(BUSINESS, call).run();
}

// Done, or back to open. Finishing the last open request of a call also drops its waiting reminder.
export async function setDone(env, id, done) {
  const [changed] = await env.DB.batch([
    env.DB.prepare("UPDATE messages SET done_at = CASE WHEN ?3 THEN coalesce(done_at, ?4) END WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, id, done ? 1 : 0, Date.now()),
    env.DB.prepare(`DELETE FROM reminders WHERE business_id = ?1 AND done_at IS NULL
      AND call_id = (SELECT call_id FROM messages WHERE business_id = ?1 AND id = ?2)
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.call_id = reminders.call_id AND m.done_at IS NULL)`).bind(BUSINESS, id),
  ]);
  return changed.meta.changes > 0;
}

// Run every minute. A reminder is claimed before it is sent, so two runs can't both send it.
export async function sendReminders(env, email, now = Date.now()) {
  if (!env.DB) return;
  const { results } = await env.DB.prepare("SELECT id, call_id, due_at FROM reminders WHERE business_id = ?1 AND done_at IS NULL AND due_at <= ?2 ORDER BY due_at LIMIT 10").bind(BUSINESS, now).all();
  for (const r of results) {
    const claim = await env.DB.prepare("UPDATE reminders SET done_at = ?2 WHERE id = ?1 AND done_at IS NULL").bind(r.id, now).run();
    if (!claim.meta.changes) continue;
    let sent = false;
    try {
      const { results: open } = await env.DB.prepare(`SELECT c.from_number, m.name, m.callback, m.reason, p.name AS known
        FROM messages m JOIN calls c ON c.id = m.call_id LEFT JOIN people p ON p.id = c.person_id
        WHERE m.business_id = ?1 AND m.call_id = ?2 AND m.done_at IS NULL ORDER BY m.created_at, m.id`).bind(BUSINESS, r.call_id).all();
      if (!open.length) continue;
      const last = (column) => open.findLast((m) => m[column])?.[column];
      const number = last("callback") || open[0].from_number, who = last("known") || last("name") || number;
      const body = [`You asked to be reminded.`, `Call back: ${number}`, ...open.map((m) => m.reason).filter(Boolean),
        env.PUBLIC_URL ? `${env.PUBLIC_URL}/#${r.call_id}` : "Open Front Desk to mark it done."];
      sent = await email(env, `Reminder: call ${who}`, body.join("\n\n"));
    } catch (e) {
      console.error("reminder", e.message);
    }
    // Not sent: try again next minute. After a day it's too late to be useful.
    if (!sent) await env.DB.prepare(now - r.due_at < 86400e3 ? "UPDATE reminders SET done_at = NULL WHERE id = ?1" : "DELETE FROM reminders WHERE id = ?1").bind(r.id).run();
  }
}
