// Ringing Matthew's open Front Desk screens for a call from the website, and joining his browser to the
// visitor's (PLAN 8.3). It only happens when the visitor asks the assistant for him. Every signed-in page keeps a connection to the line's own Durable Object, which passes
// a ring on. The call's object then does the rest: the referee picks one winner, and what happens next is
// decided here, not on a screen. A visitor always ends up with Matthew, the assistant or the message form.
import { BUSINESS } from "./store.js";
import { line, pausedEmail } from "./line.js";

const FRESH = 150e3; // a screen says hello every 25 seconds, or once a minute from a tab in the background
const MOST_SCREENS = 20;
const OWNER_MINUTES = 60; // it costs nothing, but a forgotten tab shouldn't run all night
const SILENT = 15e3; // a page sends silence too, so nothing at all means it froze or lost its connection

const lineObject = (env) => env.CALL.get(env.CALL.idFromName(`line:${BUSINESS}`));
const soon = (p, other) => {
  let t;
  return Promise.race([p, new Promise((_, no) => (t = setTimeout(() => no(new Error("too slow")), 2000)))])
    .catch((e) => (console.error("screens", e.message), other)).finally(() => clearTimeout(t));
};

// The screens. This part runs inside the line's object, which can sleep while they stay connected.
export const screens = {
  // Only a signed-in session is sent here (signin.js).
  open(ctx, session) {
    const [client, server] = Object.values(new WebSocketPair()), all = ctx.getWebSockets("screen");
    if (all.length >= MOST_SCREENS) all.sort((a, b) => a.deserializeAttachment() - b.deserializeAttachment())[0].close(1000, "too many");
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.acceptWebSocket(server, ["screen", `session:${session}`]);
    server.serializeAttachment(Date.now());
    return new Response(null, { status: 101, webSocket: client });
  },
  // Tells every screen something, and says how many are really there. With nothing to tell, it only counts.
  tell(ctx, message) {
    const here = ctx.getWebSockets("screen").filter((w) => w.readyState === 1 && Date.now() - Math.max(w.deserializeAttachment(), +(ctx.getWebSocketAutoResponseTimestamp(w) || 0)) < FRESH);
    if (message) for (const w of here) try { w.send(JSON.stringify(message)); } catch {}
    return here.length;
  },
  // A device that signed out hears nothing more. With no session given, that's all of them.
  close(ctx, session) { for (const w of ctx.getWebSockets(session ? `session:${session}` : "screen")) try { w.send('{"event":"signedOut"}'); w.close(4001, "signed out"); } catch {} },
};
export const closeScreens = (env, session) => soon(lineObject(env).closeScreens(session));
export const openScreens = (env) => soon(lineObject(env).tellScreens(), 0);
export const screenRequest = (env, request, session) => lineObject(env).fetch(new Request(`${new URL(request.url).origin}/api/screen?by=${session}`, request));

// Everything below runs inside the call's own object. `call.ringing` is the ring under way, if any.

// The assistant always answers first (Matthew's choice, Dec 22, 2026). This is for a visitor who asked it for
// him. True if at least one screen is ringing. If he doesn't take it, they get the message form.
async function ringScreens(call) {
  const secs = (await soon(line(call.env, "settings"), {})).ringSeconds || 18;
  if (call.gone) return false;
  const { id } = await call.record(), r = await call.referee({ type: "ring", key: "web", next: "voicemail", secs });
  if (!r.ok || r.ring.state !== "ringing") return false;
  const round = r.ring.round;
  call.calling = { id, round, timer: setTimeout(() => call.ctx.waitUntil(giveUpRinging(call, round)), secs * 1000) };
  const n = await soon(lineObject(call.env).tellScreens({ event: "ring", id, round, secs }), 0);
  if (call.calling?.round !== round) return true; // already answered, passed on or over
  if (!n) { stopRinging(call); return false; }
  call.toVisitor({ event: "ringing" });
  return true;
}
function stopRinging(call, why) {
  const { calling } = call;
  if (!calling) return;
  clearTimeout(calling.timer);
  call.calling = null;
  if (why) call.ctx.waitUntil(soon(lineObject(call.env).tellScreens({ event: "stop", id: calling.id, why })));
}
async function giveUpRinging(call, round) {
  if (call.calling?.round !== round) return;
  await call.referee({ type: "timeout", next: "voicemail" });
  if (call.calling?.round === round) await leave(call, "missed");
}
// He can't talk now. Undefined if this isn't a website call.
export async function passOn(call, by, round) {
  if (!call.web) return;
  const r = await call.referee({ type: "pass", by, round });
  if (r.ok && call.calling?.round === round) await leave(call, "missed");
  return r;
}
// "ready", or why not: "busy", "away" or "trouble".
export async function startAssistant(call) {
  const { id, from } = await call.record();
  const room = await soon(line(call.env, "webClaim", id, from), { why: "trouble" });
  if (room.tell) call.ctx.waitUntil(call.email(...pausedEmail(call.env, room.why)).catch((e) => console.error("email", e.message)));
  if (!room.minutes) return ["busy", "trouble"].includes(room.why) ? room.why : "away";
  try { return (await call.warm(from, room.minutes)) === "ready" ? "ready" : "away"; }
  catch (e) { console.error("assistant not started", e.message); await call.giveUp(); return "trouble"; }
}

