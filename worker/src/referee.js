// The referee: while a call rings, this decides who gets it. The first valid choice wins, and everyone
// later is told what happened. The call's own Durable Object keeps the state and handles one choice at a
// time (Call.referee in index.js), so two taps arriving together can't both win.
//
// Choices: "answer" (an app says it is picking up), "connect" (a phone really picked up), "pass" (Let
// assistant answer, or voicemail when the assistant already had its turn), "timeout" (nobody did) and
// "hangup" (the caller left). "lost" is a phone that took it but dropped before the two were joined. "moved" records that Twilio did move a passed call.

const CLAIM_MS = 10e3; // an app that says "answer" has this long to connect, or the call is open again
const SCREEN_MS = 30e3; // past the ring time: the cell may pick up at the last second and still press 1

// What a device that came too late is told.
function late(ring) {
  if (ring.state === "gone") return "The caller hung up.";
  const where = ring.next === "voicemail" ? "It went to voicemail." : "The assistant has it.";
  if (ring.state === "passed" || ring.state === "timeout") return where;
  return ring.by === "cell" ? "Answered on your cell." : "Answered on another device.";
}

// Pure: what was known, one choice, and the time. Gives back what is known now.
export function decide(ring, event, now) {
  const { type, by, round } = event;
  const yes = (next = ring) => ({ ring: next, ok: true }), no = (why, next = ring) => ({ ring: next, ok: false, why });

  if (type === "hangup") {
    const open = ring?.state === "ringing" || ring?.state === "answering";
    return { ...yes({ round: 0, ...ring, state: "gone" }), open };
  }
  // Each time the phones ring is a new round. Twilio asking twice doesn't start another.
  if (type === "ring") {
    if (ring?.state === "gone") return no(late(ring));
    if (ring?.key === event.key) return yes();
    return yes({ round: (ring?.round || 0) + 1, key: event.key, next: event.next, until: now + event.secs * 1000 + SCREEN_MS, state: "ringing", owner: ring?.owner });
  }
  if (!ring) {
    // No round was ever recorded (the phones were rung anyway), so a cell that picked up is trusted.
    if (type === "connect" && round == null) return yes({ round: 0, state: "owner", by, owner: true });
    return no("That call is over.");
  }
  if (ring.state === "gone") return no(late(ring));
  if (round != null && round !== ring.round) return no("That ring is over.");

  if (ring.state === "answering" && now > ring.claimed + CLAIM_MS) ring = { ...ring, state: "ringing", by: undefined };
  const open = ring.state === "ringing" || ring.state === "answering";
  // Twilio stopped ringing. `next` says which kind of round it stopped, so it can't end a newer one.
  if (type === "timeout") return yes(open && ring.next === event.next ? { ...ring, state: "timeout" } : ring);
  if (type === "lost") return yes(ring.state === "owner" && ring.next === event.next ? { ...ring, state: "timeout", by: undefined, owner: false } : ring);
  if (open && now > ring.until) ring = { ...ring, state: "timeout" };

  // A device repeating its own winning tap still wins.
  const mine = (state) => ring.state === state && ring.by === by;
  if (type === "answer") {
    if (mine("answering")) return yes();
    if (ring.state === "ringing") return yes({ ...ring, state: "answering", by, claimed: now });
  } else if (type === "connect") {
    if (mine("owner")) return yes();
    if (ring.state === "ringing" || mine("answering")) return yes({ ...ring, state: "owner", by, owner: true });
  } else if (type === "pass") {
    if (mine("passed")) return { ...yes(), again: true }; // the call must not be moved twice
    if (ring.state === "ringing") return yes({ ...ring, state: "passed", by });
  } else if (type === "moved") {
    if (mine("passed")) return yes({ ...ring, moved: true });
  } else if (type === "release") { // Twilio wouldn't move the call, so it is still ringing
    if (mine("passed")) return yes({ ...ring, state: "ringing", by: undefined });
  }
  return no(ring.state === "answering" ? "Being answered on another device." : late(ring));
}

// Moves a ringing call to the assistant. True if Twilio did it, false if it clearly didn't, and
// undefined if there's no telling.
async function toAssistant(env, sid, origin) {
  try {
    const r = await fetch(`${env.TWILIO_URL || "https://api.twilio.com"}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls/${sid}.json`, {
      method: "POST",
      headers: { authorization: `Basic ${btoa(`${env.TWILIO_API_KEY_SID}:${env.TWILIO_API_KEY_SECRET}`)}` },
      body: new URLSearchParams({ Url: `${env.PUBLIC_URL || origin}/ai?moved=1` }),
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return true;
    console.error("let the assistant answer", r.status);
    if (r.status < 500) return false;
  } catch (e) { console.error("let the assistant answer", e.message); }
}

// What an app asks while a call rings. Only reached with a signed-in session.
export async function ringApi(request, env, sid, device) {
  const call = env.CALL.get(env.CALL.idFromName(sid)), by = `app:${device}`;
  if (request.method === "GET") {
    const ring = await call.ringing();
    if (!ring?.round) return [404, { error: "Not found." }];
    return [200, { state: ring.state, round: ring.round, next: ring.next, mine: ring.by === by }];
  }
  if (request.method !== "POST") return [404, { error: "Not found." }];
  const { action, round } = (await request.json().catch(() => null)) || {};
  if (!["answer", "assistant"].includes(action) || !Number.isInteger(round)) return [400, { error: "That isn't one of the choices." }];
  if (action === "answer") {
    const r = await call.referee({ type: "answer", by, round });
    return r.ok ? [200, { state: r.ring.state }] : [409, { error: r.why }];
  }
  const web = await call.passWeb(`screen:${device}`, round); // a website call, which Twilio has no part in
  if (web) return web.ok ? [200, { state: "passed" }] : [409, { error: web.why }];
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_API_KEY_SID || !env.TWILIO_API_KEY_SECRET) return [503, { error: "That isn't set up yet." }];
  // After the assistant had its turn there is only voicemail, so there's nothing to hand over.
  if ((await call.ringing())?.next === "voicemail") return [409, { error: "The assistant can't take this one again. Unanswered, it goes to voicemail." }];
  const r = await call.referee({ type: "pass", by, round });
  if (!r.ok) return [409, { error: r.why }];
  if (r.again) return r.ring.moved ? [200, { state: "passed" }] : [409, { error: "Already asked. The call is on its way to the assistant." }];
  const moved = await toAssistant(env, sid, new URL(request.url).origin);
  if (moved) {
    await call.referee({ type: "moved", by, round });
    return [200, { state: "passed" }];
  }
  // With no telling, the choice stands: at worst the ring runs out and the assistant answers then.
  if (moved === undefined) return [502, { error: "Couldn't tell if that worked. The assistant answers when the ringing stops." }];
  await call.referee({ type: "release", by, round });
  return [502, { error: "Twilio wouldn't move the call. It's still ringing." }];
}
