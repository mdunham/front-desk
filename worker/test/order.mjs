// The orders a real network can produce and a local server can't: a hang-up while the money is being set
// aside, and the audio line opening before the assistant has its time limit. Runs the real Worker code in Node.
import { registerHooks } from "node:module";
import { createHmac } from "node:crypto";
import { mock } from "node:test";

registerHooks({
  resolve: (name, from, next) => (name === "cloudflare:workers" ? { url: "stub:workers", shortCircuit: true } : next(name, from)),
  load: (url, from, next) =>
    url === "stub:workers" ? { format: "module", shortCircuit: true, source: "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }" }
    : url.endsWith(".html") ? { format: "module", shortCircuit: true, source: "export default ''" } : next(url, from),
});
const { default: worker, Call } = await import("../src/index.js");
const { joinOwner } = await import("../src/webring.js");
const { takeOverApi } = await import("../src/takeover.js");
const { setupApi } = await import("../src/setup.js");

let fails = 0;
const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : x); if (!c) fails++; };
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };
const quiet = console.error;
console.error = () => {}; // there is no database here, and some of these fail on purpose

// Node has no WebSocketPair, and its Response refuses 101.
const socket = () => { const on = {}; return { on, sent: [], closed: false, accept() {}, addEventListener: (e, f) => (on[e] = f), send(m) { this.sent.push(m); }, close() { this.closed = true; } }; };
let line;
globalThis.WebSocketPair = class { constructor() { this.client = socket(); this.server = line = socket(); } };
const NodeResponse = Response;
globalThis.Response = class extends NodeResponse { constructor(body, init) { super(body, init?.status === 101 ? { ...init, status: 200 } : init); } };
let voices = 0, twilio = [], stopStatus = 200;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("http://twilio.test")) { twilio.push({ url, form: Object.fromEntries(init.body) }); return new NodeResponse(JSON.stringify({ sid: LEG }), { status: url.endsWith("/Calls.json") ? 201 : stopStatus }); }
  voices++; return { status: 101, webSocket: socket() };
};

const TOKEN = "test-token", SID = "CA" + "1".repeat(32), LEG = "CA" + "2".repeat(32), FROM = "+16205550111";
function world({ claim = async () => ({ minutes: 6 }), stored = {}, settled = async () => ({}) } = {}) {
  const kept = new Map(Object.entries(stored)), env = { TWILIO_AUTH_TOKEN: TOKEN, MAX_MINUTES: "6", OWNER_CELL: "+16205550123", VOICE: "v", GEMINI_MODEL: "m", GEMINI_API_KEY: "k", GEMINI_URL: "http://voice.test", TWILIO_URL: "http://twilio.test", TWILIO_ACCOUNT_SID: "AC1", TWILIO_API_KEY_SID: "SK1", TWILIO_API_KEY_SECRET: "s" };
  const storage = { get: async (k) => kept.get(k), put: async (k, v) => void kept.set(k, v), delete: async (k) => void kept.delete(k), getAlarm: async () => 1, setAlarm: async () => {} };
  const call = new Call({ storage, waitUntil: (p) => void Promise.resolve(p).catch(() => {}) }, env);
  const settings = { line: async (method) => (method === "claim" ? claim(call) : settled(method)), tellScreens: async () => 0 };
  env.CALL = { idFromName: (n) => n, get: (n) => (n === SID ? call : settings) };
  const post = async (path, more) => {
    const p = { CallSid: SID, From: FROM, To: "+16205550999", CallStatus: "in-progress", ...more }, url = "http://desk.test" + path;
    const sig = createHmac("sha1", TOKEN).update(url + Object.keys(p).sort().map((k) => k + p[k]).join("")).digest("base64");
    const r = await worker.fetch(new Request(url, { method: "POST", body: new URLSearchParams(p), headers: { "x-twilio-signature": sig } }), env, { waitUntil: (w) => void Promise.resolve(w).catch(() => {}) });
    return r.text();
  };
  const answer = async () => {
    await call.fetch(new Request("http://desk.test/media"));
    line.on.message({ data: JSON.stringify({ event: "start", start: { streamSid: "MZ1", customParameters: { from: FROM } } }) });
    await settle();
  };
  return { call, kept, post, answer, env };
}
const PLAN = { voice: "v", greeting: "Hi.", instructions: "", pauseMs: 500 };

