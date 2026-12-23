// Call back from the business number. Twilio rings Matthew's cell, and only when Matthew presses 1 does it
// ring the other person. So a voicemail on the cell, or a tap by mistake, never calls anyone.
import { BUSINESS, personNumber } from "./store.js";
import { line } from "./line.js";
import { CALLBACK_MINUTES } from "./prices.js";

// US and Canada only: the estimate uses US prices, and a callback to a dear number is a known way to steal.
// These +1 area codes are other countries, or cost extra: Alaska is nearly seven times the US price, and
// Puerto Rico and Canada's far north are left out too.
const DEAR = /^\+1(242|246|264|268|284|345|441|473|649|658|664|721|758|767|784|787|809|829|849|867|868|869|876|900|907|939)/;
export const canCall = (env, number, business) =>
  /^\+1[2-9]\d{9}$/.test(number) && !DEAR.test(number) && personNumber(number, business) === number && number !== env.OWNER_CELL;

const ready = (env) => !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_API_KEY_SID && env.TWILIO_API_KEY_SECRET && env.OWNER_CELL);

// Who a conversation's newest call was from, and which business number they rang.
export async function who(env, key) {
  const person = key.startsWith("p");
  return env.DB.prepare(`SELECT c.from_number AS number, c.to_number AS business,
      coalesce((SELECT name FROM people WHERE id = c.person_id),
        (SELECT m.name FROM messages m JOIN calls k ON k.id = m.call_id WHERE k.business_id = ?1 AND (k.person_id = c.person_id OR k.id = c.id) AND m.name IS NOT NULL ORDER BY m.created_at DESC LIMIT 1)) AS name
    FROM (SELECT id, business_id, person_id, from_number, to_number, started_at FROM calls
      UNION ALL SELECT id, business_id, person_id, from_number, to_number, at FROM texts) c
    WHERE c.business_id = ?1 AND ${person ? "c.person_id" : "c.id"} = ?2 ORDER BY c.started_at DESC, c.id DESC LIMIT 1`)
    .bind(BUSINESS, person ? +key.slice(1) : key).first();
}

// What the page may show: nothing, a button, or "calling" while one is under way.
export async function callBackState(env, key) {
  if (!ready(env)) return null;
  const to = await who(env, key);
  if (!to || !canCall(env, to.number, to.business)) return null;
  return { calling: (await line(env, "calling")) === to.number };
}

const REFUSED = {
  blocked: "Unblock this number first.",
  busy: "A call back is already under way.",
  month: "This month's limit has no room for a call back. Raise it on the Business line screen.",
};

// Matthew pressed "Call back". The number comes from the database, never from the page.
export async function startCallBack(env, key, origin) {
  if (!ready(env)) return [503, { error: "Calling back isn't set up yet." }];
  const to = await who(env, key);
  if (!to) return [404, { error: "Not found." }];
  if (!canCall(env, to.number, to.business)) return [409, { error: "This number can't be called back from here." }];
  const { id, why } = await line(env, "startCallback", to.number, to.business, to.name);
  if (why) return [409, { error: REFUSED[why] }];

  const base = env.PUBLIC_URL || origin;
  let status = 0;
  try {
    const r = await fetch(`${env.TWILIO_URL || "https://api.twilio.com"}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls.json`, {
      method: "POST",
      headers: { authorization: `Basic ${btoa(`${env.TWILIO_API_KEY_SID}:${env.TWILIO_API_KEY_SECRET}`)}` },
      // Timeout: Twilio adds about 5 seconds, so the cell rings about 20.
      body: new URLSearchParams({ To: env.OWNER_CELL, From: to.business, Url: `${base}/callback?id=${id}`, StatusCallback: `${base}/callback/status?id=${id}`, Timeout: "15", TimeLimit: String(CALLBACK_MINUTES * 60) }),
      signal: AbortSignal.timeout(8000),
    });
    status = r.status;
  } catch (e) { console.error("call back", e.message); }
  if (status >= 200 && status < 300) return [200, { calling: true }];
  console.error("call back refused", status);
  // A clear no from Twilio means no call. Anything else might still ring, so it stays locked for a moment.
  if (status >= 400 && status < 500) {
    await line(env, "endCallback", id, 0);
    return [502, { error: "Twilio wouldn't place the call. Check its console." }];
  }
  return [502, { error: "Couldn't tell if the call went through. If your cell doesn't ring, try again in 2 minutes." }];
}

// Puts a finished call back in that person's history, as a call Matthew made. The call's own object keeps it
// and copies it to the database, like any other call. Twilio's reports can come in any order, or not at all, so
// each adds what it knows: "status" is how their side ended, and is left out when only his side is known.
// It is saved once it's over, never during, so nothing mistakes it for a call that can be handed off.
async function remember(env, id, sid, status, seconds) {
  if (!/^CA[0-9a-f]{32}$/.test(sid || "")) return;
  const c = await line(env, "calledBack", id);
  if (!c) return;
  await env.CALL.get(env.CALL.idFromName(sid)).save({ id: sid, from: c.number, to: c.business, startedAt: c.at, endedAt: Date.now(), outgoing: true,
    ...(status && (status === "completed" ? { outcome: "owner", ownerSeconds: +seconds || 0 } : { outcome: "missed", ownerSeconds: 0 })) });
}

// Twilio's requests during a call back. index.js has already checked the signature.
export async function callBackTwiml(env, url, params, { twiml, xml, later }) {
  const id = url.searchParams.get("id") || "", path = url.pathname;
  if (path === "/callback/status") {
    await line(env, "endCallback", id, +params.get("CallDuration") || 0);
    later(remember(env, id, params.get("CallSid")));
    return twiml("");
  }
  // Their side ended. When Matthew hangs up first, this may be the only word on whether they answered.
  if (path === "/callback/them") {
    later(remember(env, id, params.get("ParentCallSid"), params.get("CallStatus"), params.get("CallDuration")));
    return twiml("");
  }
  if (path === "/callback/ended") {
    await line(env, "dialedCallback", id, +params.get("DialCallDuration") || 0).catch((e) => console.error("call back", e.message));
    later(remember(env, id, params.get("CallSid"), params.get("DialCallStatus"), params.get("DialCallDuration")));
    return twiml(params.get("DialCallStatus") === "completed" ? "<Hangup/>" : "<Say>They didn't answer. Goodbye.</Say><Hangup/>");
  }
  const sorry = twiml("<Say>Sorry, that call back can't go through. Goodbye.</Say><Hangup/>");
  if (path === "/callback") {
    const c = await line(env, "answerCallback", id);
    if (!c) return sorry;
    const them = c.name || `the number ending ${c.number.slice(-4).split("").join(" ")}`;
    return twiml(`<Gather numDigits="1" timeout="10" action="/callback/go?id=${xml(id)}"><Say>Call back to ${xml(them)}. Press 1 to connect.</Say></Gather><Hangup/>`);
  }
  if (path === "/callback/go") {
    if (params.get("Digits") !== "1") return twiml("<Say>Not connected.</Say><Hangup/>");
    const c = await line(env, "connectCallback", id);
    if (!c) return sorry;
    return twiml(`<Dial callerId="${xml(c.business)}" timeout="25" timeLimit="${CALLBACK_MINUTES * 60}" action="/callback/ended?id=${xml(id)}"><Number statusCallback="/callback/them?id=${xml(id)}" statusCallbackEvent="completed">${xml(c.number)}</Number></Dial>`);
  }
  return new Response("not found", { status: 404 });
}
