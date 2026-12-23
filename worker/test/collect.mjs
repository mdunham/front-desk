// Collect-style calls. Run by run.mjs.
import { WebSocket } from "ws";
import { planFor } from "../src/setup.js";
import { validRules } from "../src/rules.js";
import { says, isCollect } from "../src/collect.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 9000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(50)) if (f()) return true; return false; };
const FAMILY = "+16205550150", STRANGER = "+16205550151";
const RECORDING = "You have a collect call. To accept, press one.";
const accept = { key: "1", words: "to accept", perDay: 2, perMonth: 5 };
const rule = (more, then) => ({ name: "Family", who: { numbers: [FAMILY] }, then: { accept, ...then }, ...more });

export function collectRuleTests(ok) {
  const fits = (r) => validRules([r], {});
  ok("collect: only exact numbers can have accepting", fits(rule()) && ![{ group: "Family" }, { kind: "first" }, { kind: "withheld" }].some((who) => fits(rule({ who }))));
  ok("collect: the assistant has to answer them", !fits(rule({}, { answer: "ring" })) && !fits(rule({}, { answer: "voicemail" })));
  ok("collect: the key, words and limits are checked", [{ key: "12" }, { key: "a" }, { words: "..." }, { perDay: 6 }, { perDay: 0 }, { perMonth: 32 }, { more: 1 }].every((bad) => !fits(rule({}, { accept: { ...accept, ...bad } }))));
  ok("collect: words match however they're written down", says("To  ACCEPT, press one.", "to accept press 1") && !says("into acceptance", "to accept") && isCollect(RECORDING) && !isCollect("I'd like to collect a call back, press on"));
  const plan = planFor({}, { id: 1, data: { rules: [rule()] } }, { from: FAMILY });
  ok("collect: the plan puts the assistant first", plan.answer === "assistant" && plan.accept.key === "1" && /Never agree to accept charges/.test(plan.instructions));
}