// The caller hangs up while the money is being set aside.
let w = world({ stored: { plan: PLAN }, claim: async (call) => { await call.referee({ type: "hangup" }); return { minutes: 6 }; } });
let text = await w.post("/ai");
await settle();
ok("order: a hang-up while the money is set aside starts no paid voice", voices === 0 && /<Hangup/.test(text) && !/<Stream/.test(text), `${voices} ${text}`);
ok("order: and gives the money back", w.kept.get("rec")?.voiceCost === 0 && w.kept.get("rec").endedAt > 0, JSON.stringify(w.kept.get("rec")));

// Twilio is told to open the audio line only once the assistant has its limit.
w = world({ stored: { plan: { ...PLAN, minutes: 3 } } });
const warm = w.call.warm.bind(w.call);
let limitSet = false;
w.call.warm = async (...a) => { await new Promise((r) => setTimeout(r, 50)); const r = await warm(...a); limitSet = true; return r; };
text = await w.post("/ai");
ok("order: the audio line opens only after the limit is set", /<Stream/.test(text) && limitSet && w.call.minutes === 3, `${limitSet} ${w.call.minutes} ${text}`);
w.call.finish("done");

w = world({ stored: { plan: PLAN } });
w.call.warm = async () => { throw new Error("lost"); };
text = await w.post("/ai");
ok("order: if the assistant can't be reached, the caller gets voicemail", /<Record/.test(text) && !/<Stream/.test(text), text);
await settle();
ok("order: and the money set aside is given back", w.kept.get("rec")?.voiceCost === 0, JSON.stringify(w.kept.get("rec")));

// The key to a call's audio line never expires, so an old one must not start a voice nobody counted.
for (const [when, stored] of [["the call is forgotten", {}], ["the assistant's turn is over", { minutes: 6, outcome: "done", rec: { id: SID, from: FROM } }]]) {
  w = world({ stored });
  voices = 0; line = null;
  const r = await w.call.fetch(new Request("http://desk.test/media"));
  ok(`order: an old key is refused once ${when}`, r.status === 409 && !line && voices === 0, `${r.status} ${voices}`);
}

// The assistant starts too slowly, so the caller is sent on. The start finishes afterwards.
w = world({ stored: { plan: PLAN } });
let read;
w.call.keptPlan = () => new Promise((r) => (read = r));
voices = 0;
text = await w.post("/ai"); // two seconds
read(PLAN);
await settle();
ok("order: a start that finishes after the caller was sent on starts no paid voice", voices === 0 && /<Record/.test(text) && w.kept.get("rec").voiceCost === 0, `${voices} ${text}`);

// The same for a call Matthew hands over: the caller hangs up just before the assistant takes it.
w = world({ stored: { plan: PLAN, handed: { ready: true, voiceCost: 700 }, ring: { round: 1, state: "gone" }, rec: { id: SID, startedAt: 1 } } });
voices = 0;
text = await w.post("/handoff");
await settle();
ok("order: a hang-up during a hand off starts no paid voice, and keeps the earlier cost", voices === 0 && /<Hangup/.test(text) && w.kept.get("rec").voiceCost === 700, `${voices} ${text}`);

// Matthew takes the call and the caller hangs up first. Twilio reports the hang-up, but often not the Dial.
const took = (next) => ({ stored: { rec: { id: SID, startedAt: Date.now() - 95e3, outcome: "owner", ownerAt: Date.now() - 90e3 }, ring: { round: 1, state: "owner", by: "cell", owner: true, next } } });
for (const [next, leg] of [["assistant", "cellFirst"], ["voicemail", "cellLast"]]) {
  w = world(took(next));
  await w.post("/status", { CallStatus: "completed" });
  const rec = w.kept.get("rec");
  ok(`order: the caller hangs up on you first, and the call still ends (${next} next)`, rec.endedAt > 0 && rec.outcome === "owner" && Math.abs(rec.ownerSeconds - 90) <= 1 && rec[leg] === rec.ownerSeconds, JSON.stringify(rec));
  ok(`order: and it can't be handed off any more (${next} next)`, (await w.call.startHandoff()).why === "gone");
}
await w.post("/dialed", { CallStatus: "completed", DialCallDuration: "88" });
await settle();
ok("order: Twilio's own time for the call replaces ours", w.kept.get("rec").ownerSeconds === 88 && w.kept.get("rec").cellLast === 88, JSON.stringify(w.kept.get("rec")));

