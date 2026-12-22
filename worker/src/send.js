// Texts Matthew sends (plan 6.2). Only his tap on Send gets here, and nothing is ever sent again by itself.
import { BUSINESS } from "./store.js";
import { digitsSaid } from "./search.js";
import { who, canCall } from "./callback.js";
import { line } from "./line.js";
import { SEGMENT } from "./prices.js";

export const LONGEST = 480;
const UNSURE_AFTER = 60e3; // still no word from Twilio by now means the request was cut off

// Off until texting registration is approved (plan 6.3).
const ready = (env) => env.TEXTING === "on" && !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_API_KEY_SID && env.TWILIO_API_KEY_SECRET);

// How many texts Twilio bills this as. Anything beyond plain characters is counted the dearer way. A
// character that takes two places is never split between two texts, so parts are filled one at a time.
export function segments(body) {
  const plain = /^[\x20-\x5f\x61-\x7e\r\n]*$/.test(body);
  const sizes = [...body].map((c) => (plain ? (/[[\\\]^{|}~]/.test(c) ? 2 : 1) : c.length));
  if (sizes.reduce((a, n) => a + n, 0) <= (plain ? 160 : 70)) return 1;
  let parts = 1, used = 0;
  for (const n of sizes) {
    if (used + n > (plain ? 153 : 67)) { parts++; used = 0; }
    used += n;
  }
  return parts;
}

const lastWord = (env, person) => env.DB.prepare("SELECT keyword FROM texts WHERE business_id = ?1 AND person_id = ?2 AND keyword IS NOT NULL ORDER BY at DESC, rowid DESC LIMIT 1").bind(BUSINESS, person).first();

// Who a conversation's texts would go to, or why none can.
async function recipient(env, key) {
  if (!ready(env)) return { no: [503, "Texting isn't turned on yet."] };
  const to = key.startsWith("p") && (await who(env, key));
  if (!to || !canCall(env, to.number, to.business)) return { no: [409, "This number can't be texted from here."] };
  if ((await lastWord(env, +key.slice(1)))?.keyword === "stop") return { no: [409, "They opted out of texts."] };
  if (await line(env, "blocked", to.number)) return { no: [409, "Unblock this number first."] };
  return { to };
}
export const canText = async (env, key) => !(await recipient(env, key)).no;

// What Matthew has sent in one conversation, newest 50, oldest first.
export async function sentTexts(env, person) {
  const { results } = await env.DB.prepare("SELECT id, body, state, error, sid, at FROM sent_texts WHERE business_id = ?1 AND person_id = ?2 ORDER BY at DESC, id LIMIT 50").bind(BUSINESS, person).all();
  return results.reverse().map(({ sid, ...t }) => ({ ...t, state: t.state === "sending" && !sid && t.at < Date.now() - UNSURE_AFTER ? "unknown" : t.state }));
}

// A later word never takes an earlier one back: Twilio's reports can arrive out of order.
const RANK = "CASE ?3 WHEN 'sending' THEN 1 WHEN 'sent' THEN 2 ELSE 3 END > CASE state WHEN 'unknown' THEN 0 WHEN 'sending' THEN 1 WHEN 'sent' THEN 2 ELSE 3 END";
const settle = (env, id, state, sid, error) => env.DB.prepare(`UPDATE sent_texts SET sid = coalesce(sid, ?4),
    state = CASE WHEN ${RANK} THEN ?3 ELSE state END, error = CASE WHEN ${RANK} THEN ?5 ELSE error END
  WHERE business_id = ?1 AND id = ?2 AND (sid IS NULL OR ?4 IS NULL OR sid = ?4)`).bind(BUSINESS, id, state, sid, error).run();

const STATES = { accepted: "sending", scheduled: "sending", queued: "sending", sending: "sending", sent: "sent", delivered: "delivered", read: "delivered", undelivered: "failed", failed: "failed", canceled: "failed" };

// Twilio's report on a text. index.js has already checked the signature.
export async function textStatus(env, id, params) {
  const state = STATES[params.get("MessageStatus")];
  if (state) await settle(env, id, state, params.get("MessageSid") || null, +params.get("ErrorCode") || null);
}

const REFUSED = {
  day: "That's all the texts for today.",
  month: "This month's limit has no room for this text. Raise it on the Business line screen.",
};
const answer = async (env, id) => {
  const t = await env.DB.prepare("SELECT state, error FROM sent_texts WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, id).first();
  return t ? [200, t] : [409, { error: "That text didn't go. Try again." }];
};

// The number comes from the database, never from the page. Asking again with the same id sends nothing.
export async function sendText(env, key, { id, body } = {}, origin) {
  body = typeof body === "string" ? body.trim() : "";
  if (!/^[0-9a-f-]{36}$/.test(id) || !body || body.length > LONGEST) return [400, { error: `Write up to ${LONGEST} characters.` }];
  if (await env.DB.prepare("SELECT 1 FROM sent_texts WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, id).first()) return answer(env, id);
  const { to, no } = await recipient(env, key);
  if (no) return [no[0], { error: no[1] }];

  const made = await env.DB.prepare(`INSERT INTO sent_texts (id, business_id, person_id, from_number, to_number, body, at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT DO NOTHING`).bind(id, BUSINESS, +key.slice(1), to.business, to.number, body, Date.now()).run();
  if (!made.meta.changes) return answer(env, id); // the same tap arrived twice at once
  const digits = digitsSaid(body);
  if (digits) await env.DB.prepare("UPDATE search_docs SET digits = ?2 WHERE source = 'text' AND ref = ?1").bind(id, digits).run().catch((e) => console.error("text", e.message));

  const { why } = await line(env, "text", id, segments(body) * SEGMENT).catch((e) => (console.error("settings", e.message), { why: "trouble" }));
  if (why) {
    await env.DB.prepare("DELETE FROM sent_texts WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, id).run();
    return [409, { error: REFUSED[why] || "Couldn't check the limits, so nothing was sent." }];
  }

  let status = 0, said = {};
  try {
    const r = await fetch(`${env.TWILIO_URL || "https://api.twilio.com"}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
      method: "POST",
      headers: { authorization: `Basic ${btoa(`${env.TWILIO_API_KEY_SID}:${env.TWILIO_API_KEY_SECRET}`)}` },
      body: new URLSearchParams({ To: to.number, From: to.business, Body: body, StatusCallback: `${env.PUBLIC_URL || origin}/sms/status?id=${id}` }),
      signal: AbortSignal.timeout(8000),
    });
    status = r.status;
    said = await r.json().catch(() => ({}));
  } catch (e) { console.error("text", e.message); }
  // Only a clear no from Twilio means it didn't go. Anything else might have, so it stays counted.
  if (status >= 200 && status < 300) await settle(env, id, STATES[said.status] || "sending", said.sid || null, null);
  else if (status >= 400 && status < 500) {
    console.error("text refused", status, said.code);
    await settle(env, id, "failed", null, +said.code || null);
    await line(env, "unsent", id);
  } else await env.DB.prepare("UPDATE sent_texts SET state = 'unknown' WHERE business_id = ?1 AND id = ?2 AND state = 'sending' AND sid IS NULL").bind(BUSINESS, id).run();
  return answer(env, id);
}