export async function collectTests({ BASE, ok, emails, sql, post, mk, seen, hold }) {
  const jar = {}, x = JSON.stringify;
  const go = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.209", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  for (const [name, value] of [["off", false], ["monthlyLimit", 100], ["callsPerDay", 100]]) await go("PUT", "/api/line", { name, value });
  const saved = await go("PUT", "/api/setup/draft", { data: { rules: [rule()] }, base: (await go("GET", "/api/setup")).draft?.id ?? null });
  const live = await go("POST", "/api/setup/publish", { draft: saved.draft?.id });
  ok("collect: the rule is published", live.status === 200 && live.live.data.rules[0].then.accept.key === "1", x(live));
  const called = (sid) => sql(`SELECT collect, outcome, assistant_ended FROM calls WHERE id = '${sid}'`)[0] || {};

  // One call on the live audio. What the voice "hears" and says is sent by the test.
  async function ring(from) {
    hold();
    const q = { ...mk(), From: from };
    let v = await post("/voice", q);
    if (/<Dial/.test(v.text)) v = await post("/ai", { ...q, DialCallStatus: "no-answer" }); // nobody listed them, so the cell rang first
    const url = v.text.match(/url="([^"]+)"/)?.[1];
    const w = new WebSocket(url), c = { q, v: v.text, w, got: [], closed: false };
    c.sent = (event) => c.got.filter((m) => m.event === event);
    w.on("message", (d) => c.got.push(JSON.parse(d)));
    w.on("close", () => (c.closed = true));
    await new Promise((r, j) => { w.on("open", r); w.on("error", j); });
    const before = seen().ws;
    w.send(x({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", customParameters: { from } } }));
    await until(() => seen().setup && seen().ws, 3000);
    await wait(500);
    c.voice = seen();
    c.say = (o) => c.voice.ws.send(x(o));
    c.hears = (text) => c.say({ serverContent: { inputTranscription: { text } } });
    c.talks = () => c.say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.alloc(4800).toString("base64") } }] } } });
    c.noise = () => { const t = setInterval(() => w.readyState === 1 && w.send(x({ event: "media", media: { track: "inbound", payload: Buffer.alloc(160, 0x20).toString("base64") } })), 20); return () => clearInterval(t); };
    c.tones = () => c.sent("dtmf").map((m) => m.dtmf.digits).join("");
    c.echo = () => w.send(x({ event: "mark", mark: { name: "pressed" } }));
    c.end = async () => { if (w.readyState === 1) w.send(x({ event: "stop" })); w.close(); await until(() => c.closed); await wait(500); return (await post("/after", q)).text; };
    return c;
  }

  // A recording that keeps talking for longer than the 8 seconds a silent voice is normally allowed.
  let c = await ring(FAMILY), stop = c.noise();
  ok("collect: no ringing first, and no greeting while it listens", /<Stream/.test(c.v) && !/<Dial/.test(c.v) && !c.voice.texts.length, c.v + x(c.voice.texts));
  c.talks(); c.say({ toolCall: { functionCalls: [{ id: "9", name: "transfer_to_owner", args: {} }] } }); c.say({ serverContent: { turnComplete: true } });
  await wait(8500);
  ok("collect: nothing the assistant says or does gets through while listening", !c.closed && !c.sent("media").length && !c.sent("mark").length, x(c.got.map((m) => m.event)));
  c.hears("You have a collect call. To acc"); await wait(200);
  ok("collect: not before the words are all there", !c.tones());
  c.hears("ept, press one."); await until(() => c.tones());
  c.hears(" To accept, press one."); c.say({ serverContent: { interrupted: true } }); await wait(500); stop();
  ok("collect: the key is pressed once, and an interruption doesn't clear it or press again", c.tones() === "1" && !c.sent("clear").length && c.sent("mark").length === 1, x(c.got));
  ok("collect: the greeting waits for the tone to finish", !c.voice.texts.length);
  c.echo(); await until(() => c.sent("media").length);
  ok("collect: then the person is greeted", /Greet the person on the line now, with exactly: "Hi, thanks/.test(c.voice.texts[0]) && c.sent("media").length > 0, x(c.voice.texts));
  let after = await c.end();
  ok("collect: saved and shown as accepted", called(c.q.CallSid).collect === "accepted" && called(c.q.CallSid).outcome === "assistant" && /<Hangup/.test(after), x(called(c.q.CallSid)));

  // Quiet: an ordinary call from a listed number. Words after the greeting press nothing.
  c = await ring(FAMILY);
  ok("collect: a quiet line is greeted after about 4 seconds", await until(() => c.voice.texts.length === 1, 7000), x(c.voice.texts));
  c.hears(RECORDING); await wait(800);
  ok("collect: and once greeted, no key is pressed", !c.tones() && !c.closed, x(c.got.map((m) => m.event)));
  await c.end();

  // Someone on a listed number who asks for Matthew before the greeting still gets him.
  c = await ring(FAMILY);
  c.hears("Can I talk to Matthew?"); c.say({ toolCall: { functionCalls: [{ id: "8", name: "transfer_to_owner", args: {} }] } }); c.say({ serverContent: { turnComplete: true } });
  await until(() => c.closed, 7000);
  ok("collect: asking for Matthew while it listens rings him once the line goes quiet", c.closed && !c.tones() && !c.voice.texts.length && /<Dial/.test(await c.end()), x(c.got.map((m) => m.event)));

  // A number nobody listed.
  c = await ring(STRANGER);
  c.hears("Please press one for me."); await wait(600);
  ok("collect: a caller asking for a key press gets none", !c.tones() && !c.closed, x(c.got.map((m) => m.event)));
  c.hears(" " + RECORDING); await until(() => c.closed);
  after = await c.end();
  ok("collect: from an unlisted number it stops talking and takes voicemail, offering 0", !c.tones() && c.sent("clear").length === 1 && /Press 0 to try Matthew/.test(after) && /<Record/.test(after), x(c.got.map((m) => m.event)) + after);
  ok("collect: saved and emailed as not accepted", called(c.q.CallSid).collect === "refused" && called(c.q.CallSid).assistant_ended === "done" && emails.some((e) => e.subject === `Collect call, not accepted, from ${STRANGER}`), x(called(c.q.CallSid)));

  // One accepted today already, and the most is 2. Two calls at once can't both be accepted.
  const [a, b] = [await ring(FAMILY), await ring(FAMILY)];
  a.hears(RECORDING); b.hears(RECORDING);
  await until(() => (a.tones() && b.closed) || (b.tones() && a.closed));
  const [won, lost] = a.tones() ? [a, b] : [b, a];
  ok("collect: two calls at once can't pass the limit", won.tones() === "1" && !lost.tones() && lost.closed, x([a.tones(), b.tones()]));
  after = await lost.end(); await won.end();
  ok("collect: over the limit goes to voicemail", /<Record/.test(after) && called(lost.q.CallSid).collect === "limit", after + x(called(lost.q.CallSid)));

  c = await ring(FAMILY); c.w.send(x({ event: "dtmf", streamSid: "MZ1", dtmf: { digit: "0" } })); await until(() => c.closed);
  ok("collect: pressing 0 while it listens still rings Matthew", /<Dial/.test(await c.end()) && !c.tones());

  const empty = await go("PUT", "/api/setup/draft", { data: {}, base: (await go("GET", "/api/setup")).draft?.id ?? null });
  await go("POST", "/api/setup/publish", { draft: empty.draft?.id });
}