w = world(took("assistant"));
await w.call.startHandoff();
await w.post("/status", { CallStatus: "completed" });
ok("order: hanging up while you hand the call off ends it too", (await w.call.readyHandoff()) === false && Math.abs(w.kept.get("rec").ownerSeconds - 90) <= 1, JSON.stringify(w.kept.get("rec")));

w = world({ stored: { rec: { id: SID, startedAt: 1, outcome: "owner", ownerAt: Date.now() - 30e3 }, ring: { round: 1, state: "timeout", next: "assistant" } } });
await w.post("/status", { CallStatus: "completed" });
ok("order: a call you took over from the assistant ends too, without counting a second cell ring", w.kept.get("rec").endedAt > 0 && w.kept.get("rec").cellFirst === undefined, JSON.stringify(w.kept.get("rec")));

// The audio connection closes. Only Twilio's "stop" means the caller hung up.
const onCall = async (more) => { const w = world({ stored: { plan: PLAN }, ...more }); await w.post("/ai"); await w.answer(); return w; };
w = await onCall();
line.on.close();
await settle();
text = await w.post("/after");
ok("order: a caller whose audio dropped reaches your cell, not a hang-up", /<Dial[^>]*><Number/.test(text), text);
ok("order: and the call is still saved as ended by the assistant", w.kept.get("rec").assistantEnded === "done", JSON.stringify(w.kept.get("rec")));
w = await onCall();
line.on.message({ data: JSON.stringify({ event: "stop" }) });
line.on.close();
await settle();
text = await w.post("/after");
ok("order: a caller who hung up rings nobody", /<Hangup/.test(text) && !/<Dial/.test(text), text);

// Twilio reports the hang-up but the audio connection never closes.
w = await onCall();
await w.post("/status", { CallStatus: "completed" });
await settle();
ok("order: a hang-up ends the paid voice even if the audio line stays open", w.call.over === true && line.closed);

// The settings can't be read, so there's no telling if the caller is blocked or the line is off.
const down = (times) => async (method) => { if (method === "arrive" && times-- > 0) throw new Error("down"); return method === "arrive" ? { blocked: false, route: "assistant" } : {}; };
w = world({ settled: down(1) });
text = await w.post("/voice");
ok("order: settings that fail once are read again", !/<Record/.test(text), text);
for (const [what, more] of [["the caller is blocked", { blocked: true }], ["the line is off", { blocked: false, off: true }]]) {
  let first = true;
  w = world({ settled: async (method) => { if (method !== "arrive") return {}; if (first) { first = false; throw new Error("down"); } return more; } });
  text = await w.post("/voice");
  ok(`order: and then ${what}, nothing rings`, /<Record/.test(text) && !/<Dial|<Stream|<Redirect/.test(text), text);
}
w = world({ settled: down(9) });
voices = 0;
text = await w.post("/voice");
await settle();
ok("order: settings that can't be read send the caller to voicemail, with no assistant", /<Record/.test(text) && !/<Dial|<Stream|<Redirect/.test(text) && voices === 0, text);

// Matthew taps Take over and his cell rings. Then the caller presses 0, which rings it too.
const TAKE = { settled: async (method) => (method === "startTakeover" ? { id: "t1", n: 1, until: Date.now() + 40e3 } : {}) };
const press0 = () => line.on.message({ data: JSON.stringify({ event: "dtmf", dtmf: { track: "inbound_track", digit: "0" } }) });
w = await onCall(TAKE);
twilio = [];
let [status] = await takeOverApi(w.env, SID, "http://desk.test");
press0();
w.call.finish("transfer");
await settle();
text = await w.post("/after");
ok("order: pressing 0 during a take over stops the first ring, then rings your cell once", status === 200 && twilio.length === 2 && twilio[1].url.endsWith(`/Calls/${LEG}.json`) && twilio[1].form.Status === "completed" && /<Dial/.test(text), `${status} ${JSON.stringify(twilio)} ${text}`);
await w.post("/after");
ok("order: and it is only stopped once", twilio.length === 2);
// The same, but the caller presses 0 before Twilio has said which call is ringing.
w = await onCall(TAKE);
twilio = [];
const placing = takeOverApi(w.env, SID, "http://desk.test");
while (!twilio.length) await Promise.resolve();
w.call.finish("transfer");
[status] = await placing;
ok("order: a ring placed too late is stopped at once", status === 409 && twilio.length === 2 && twilio[1].form.Status === "completed", `${status} ${JSON.stringify(twilio)}`);

