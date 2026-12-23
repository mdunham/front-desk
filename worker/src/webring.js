// Ringing Matthew's open Front Desk screens for a call from the website, and joining his browser to the
// visitor's (PLAN 8.3). It rings when the visitor asks the assistant for him,
// and he can take over a call the assistant is on (8.6). Every signed-in page keeps a connection to the line's own Durable Object, which passes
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
// The same for a call he's on from that device, or everyone he's talking with would still be heard there.
export async function closeScreens(env, session) {
  const calls = soon(line(env, "webTalking"), []).then((ids) => Promise.all(ids.map((id) => soon(env.CALL.get(env.CALL.idFromName(id)).signedOut(session)))));
  await Promise.all([soon(lineObject(env).closeScreens(session)), calls]);
}
export function signedOut(call, session) {
  const his = (by) => !session || by === `screen:${session}`, why = "This device was signed out.";
  const { joining } = call;
  if (joining && his(joining.by)) { joining.away(); hangUp(joining.server, { event: "ended", why }); }
  if (call.owner && !call.gone && his(call.ownerBy)) { hangUp(call.owner, { event: "ended", why }); return leave(call, "failed"); }
}
const hangUp = (socket, o) => { try { socket?.send(JSON.stringify(o)); } catch {} try { socket?.close(1000, "done"); } catch {} };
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
  const asked = line(call.env, "webClaim", id, from), room = await soon(asked, { why: "trouble" });
  // Time that is set aside after the visitor was turned away is given back.
  if (room.why === "trouble") call.ctx.waitUntil(asked.then((late) => late.minutes && Promise.all([call.giveUp(), line(call.env, "webOver", id)])).catch((e) => console.error("give up", e.message)));
  if (room.tell) call.ctx.waitUntil(call.email(...pausedEmail(call.env, room.why)).catch((e) => console.error("email", e.message)));
  if (!room.minutes) return ["busy", "trouble"].includes(room.why) ? room.why : "away";
  try { return (await call.warm(from, room.minutes)) === "ready" ? "ready" : "away"; }
  catch (e) { console.error("assistant not started", e.message); await call.giveUp(); return "trouble"; }
}

// The assistant is done. If the visitor asked for Matthew, his screens ring. Otherwise the page is told it's over.
export async function afterAssistant(call, how) {
  if (call.joining && !call.left) joinNow(call); // it ended while he was joining
  if (call.owner && !call.gone) { // he took over: from here the call is his
    const { id } = await call.record(), { ring } = await call.referee({ type: "ring", key: "take", next: "voicemail", secs: 10 });
    if (!call.gone) await call.referee({ type: "connect", by: call.taken, round: ring.round, id });
    return;
  }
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
  hangUp(call.twilio, { event: "ended", how, wrote: !!call.messages?.length });
  hangUp(call.owner || call.joining?.server, { event: "ended", how });
  clearTimeout(call.joining?.timer);
  call.joining = null;
  letGo(call);
  await call.referee({ type: "hangup" }); // no late tap gets it, and his time on the call is kept
  const { outcome, endedAt } = await call.record();
  // They wanted a person and didn't get one.
  if (outcome !== "owner" && (asked || !endedAt)) await call.save({ endedAt: Date.now(), ...(asked && { outcome: "missed" }) });
}

// Lets Matthew take another website call, once nothing here has him or is about to.
function letGo(call) {
  if (call.trying || call.joining || (call.owner && !call.gone)) return;
  call.ctx.waitUntil(call.record().then(({ id }) => soon(line(call.env, "webTalkOver", id))));
}
const holdHim = (call, id) => soon(line(call.env, "webTalk", id), { why: "Something went wrong. Try again." });