// The assistant is done. If the visitor asked for Matthew, his screens ring. Otherwise the page is told it's over.
export async function afterAssistant(call, how) {
  if (how === "transfer" && !call.gone && (await ringScreens(call))) return;
  await leave(call, how === "transfer" ? "missed" : how);
}

// The end of a website call, whoever ends it.
export async function leave(call, how) {
  if (call.gone) return;
  call.gone = how;
  const asked = !!call.calling || how === "missed";
  stopRinging(call, how === "missed" ? "They can leave a message." : "The caller hung up.");
  clearInterval(call.joined);
  const say = (socket, o) => { try { socket?.send(JSON.stringify(o)); } catch {} try { socket?.close(1000, "done"); } catch {} };
  say(call.twilio, { event: "ended", how, wrote: !!call.messages?.length });
  say(call.owner, { event: "ended", how });
  await call.referee({ type: "hangup" }); // no late tap gets it, and his time on the call is kept
  const { outcome, endedAt } = await call.record();
  // They wanted a person and didn't get one.
  if (outcome !== "owner" && (asked || !endedAt)) await call.save({ endedAt: Date.now(), ...(asked && { outcome: "missed" }) });
}

// Matthew's browser, connecting because he pressed Answer. The first one here has the call.
export async function joinOwner(call, by, round) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.binaryType = "arraybuffer";
  const { id } = await call.record(), mine = () => call.calling?.round === round;
  const r = mine() ? await call.referee({ type: "connect", by, round, id }) : { why: call.owner ? "Answered on another device." : call.queue && !call.over ? "The assistant has it." : "That call is over." };
  if (!r.ok || !mine()) {
    try { server.send(JSON.stringify({ event: "ended", why: r.why || "That call is over." })); server.close(1000, "done"); } catch {}
    return new Response(null, { status: 101, webSocket: client });
  }
  stopRinging(call, "Answered on another device.");
  call.owner = server;
  const began = (call.frameAt = call.ownerFrameAt = Date.now());
  let bytes = 0;
  server.addEventListener("message", (e) => {
    if (typeof e.data === "string") return void (/"hangup"/.test(e.data) && leave(call, "owner"));
    call.ownerFrameAt = Date.now();
    if (tooFast((bytes += e.data.byteLength), e.data.byteLength, call.ownerFrameAt - began)) return leave(call, "failed");
    try { call.twilio?.send(e.data); } catch {}
  });
  // Without a hang up first, it was his connection that went.
  for (const how of ["close", "error"]) server.addEventListener(how, () => leave(call, "failed"));
  call.joined = setInterval(() => {
    const now = Date.now();
    if (now - call.ownerFrameAt > SILENT) leave(call, "failed");
    else if (now - call.frameAt > SILENT || now - began > OWNER_MINUTES * 60e3) leave(call, "owner");
  }, 1000);
  call.toVisitor({ event: "owner" });
  server.send(JSON.stringify({ event: "joined" }));
  return new Response(null, { status: 101, webSocket: client });
}
// Nobody talks faster than time passes. 16 kHz sound is 32,000 bytes a second.
export const tooFast = (total, piece, ms) => piece > 16000 || total > (ms / 1000 + 5) * 32000;