// Twilio can't stop the first ring. The caller waits, and his cell isn't rung again until it has stopped.
w = await onCall(TAKE);
twilio = []; stopStatus = 500;
await takeOverApi(w.env, SID, "http://desk.test");
w.call.finish("transfer");
await settle();
text = await w.post("/after");
ok("order: if the first ring can't be stopped, the caller waits and your cell isn't rung twice", /<Say>.*<Pause.*<Redirect>\/after\?t=1</.test(text) && !/<Dial/.test(text), text);
stopStatus = 200;
text = await w.post("/after?t=1");
ok("order: then it is tried again, and your cell rings", twilio.filter((t) => t.form.Status === "completed").length === 2 && /<Dial/.test(text), text);
w = await onCall(TAKE);
stopStatus = 500;
await takeOverApi(w.env, SID, "http://desk.test");
w.call.finish("transfer");
await settle();
text = await w.post("/after?t=4");
ok("order: and the wait ends", /<Dial/.test(text), text);
stopStatus = 200;
// The caller presses 0 after the tap on Take over, but before anything rings.
let paid;
w = await onCall({ settled: (method) => (method === "startTakeover" ? new Promise((r) => (paid = () => r({ id: "t1", n: 1, until: Date.now() + 40e3 }))) : {}) });
twilio = [];
const slow = takeOverApi(w.env, SID, "http://desk.test");
await settle();
w.call.finish("transfer");
await settle();
text = await w.post("/after");
ok("order: a caller who presses 0 while a take over is being set up waits, and your cell isn't rung for both", /<Redirect>\/after\?t=1</.test(text) && !/<Dial/.test(text), text);
paid();
[status] = await slow;
text = await w.post("/after?t=1");
ok("order: then the take over never rings, and the caller rings your cell", status === 409 && !twilio.length && /<Dial/.test(text), `${status} ${JSON.stringify(twilio)} ${text}`);

// Matthew presses 1, and his phone drops before Twilio joins the two.
for (const [path, next, then] of [["/ai", "assistant", /<Stream/], ["/dialed", "voicemail", /<Record/]]) {
  for (const [bridged, says] of [["false", then], ["true", /<Hangup\/><\/Response>$/]]) {
    w = world({ stored: { plan: PLAN, rec: { id: SID, startedAt: 1, outcome: "owner", ownerAt: 1 }, ring: { round: 1, state: "owner", by: "cell", owner: true, next } } });
    text = await w.post(path, { DialCallStatus: "completed", DialCallDuration: "2", DialBridged: bridged });
    await settle();
    ok(`order: you press 1 and ${bridged === "true" ? "talk: the call ends when you do" : "drop before you're joined: the caller goes on"} (${path})`, says.test(text) && (bridged === "true") === !/<Stream|<Record/.test(text) && w.kept.get("rec").outcome === (bridged === "true" ? "owner" : "missed"), `${text} ${JSON.stringify(w.kept.get("rec"))}`);
    if (w.call.queue) w.call.finish("done");
  }
}

w = world({ stored: { rec: { id: SID, startedAt: 1 } } });
text = await w.post(`/takeover/ended?c=${SID}&id=t1&n=1`, { DialCallStatus: "completed", DialBridged: "false" });
ok("order: a take over that drops before you're joined gives the caller voicemail", /<Record/.test(text), text);