// Matthew's browser, connecting because he pressed Answer or Take over. The first one here has the call.
export async function joinOwner(call, ...how) {
  call.trying = (call.trying || 0) + 1;
  try { return await join(call, ...how); }
  finally { call.trying--; letGo(call); }
}
async function join(call, by, round, take) {
  const [client, server] = Object.values(new WebSocketPair()), page = new Response(null, { status: 101, webSocket: client });
  server.accept();
  server.binaryType = "arraybuffer";
  const { id } = await call.record(), no = (why, still) => { try { server.send(JSON.stringify({ event: "ended", why, still })); server.close(1000, "done"); } catch {} return page; };
  // One website call at a time, or two visitors would hear him. If that can't be checked, he isn't joined.
  const { why } = await holdHim(call, id);
  if (why) return no(why, true);
  if (take && !call.calling) {
    if (!call.gone && (call.owner || call.joining)) return no("Answered on another device.");
    if (!call.web || !call.answered || call.over || call.leaving || call.gone) return no("The assistant is off that call now.");
    takeOver(call, server, by);
    return page;
  }
  if (take) round = call.calling.round; // it's ringing for him already, so this is an answer
  const mine = () => call.calling?.round === round;
  const r = mine() ? await call.referee({ type: "connect", by, round, id }) : { why: call.owner ? "Answered on another device." : call.queue && !call.over ? "The assistant has it." : "That call is over." };
  if (!r.ok || !mine()) return no(r.why || "That call is over.");
  stopRinging(call, "Answered on another device.");
  bridge(call, server, by);
  return page;
}
// Joins the two browsers. From here the visitor's sound goes to him (openWeb in index.js) and his to them.
function bridge(call, server, by) {
  call.owner = server;
  call.ownerBy = by;
  const began = (call.frameAt = call.ownerFrameAt = Date.now());
  let bytes = 0, held = began, asked = began;
  // Keeps his hold on being on one call. It lasts 60 seconds from the last time it was renewed, so without word for
  // 45 this call ends, before another could be answered and both visitors heard him.
  const renew = async (now) => {
    const { ok, other } = await holdHim(call, (await call.record()).id);
    if (ok) held = now;
    if (other) await leave(call, "failed");
    // Signed out in the moment before he was joined.
    const session = +by.split(":")[1];
    if (await soon(call.env.DB.prepare("SELECT count(*) AS n FROM sessions WHERE id = ?1").bind(session).first("n")) === 0) await signedOut(call, session);
  };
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
    if (now - asked >= 10e3) { asked = now; call.ctx.waitUntil(renew(now)); }
    if (now - call.ownerFrameAt > SILENT || now - held > 45e3) leave(call, "failed");
    else if (now - call.frameAt > SILENT || now - began > OWNER_MINUTES * 60e3) leave(call, "owner");
  }, 1000);
  call.toVisitor({ event: "clear" });
  call.toVisitor({ event: "owner" });
  try { server.send(JSON.stringify({ event: "joined" })); } catch {}
}
// Taking a call from the assistant. It says he's joining, then he is on, within 5 seconds even if it says
// nothing. If he goes away before that, the assistant carries on.
function takeOver(call, server, by) {
  const joining = (call.joining = { server, by, timer: setTimeout(() => joinNow(call), 5000) });
  const away = () => {
    if (call.joining !== joining) return;
    clearTimeout(joining.timer);
    call.joining = null;
    letGo(call);
    if (!call.over) call.tell("Matthew couldn't join after all. Say so in one short sentence, and carry on helping.");
  };
  joining.away = away;
  server.addEventListener("message", (e) => typeof e.data === "string" && /"hangup"/.test(e.data) && away());
  for (const how of ["close", "error"]) server.addEventListener(how, away);
  call.toVisitor({ event: "clear" });
  call.playingUntil = 0;
  call.tell('Matthew is joining this call himself. Say only this, then stop: "Matthew is joining us now."');
}
export function joinNow(call) {
  const { joining } = call;
  if (!joining || call.gone) return;
  clearTimeout(joining.timer);
  call.joining = null;
  call.taken = joining.by;
  bridge(call, joining.server, joining.by);
  call.finish("transfer"); // the voice is let go, and its part is saved. Then afterAssistant.
}
// Nobody talks faster than time passes. 16 kHz sound is 32,000 bytes a second.
export const tooFast = (total, piece, ms) => piece > 16000 || total > (ms / 1000 + 5) * 32000;
