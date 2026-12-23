// Taking over a call from the assistant. Matthew taps "Take over", his cell rings, and the assistant keeps
// talking until he presses 1. So a tap by mistake, a missed ring or his carrier's voicemail changes nothing
// for the caller. After the 1, his call waits in a Twilio queue, the caller is moved off the assistant and
// into that queue, and Twilio joins them. Every wait here ends: the caller reaches Matthew or voicemail.
import { line } from "./line.js";
import { CALLBACK_MINUTES } from "./prices.js";

// Ten queues used in turn: a caller from a failed try may still be waiting on the last one. Queues stay in the
// Twilio account, so there isn't a new one for every try.
const queue = (n) => `takeover-${/^\d$/.test(n) ? n : 0}`;
const HELD = 20; // seconds his call waits for the caller to arrive
const REFUSED = {
  busy: "Your cell is already being rung for a call.",
  month: "This month's limit has no room for this. Raise it on the Business line screen.",
};
const OVER = "The assistant is off that call now.";

const callOf = (env, sid) => env.CALL.get(env.CALL.idFromName(sid));

// Asks Twilio for something. True if it did it (or the new call's id, with `made`), false if it clearly didn't,
// undefined if there's no telling.
export async function twilioApi(env, path, form, made) {
  try {
    const r = await fetch(`${env.TWILIO_URL || "https://api.twilio.com"}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/${path}`, {
      method: "POST",
      headers: { authorization: `Basic ${btoa(`${env.TWILIO_API_KEY_SID}:${env.TWILIO_API_KEY_SECRET}`)}` },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return (made && (await r.json().catch(() => null))?.sid) || true;
    console.error("move call", r.status);
    if (r.status < 500) return false;
  } catch (e) { console.error("move call", e.message); }
}

// Matthew pressed "Take over". Only reached with a signed-in session.
export async function takeOverApi(env, sid, origin) {
  if (!(env.TWILIO_ACCOUNT_SID && env.TWILIO_API_KEY_SID && env.TWILIO_API_KEY_SECRET && env.OWNER_CELL)) return [503, { error: "Taking over isn't set up yet." }];
  const call = callOf(env, sid), on = await call.startTaking();
  if (!on) return [409, { error: "The assistant can't hand over this call now." }];
  if (on.busy) return [409, { error: REFUSED.busy }];
  let started;
  try { started = await line(env, "startTakeover", sid); }
  catch (e) { await call.takeRinging(0); throw e; }
  const { id, n, until, why } = started;
  if (why) {
    await call.takeRinging(0);
    return [409, { error: REFUSED[why] }];
  }
  // The assistant let go while the money was being set aside, so nothing rings.
  if (!(await call.takeable())) {
    await line(env, "endTakeover", id, 0);
    await call.takeRinging(0);
    return [409, { error: OVER }];
  }
  await call.takeRinging(until);
  const base = env.PUBLIC_URL || origin, q = `c=${sid}&id=${id}&n=${n}`;
  const placed = await twilioApi(env, "Calls.json", { To: env.OWNER_CELL, From: on.to, Url: `${base}/takeover?${q}`, StatusCallback: `${base}/takeover/status?${q}`, Timeout: "15", TimeLimit: String(CALLBACK_MINUTES * 60) }, true);
  if (placed) {
    await call.takeRinging(until, placed === true ? null : placed);
    if (await call.takeable()) return [200, { ringing: true }];
    await stopTakeOver(env, call); // the assistant let go while Twilio was being asked
    return [409, { error: OVER }];
  }
  if (placed === false) {
    await line(env, "endTakeover", id, 0);
    await call.takeRinging(0);
    return [502, { error: "Twilio wouldn't ring your cell. The assistant still has the call." }];
  }
  return [502, { error: "Couldn't tell if your cell is ringing. The assistant still has the call." }];
}

// Stops his cell ringing for a take over, because the caller left or is about to ring it another way. True once
// nothing rings. It stays marked as ringing until Twilio says it stopped it, so this can be tried again.
// "completed" ends a call that is still ringing too, and /takeover/status then gives the money back.
export async function stopTakeOver(env, call) {
  const on = await call.ringingNow();
  if (!on) return true;
  if (!on.leg || !(await twilioApi(env, `Calls/${on.leg}.json`, { Status: "completed" }))) return false;
  await call.takeRinging(0);
  return true;
}

// Twilio's requests during a take-over. index.js has already checked the signature.
export async function takeOverTwiml(env, url, params, { twiml, xml, voicemail }) {
  const sid = url.searchParams.get("c") || "", id = url.searchParams.get("id") || "", path = url.pathname;
  const n = url.searchParams.get("n"), query = `c=${sid}&id=${id}&n=${n}`, q = xml(query), bye = (say) => twiml(`<Say>${xml(say)}</Say><Hangup/>`);
  if (!/^CA[0-9a-f]{32}$/.test(sid)) return twiml("<Hangup/>");
  const call = callOf(env, sid);

  // The caller's own call, moved here off the assistant. If Matthew is gone, it's voicemail.
  if (path === "/takeover/caller")
    return twiml(`<Say>Matthew is joining. One moment.</Say><Dial timeout="10" timeLimit="${CALLBACK_MINUTES * 60}" action="/takeover/ended?${q}"><Queue url="/takeover/joined?${q}">${queue(n)}</Queue></Dial>`);
  // Twilio asks this on Matthew's leg just before joining the two.
  if (path === "/takeover/joined") {
    await call.ownerOn().catch((e) => console.error("call not saved", e.message));
    return twiml("");
  }
  if (path === "/takeover/ended") {
    const bridged = params.get("DialBridged"), joined = bridged ? bridged === "true" : params.get("DialCallStatus") === "completed";
    const gone = params.get("CallStatus") === "completed";
    // Matthew handed the caller to the assistant, which ended this Dial.
    if (!gone && (await call.handed())) {
      await call.save({ ownerSeconds: +params.get("DialCallDuration") || 0 });
      return twiml("<Redirect>/handoff</Redirect>");
    }
    await call.save({ id: sid, from: params.get("From") || "", to: params.get("To") || "", ...((joined || gone) && { endedAt: Date.now() }), ...(joined ? { outcome: "owner", ownerSeconds: +params.get("DialCallDuration") || 0 } : { outcome: "assistant", ownerAt: undefined }) })
      .catch((e) => console.error("call not saved", e.message));
    return twiml(joined || gone ? "<Hangup/>" : `<Say>Sorry, Matthew couldn't be connected.</Say>${voicemail()}`);
  }

  // Everything below is Matthew's call.
  try {
    if (path === "/takeover/status") {
      await line(env, "endTakeover", id, +params.get("CallDuration") || 0);
      await call.takeRinging(0);
      return twiml("");
    }
    const mine = await line(env, "takeover", id), on = mine?.call === sid && (await call.takeable());
    if (path === "/takeover") {
      if (!on) return bye(OVER);
      const who = on.name || (/^\+1\d{10}$/.test(on.from) ? `the number ending ${on.from.slice(-4).split("").join(" ")}` : "a caller");
      return twiml(`<Gather numDigits="1" timeout="10" action="/takeover/go?${q}"><Say>The assistant is on a call with ${xml(who)}. Press 1 to take over.</Say></Gather><Hangup/>`);
    }
    if (path === "/takeover/go") {
      if (params.get("Digits") !== "1") return bye("Not connected.");
      if (!on) return bye(OVER);
      return twiml(`<Enqueue waitUrl="/takeover/wait?${q}" action="/takeover/left?${q}">${queue(n)}</Enqueue>`);
    }
    // His call is in the queue, so it is now safe to send the caller to it.
    if (path === "/takeover/wait") {
      if (+params.get("QueueTime") >= HELD) return twiml("<Leave/>");
      if (mine?.moved) return twiml('<Pause length="2"/>');
      // The assistant may have passed the caller on, or lost them, since the 1. Then they are left alone.
      if (!on) return twiml("<Leave/>");
      if (!(await line(env, "moveTakeover", id))) return twiml('<Pause length="2"/>');
      await call.taking(true);
      const moved = await twilioApi(env, `Calls/${sid}.json`, { Url: `${env.PUBLIC_URL || url.origin}/takeover/caller?${query}` });
      return twiml(moved === false ? "<Leave/>" : '<Say>Connecting.</Say><Pause length="2"/>');
    }
    if (path === "/takeover/left") {
      if (/bridged/.test(params.get("QueueResult"))) return twiml("<Hangup/>");
      await call.taking(false);
      return bye("Couldn't connect you to the caller. Goodbye.");
    }
  } catch (e) {
    console.error("take over", e.message);
    return bye("Sorry, something went wrong. Goodbye.");
  }
  return new Response("not found", { status: 404 });
}