// The money is set aside only after the caller was sent on.
let late;
w = world({ stored: { plan: PLAN }, claim: () => new Promise((r) => (late = r)) });
voices = 0;
text = await w.post("/ai"); // two seconds
late({ minutes: 6 });
await settle();
ok("order: money set aside too late is given back, and no voice starts", /<Record/.test(text) && voices === 0 && w.kept.get("rec").voiceCost === 0, `${text} ${JSON.stringify(w.kept.get("rec"))}`);
let webClaimed;
const ended = [];
w = world({ stored: { plan: PLAN, rec: { id: SID, from: "web:1", startedAt: 1 } }, settled: (method) => (method === "webClaim" ? new Promise((r) => (webClaimed = r)) : (ended.push(method), {})) });
const turnedAway = await w.call.assistWeb();
webClaimed({ minutes: 6 });
await settle();
ok("order: the same for a website call", turnedAway === "trouble" && w.kept.get("rec").voiceCost === 0 && ended.includes("webOver"), JSON.stringify([turnedAway, ended]));

// The caller hangs up while his cell rings for a take over.
w = await onCall(TAKE);
twilio = [];
await takeOverApi(w.env, SID, "http://desk.test");
await w.post("/status", { CallStatus: "completed" });
await settle();
ok("order: a caller who hangs up during a take over stops your cell ringing", twilio.length === 2 && twilio[1].form.Status === "completed", JSON.stringify(twilio));

// The assistant took a message, Matthew took the call and handed it back. Then this object restarts.
const first = { name: "Pat", reason: "A quote", at: 1 };
w = world({ stored: { plan: PLAN, minutes: 3, room: 500000, handed: { ready: true, voiceCost: 700 }, rec: { id: SID, from: FROM, startedAt: 1, messages: [first], lines: [{ who: "Caller", text: "Hello", at: 1 }], topics: [2] } } });
await w.answer();
ok("order: a restart during a hand off keeps the first message, the cost and its one job", w.call.messages[0]?.name === "Pat" && w.call.lines.length === 1 && w.call.topics[0] === 2 && w.call.prior?.voiceCost === 700 && /HANDED OVER/.test(w.call.plan.instructions) && !w.kept.has("handed"), JSON.stringify([w.call.messages, w.call.prior]));
w.call.finish("done");

// The audio line opens, but Twilio never says it started. Or it never opens at all.
for (const opens of [true, false]) {
  w = world({ stored: { plan: PLAN } });
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e12 });
  await w.call.warm(FROM, 3);
  if (opens) await w.call.fetch(new Request("http://desk.test/media"));
  await settle();
  mock.timers.tick(21e3);
  mock.timers.reset();
  await settle();
  text = await w.post("/after");
  ok(`order: an audio line that ${opens ? "never starts" : "never opens"} ends the paid voice, and your cell rings`, w.call.over === true && /<Dial/.test(text), `${w.call.over} ${text}`);
}
w = world({ stored: { plan: PLAN, minutes: 3 } });
mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e12 });
await w.call.fetch(new Request("http://desk.test/media"));
mock.timers.tick(11e3);
mock.timers.reset();
text = await w.post("/after");
ok("order: the same after a restart", line.closed && /<Dial/.test(text), text);

// Short turns and long instructions cost more than was set aside for the minutes.
w = world({ stored: { plan: PLAN } });
await w.call.warm(FROM, 3);
await w.answer();
const { room } = w.call, told = [];
w.call.tell = (t) => told.push(t);
let turns = 0;
while (!w.call.over && turns < 500) w.call.fromGemini({ usageMetadata: { promptTokenCount: 1500 + 200 * turns++, responseTokenCount: 60 } });
await settle();
text = await w.post("/after");
ok("order: the voice stops before it costs more than was set aside", room > 0 && w.call.voiceCost <= room && w.call.voiceCost > room / 2, `${w.call.voiceCost} of ${room}`);
ok("order: it is told once to wrap up first, and then the caller gets your cell", told.length === 1 && /limit/.test(told[0]) && /<Dial/.test(text), `${told} ${text}`);

