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
let voices = 0;
globalThis.fetch = async () => { voices++; return { status: 101, webSocket: socket() }; };

const TOKEN = "test-token", SID = "CA" + "1".repeat(32), FROM = "+16205550111";
function world({ claim = async () => ({ minutes: 6 }), stored = {}, settled = async () => ({}) } = {}) {
  const kept = new Map(Object.entries(stored)), env = { TWILIO_AUTH_TOKEN: TOKEN, MAX_MINUTES: "6", OWNER_CELL: "+16205550123", VOICE: "v", GEMINI_MODEL: "m", GEMINI_API_KEY: "k", GEMINI_URL: "http://voice.test" };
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
  return { call, kept, post, answer };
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

// The rule couldn't be kept when the call came in, and is only found once the call has started.
w = world();
let found;
w.call.setup = () => new Promise((r) => (found = r));
s = await lasts(w, async (w) => { await w.call.warm(FROM, 6); setTimeout(() => found({ ...PLAN, minutes: 3 }), 20e3); });
ok("order: a rule found late still shortens the call", s === 210, s);

// Matthew is on a website call, and his hold on being on one call at a time can't be renewed. It lapses after 60
// seconds, and then he could answer another visitor, so this call has to be over by then.
const talks = async (renewal) => {
  let asked = 0;
  w = world({ settled: async (method) => (method !== "webTalk" ? {} : asked++ ? renewal() : { ok: true }), stored: { rec: { id: SID, startedAt: 1 } } });
  const { ring } = await w.call.referee({ type: "ring", key: "web", next: "voicemail", secs: 30 });
  Object.assign(w.call, { web: true, calling: { id: SID, round: ring.round } });
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.now() });
  await joinOwner(w.call, "laptop", ring.round);
  let s = 0;
  while (!w.call.gone && s < 120) { w.call.frameAt = w.call.ownerFrameAt = Date.now(); mock.timers.tick(1000); s++; await settle(); }
  mock.timers.reset();
  clearInterval(w.call.joined);
  return s;
};
s = await talks(async () => ({ ok: true }));
ok("order: a website call you're on goes on while the hold is renewed", s === 120 && !!w.call.owner, s);
s = await talks(async () => { throw new Error("down"); });
ok("order: it ends before a hold that can't be renewed lapses", s > 40 && s < 55, s);
s = await talks(async () => ({ other: true, why: "On another." }));
ok("order: it ends at once if another call holds you", s <= 11, s);

console.error = quiet;
console.log(fails ? `\n${fails} failed` : "\nAll passed");
process.exit(fails ? 1 : 0);