// Two devices edit the setup. This one's save lands, then the other's, then this one is told what the draft is.
const setupWith = async (after) => {
  let draft = { id: 5, state: "draft", data: "{}", created_at: 1 };
  const query = (sql) => ({ sql, bind() { return this; }, all: async () => ({ results: /'draft'|state = \?2/.test(sql) && draft ? [draft] : [] }), first: async () => draft });
  const DB = { prepare: query, batch: async () => { draft = { ...draft, id: 6 }; const done = [{ meta: {} }, { meta: { last_row_id: 6 } }]; if (after) draft = { ...draft, id: after }; return done; } };
  return setupApi(new Request("http://desk.test/api/setup/draft", { method: "PUT", body: JSON.stringify({ base: 5, data: {} }) }), { DB, VOICE: "v" }, "/api/setup/draft");
};
let saved = await setupWith();
ok("order: a saved draft comes back with its own number", saved[0] === 200 && saved[1].draft.id === 6, JSON.stringify(saved));
saved = await setupWith(7);
ok("order: a save never hands back another device's draft to publish", saved[0] === 409, JSON.stringify(saved));

// How long the call lasts, on a pretend clock. The voice answers, so only the limit can end it.
const lasts = async (w, before = async () => {}) => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e12 });
  await before(w);
  await w.answer();
  w.call.spoke = true; w.call.watch = () => {};
  let s = 0;
  while (!w.call.over && s < 900) { mock.timers.tick(1000); s++; if (s % 30 === 0) await settle(); }
  mock.timers.reset();
  return s;
};
let s = await lasts(world({ stored: { plan: { ...PLAN, minutes: 3 } } }), (w) => w.call.warm(FROM, 6));
ok("order: a rule's shorter limit ends the call", s === 210, s);
s = await lasts(world({ stored: { plan: PLAN, minutes: 3 } }));
ok("order: a restart before the audio line opens keeps the limit", s === 210, s);

s = await lasts(world({ stored: { plan: { ...PLAN, minutes: 1 }, handed: { ready: true, voiceCost: 0 }, rec: { id: SID, startedAt: 1 } } }), (w) => w.call.warmHandoff(FROM));
ok("order: a rule's shorter limit also holds for a call you hand off", s === 90, s);

// The rule couldn't be kept when the call came in, and is only found once the call has started.
w = world();
let found;
w.call.setup = () => new Promise((r) => (found = r));
s = await lasts(w, async (w) => { await w.call.warm(FROM, 6); setTimeout(() => found({ ...PLAN, minutes: 3 }), 20e3); });
ok("order: a rule found late still shortens the call", s === 210, s);

// Matthew is on a website call, and his hold on being on one call at a time can't be renewed. It lapses after 60
// seconds, and then he could answer another visitor, so this call has to be over by then.
const talks = async (renewal, by = "screen:7", most = 120) => {
  let asked = 0;
  w = world({ settled: async (method) => (method !== "webTalk" ? {} : asked++ ? renewal() : { ok: true }), stored: { rec: { id: SID, startedAt: 1 } } });
  const { ring } = await w.call.referee({ type: "ring", key: "web", next: "voicemail", secs: 30 });
  Object.assign(w.call, { web: true, calling: { id: SID, round: ring.round } });
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.now() });
  await joinOwner(w.call, by, ring.round);
  let s = 0;
  while (!w.call.gone && s < most) { w.call.frameAt = w.call.ownerFrameAt = Date.now(); mock.timers.tick(1000); s++; await settle(); }
  mock.timers.reset();
  clearInterval(w.call.joined);
  return s;
};
s = await talks(async () => ({ ok: true }));
ok("order: a website call you're on goes on while the hold is renewed", s === 120 && !!w.call.owner, s);
s = await talks(async () => { throw new Error("down"); });
ok("order: it ends before a hold that can't be renewed lapses", s > 40 && s < 55, s);
for (const [who, session, over] of [["this device", 7, true], ["every device", undefined, true], ["another device", 8, false]]) {
  s = await talks(async () => ({ ok: true }), "screen:7", 5);
  const his = w.call.owner;
  await w.call.signedOut(session);
  ok(`order: signing out ${who} ${over ? "ends" : "doesn't end"} the website call it is on`, !!w.call.gone === over && his.closed === over, w.call.gone);
}
s = await talks(async () => ({ other: true, why: "On another." }));
ok("order: it ends at once if another call holds you", s <= 11, s);

console.error = quiet;
console.log(fails ? `\n${fails} failed` : "\nAll passed");
process.exit(fails ? 1 : 0);
