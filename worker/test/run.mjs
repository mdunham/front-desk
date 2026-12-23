// Plays pretend Twilio, Gemini and Resend against the real program. No accounts or money needed.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createHmac, randomBytes } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { signInTests } from "./signin.mjs";
import { inboxTests } from "./inbox.mjs";
import { searchTests } from "./search.mjs";
import { reminderTests } from "./reminders.mjs";
import { lineTests } from "./line.mjs";
import { callbackTests } from "./callback.mjs";
import { setupTests, builtInCall } from "./setup.mjs";
import { matchingTests, explainTests, rulesTests } from "./rules.mjs";
import { usageTests } from "./usage.mjs";
import { describeTests } from "./describe.mjs";
import { topicsTests } from "./topics.mjs";
import { talkTests } from "./talk.mjs";
import { collectRuleTests, collectTests } from "./collect.mjs";
import { refereeRuleTests, refereeTests } from "./referee.mjs";
import { textTests } from "./texts.mjs";
import { sendTests } from "./send.mjs";
import { noteTests } from "./notes.mjs";
import { liveTests } from "./live.mjs";
import { takeOverTests } from "./takeover.mjs";
import { handOffTests, handOffMarkTests } from "./handoff.mjs";
import { webCallTests } from "./webcall.mjs";
import { chatTests } from "./chat.mjs";
const TOKEN = "test-token", PORT = 8799, BASE = `http://127.0.0.1:${PORT}`, emails = [];
let script = "ok", fails = 0, seen = {}, usage = null, refused = 0;
const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : x); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const placed = []; let twilio = 201; // what pretend Twilio's REST API was asked, and how it answers
const writer = { asked: [], status: 200, reply: {} }; // the pretend text model
const bill = { asked: [], balance: null, month: null }; // pretend Twilio's balance and usage
const mock = createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { if (q.url.startsWith("/text/")) { writer.asked.push({ url: q.url, key: q.headers["x-goog-api-key"], body: JSON.parse(b) }); return r.writeHead(writer.status).end(JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof writer.reply === "string" ? writer.reply : JSON.stringify(writer.reply) }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } })); } if (/\/(Messages|Calls(\/CA[0-9a-f]{32})?)\.json$/.test(q.url)) { placed.push({ url: q.url, auth: q.headers.authorization, form: Object.fromEntries(new URLSearchParams(b)) }); return r.writeHead(twilio).end("{}"); } const owed = q.url.includes("/Balance.json") ? "balance" : q.url.includes("/Usage/") ? "month" : null; if (owed) { bill.asked.push({ url: q.url, auth: q.headers.authorization }); return r.writeHead(bill[owed] ? 200 : 500).end(JSON.stringify(bill[owed])); } if (q.url.startsWith("/voices/")) return r.end("0123456789"); if (script === "nomail") return r.writeHead(500).end(); emails.push(JSON.parse(b)); r.end("{}"); }); });
const wss = new WebSocketServer({ noServer: true });
mock.on("upgrade", (q, s, h) => script === "down" ? s.end("HTTP/1.1 503 no\r\n\r\n") : setTimeout(() => wss.handleUpgrade(q, s, h, (w) => {
  seen = { url: q.url, audio: 0, msgs: [], texts: [] };
  seen.ws = w;
  const say = (o) => w.send(Buffer.from(JSON.stringify(o))); // binary frames, like the real service
  const tone = Int16Array.from({ length: 24000 }, (_, i) => 9000 * Math.sin((2 * Math.PI * 440 * i) / 24000));
  const speak = (t) => { say({ serverContent: { outputTranscription: { text: t } } }); for (let i = 0; i < 10; i++) say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.from(tone.buffer, i * 4800, 4800).toString("base64") } }] } } }); };
  w.on("message", async (d) => {
    const m = JSON.parse(d); seen.msgs.push(m);
    if (m.setup && m.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === "no-such-voice") { refused++; return w.close(1007, "bad voice"); }
    if (m.setup && script === "quota") return w.close(1011, "You exceeded your current quota, please check your plan and billing details.");
    if (m.setup) { seen.setup = m.setup; if (script !== "mute") say({ setupComplete: {} }); }
    if (m.realtimeInput?.text) { seen.first ??= m.realtimeInput.text; seen.texts.push(m.realtimeInput.text); if (!["stall", "cut"].includes(script) || seen.texts.length === 1) { speak("Hi there."); if (usage && seen.texts.length === 1) say({ usageMetadata: usage }); } }
    if (m.realtimeInput?.audio) {
      seen.audio++; seen.mime = m.realtimeInput.audio.mimeType;
      if (seen.audio === 5 && script === "topic") { // tags the call after finishing its turn, then says nothing
        await wait(1500);
        say({ serverContent: { turnComplete: true } });
        return say({ toolCall: { functionCalls: ["phone assistants", "Pizza", "Old work"].map((topic, i) => ({ id: `t${i}`, name: "set_topic", args: { topic } })) } });
      }
      if (seen.audio === 5 && script !== "hold") { // "hold": the test sends what the voice hears itself
        if (script === "slow") await wait(700);
        if (script === "stall" || script === "nudge") await wait(1500); // the caller speaks after the greeting
        say({ serverContent: { inputTranscription: { text: "My name is Joe <b>" } } });
        if (script === "cut") { say({ serverContent: { interrupted: true } }); return say({ serverContent: { turnComplete: true } }); } // talked over us, then nothing
        if (script === "lag") return say({ serverContent: { turnComplete: true } }); // the words trailed the reply
        if (script === "transfer") return say({ toolCall: { functionCalls: [{ id: "1", name: "transfer_to_owner", args: {} }] } });
        if (script === "drop") return w.close(1011, "boom");
        if (script === "stall" || script === "nudge") return; // heard the caller, then never answers
        say({ serverContent: { interrupted: true } });
        if (script === "urgent") say({ serverContent: { inputTranscription: { text: " six two oh five five five oh one four two" } } });
        say({ toolCall: { functionCalls: [{ id: "1", name: "save_message", args: { name: "Joe Blow", reason: "Wants a phone assistant", callback: "620-555-0100", urgent: script === "urgent", answers: [{ number: 2, answer: "Missed estimate calls" }, { number: 9, answer: "No such question" }, { number: 1, answer: " " }] } }] } });
      }
    }
    if (m.toolResponse?.functionResponses[0].name === "save_message") { speak("Bye."); say({ toolCall: { functionCalls: [{ id: "2", name: "end_call", args: {} }] } }); }
  });
}), script === "late" ? 1500 : 0));
await new Promise((r) => mock.listen(9133, r));
const V = { TWILIO_AUTH_TOKEN: TOKEN, GEMINI_API_KEY: "k", OWNER_CELL: "+16205550123", OWNER_EMAIL: "me@example.com", RESEND_API_KEY: "r", RESEND_URL: "http://127.0.0.1:9133/emails", GEMINI_URL: "http://127.0.0.1:9133/live", MAX_CALLS_PER_DAY: "19", WEB_CALLS_PER_DAY: "30", CHAT_QUIET_MS: "1500", RING_ME_SECONDS: "18", TWILIO_ACCOUNT_SID: "ACtest", TWILIO_API_KEY_SID: "SKtest", TWILIO_API_KEY_SECRET: "made-up", TWILIO_URL: "http://127.0.0.1:9133", TEXTING: "on", VOICES_URL: "http://127.0.0.1:9133/voices", GEMINI_TEXT_URL: "http://127.0.0.1:9133/text" };
let log = "";
const quiet = { env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" }, encoding: "utf8" };
const d1 = (dir, ...a) => spawnSync("npx", ["wrangler", "d1", ...a, "--local", "--persist-to", dir], quiet).stdout;
const migrate = (dir) => d1(dir, "migrations", "apply", "DB");
const rows = (dir, sql) => { const o = d1(dir, "execute", "DB", "--json", "--command", sql); try { return JSON.parse(o.slice(o.indexOf("[\n")))[0].results; } catch { throw new Error("query: " + o); } };
async function serve(port, vars, dir) {
  const srv = spawn("npx", ["wrangler", "dev", "--port", port, "--ip", "127.0.0.1", "--inspector-port", port + 1000, "--persist-to", dir, ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])], { ...quiet, detached: true });
  srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}`); break; } catch { await wait(500); } }
  return srv;
}
const DIR = `/tmp/fd-${PORT}-${Date.now()}`, DIR2 = DIR + "-late";
migrate(DIR);
const srv = await serve(PORT, V, DIR), sids = {};
const post = async (path, p, sign = true, base = BASE) => {
  const sig = createHmac("sha1", TOKEN).update(base + path + Object.keys(p).sort().map((k) => k + p[k]).join("")).digest("base64");
  const r = await fetch(base + path, { method: "POST", body: new URLSearchParams(p), headers: { "x-twilio-signature": sign ? sig : "bad" } });
  return { status: r.status, text: await r.text() };
};
const mk = () => ({ CallSid: "CA" + randomBytes(16).toString("hex"), From: "+16205550111", To: "+16205550999" });
const dtmf = (digit) => JSON.stringify({ event: "dtmf", streamSid: "MZ1", dtmf: { track: "inbound_track", digit } });
async function call(kind, { hangup, key, keyOnMark } = {}) {
  script = kind; const p = mk(), v = await post("/ai", { ...p, DialCallStatus: "no-answer" }), url = v.text.match(/url="([^"]+)"/)[1];
  if (kind === "warm" || kind === "down") await wait(600);
  const w = new WebSocket(url), got = { media: 0, bytes: 0, clear: 0 }, t0 = Date.now();
  await new Promise((r, j) => { w.on("open", r); w.on("error", j); });
  w.send(JSON.stringify({ event: "connected" }));
  w.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", callSid: p.CallSid, customParameters: { from: p.From } } }));
  let n = 0; const tick = setInterval(() => w.readyState === 1 && w.send(JSON.stringify({ event: "media", media: { track: "inbound", payload: Buffer.alloc(160, kind === "slow" && n++ < 9 ? 0x20 : 0xff).toString("base64") } })), 20);
  w.on("message", (d) => { const m = JSON.parse(d); if (m.event === "media") { got.first ??= Date.now() - t0; got.media++; got.bytes += Buffer.from(m.media.payload, "base64").length; got.sid = m.streamSid; } if (m.event === "clear") got.clear++; if (m.event === "mark") w.send(keyOnMark ? dtmf(keyOnMark) : JSON.stringify({ event: "mark", mark: m.mark })); });
  if (key) setTimeout(() => w.send(dtmf(key)), 900);
  if (hangup) setTimeout(() => { w.send(JSON.stringify({ event: "stop", streamSid: "MZ1" })); w.close(); }, hangup === true ? 900 : hangup);
  const guard = setTimeout(() => w.terminate(), 15000);
  await new Promise((r) => w.on("close", r)); clearTimeout(guard); clearInterval(tick); got.ms = Date.now() - t0;
  const after = await post("/after", p); await wait(400);
  return { got, after: after.text, url, p };
}
try {
  matchingTests(ok);
  explainTests(ok);
  collectRuleTests(ok);
  refereeRuleTests(ok);
  await handOffMarkTests(ok);
  ok("unsigned request refused", (await post("/voice", mk(), false)).status === 403);
  ok("made-up audio link refused", await new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}/media/CA${"a".repeat(32)}/${"b".repeat(40)}`); w.on("open", () => r(false)); w.on("error", () => r(true)); }));
  let q = mk(), v = await post("/voice", q); sids.ring = q.CallSid;
  ok("rings your cell first, about 18 seconds", /<Dial timeout="13" callerId="\+16205550999" action="\/ai"><Number url="\/screen\?c=CA/.test(v.text), v.text);
  v = await post(`/screen?c=${q.CallSid}`, mk()); ok("asks you to press 1 or 2", /Press 1 to take it, or 2/.test(v.text), v.text);
  await post(`/screened?c=${q.CallSid}`, { ...mk(), Digits: "1" }); v = await post("/ai", { ...q, DialCallStatus: "completed", DialCallDuration: "42" });
  sids.owner = q.CallSid;
  ok("press 1: you talk, assistant stays out", /<Hangup/.test(v.text) && !/Stream/.test(v.text), v.text);
  q = mk(); await post(`/screened?c=${q.CallSid}`, { ...mk(), Digits: "2" }); v = await post("/ai", { ...q, DialCallStatus: "completed" });
  ok("press 2: assistant takes it", /<Stream/.test(v.text), v.text);
  let c = await call("urgent"); sids.message = c.p.CallSid;
  ok("greets first", /exactly: "Hi, thanks for calling/.test(seen.first), seen.first);
  ok("setup names model and tools", seen.setup.model === "models/gemini-live-1" && seen.setup.tools[0].functionDeclarations.length === 3);
  ok("caller audio sent at 16 kHz", seen.mime === "audio/pcm;rate=16000" && seen.audio >= 5);
  ok("two seconds of speech arrive as two seconds", Math.abs(c.got.bytes - 16000) < 40, c.got.bytes);
  ok("stops talking when interrupted", c.got.clear === 1);
  ok("hangs up after goodbye", /<Hangup\/>/.test(c.after) && !/Dial/.test(c.after), c.after);
  ok("emails the message", emails.at(-1)?.subject === "URGENT: Message from Joe Blow" && /Call back: 620-555-0100/.test(emails.at(-1).text) && /Assistant: Hi there/.test(emails.at(-1).text), JSON.stringify(emails.at(-1)));
  ok("answers go in the email under their question", /What would you most like off your plate\?\n  Missed estimate calls/.test(emails.at(-1).text) && !/No such question|what kind is it/.test(emails.at(-1).text), emails.at(-1).text);
  ok("asks the built-in questions, in order", /1\. If you have a business, what kind is it\?\n2\. What would/.test(seen.setup.systemInstruction.parts[0].text));
  ok("small audio chunks and a set pause", seen.setup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs === 500 && Buffer.from(seen.msgs.find((m) => m.realtimeInput?.audio).realtimeInput.audio.data, "base64").length === 1280);
  c = await call("warm"); ok("greeting is waiting when the line opens", c.got.first < 120 && Math.abs(c.got.bytes - 16000) < 40, `${c.got.first}ms ${c.got.bytes}`);
  c = await call("slow"); const g = emails.at(-1).text.match(/Reply delay: ([\d.]+)s typical/); ok("measures reply delay", g && +g[1] >= 0.6 && +g[1] <= 1.3, emails.at(-1).text);
  c = await call("transfer"); sids.transfer = c.p.CallSid; ok("asks for a person: rings your cell", /Connecting you now.*<Dial[^>]*><Number[^>]*>\+16205550123/.test(c.after), c.after);
  c = await call("ok", { keyOnMark: "0" }); ok("presses 0 during the goodbye: rings your cell", /Connecting you now.*<Dial/.test(c.after), c.after);
  c = await call("lag", { key: "0", hangup: 3000 }); ok("presses 0: rings your cell at once", /Connecting you now.*<Dial[^>]*><Number[^>]*>\+16205550123/.test(c.after) && c.got.ms < 2500, c.got.ms + c.after);
  ok("presses 0: the email says why", /asked for you, so it rang your cell/.test(emails.at(-1).text), emails.at(-1).text);
  c = await call("lag", { key: "5", hangup: 1800 }); ok("other keys are ignored", /<Hangup\/>/.test(c.after) && !/Dial/.test(c.after) && c.got.ms > 1600, c.got.ms + c.after);
  c = await call("down"); ok("voice service down: rings your cell", /<Dial/.test(c.after) && c.got.ms < 3000, c.got.ms + c.after);
  c = await call("drop"); ok("voice drops mid-call: rings your cell", /<Dial/.test(c.after), c.after);
  c = await call("mute"); ok("voice silent 8 seconds: rings your cell", /<Dial/.test(c.after) && c.got.ms > 7000 && c.got.ms < 10000, c.got.ms);
  const n = emails.length; c = await call("ok", { hangup: true }); await wait(300); ok("caller hangs up: one email", emails.length === n + 1, emails.length - n);
  c = await call("stall"); ok("voice stops answering mid-call: rings your cell", /<Dial/.test(c.after) && c.got.ms < 14500, c.got.ms + c.after);
  c = await call("nudge", { hangup: 11000 }); ok("slow answer gets a nudge, call carries on", seen.texts.length === 2 && c.got.bytes > 12000 && /<Hangup/.test(c.after), `${seen.texts.length} ${c.got.bytes} ${c.after}`);
  c = await call("lag", { hangup: 10000 }); ok("words that trail the reply don't trigger a nudge", seen.texts.length === 1, seen.texts.length);
  c = await call("cut"); ok("caller interrupts and the voice goes quiet: rings your cell", /<Dial/.test(c.after) && c.got.ms < 14500, c.got.ms + c.after);
  c = await call("late", { hangup: 300 }); await wait(2000); ok("late voice connection is closed, not started", seen.ws?.readyState > 1 && !seen.setup, `${seen.ws?.readyState} ${!!seen.setup}`);
  ok("forwarding loop goes to voicemail", /<Record/.test((await post("/voice", { ...mk(), From: "+16205550999" })).text));
  ok("no answer on your cell: voicemail", /<Record/.test((await post("/dialed", { ...mk(), DialCallStatus: "no-answer" })).text));
  q = mk(); await post("/voice", q); sids.missed = q.CallSid; await post("/voice", q); // Twilio may ask twice
  await post("/dialed", { ...mk(), CallSid: sids.transfer, DialCallStatus: "no-answer" });
  q = { ...mk(), From: "+266696687" }; sids.voicemail = q.CallSid; await post("/dialed", { ...q, DialCallStatus: "no-answer" });
  await post("/recorded", { ...q, RecordingUrl: "https://api.twilio.com/x", RecordingDuration: "7" }); ok("voicemail emailed", /Voicemail from/.test(emails.at(-1).subject));
  let last; for (let i = 0; i < 5; i++) last = await post("/ai", mk());
  ok("daily limit reached while your cell rang: voicemail, not a second round of ringing", /<Record/.test(last.text) && !/<Stream/.test(last.text), last.text);
  const { RESEND_API_KEY, ...noEmail } = V, bare = await serve(PORT + 1, { ...noEmail, SAVE_RETRY_MS: "3000" }, DIR2);
  log = ""; await post("/recorded", { ...mk(), RecordingUrl: "x" }, true, `http://127.0.0.1:${PORT + 1}`); await wait(500);
  ok("email not set up: caller's number stays out of the logs", /email not set up/.test(log) && !log.includes("6205550111"), log.slice(-600));
  // This copy has no tables yet, as if the database were down.
  q = mk(); const t0 = Date.now(); v = await post("/voice", q, true, `http://127.0.0.1:${PORT + 1}`);
  ok("database down: the call still rings, at once", /<Dial/.test(v.text) && Date.now() - t0 < 1500, `${Date.now() - t0}ms ${v.text}`);
  await builtInCall({ ok, post: (path, p) => post(path, p, true, `http://127.0.0.1:${PORT + 1}`), mk, seen: () => seen });
  migrate(DIR2); let late = [];
  for (let i = 0; i < 10 && !late.length; i++) { await wait(1500); late = rows(DIR2, `SELECT outcome FROM calls WHERE id = '${q.CallSid}'`); }
  ok("database back: the call is saved then", late[0]?.outcome === "missed", JSON.stringify(late));
  try { process.kill(-bare.pid); } catch {}

  const all = Object.fromEntries(rows(DIR, "SELECT * FROM calls").map((x) => [x.id, x])), got = (k) => all[sids[k]] || {}, is = (n, c, x) => ok(n, c, JSON.stringify(x));
  is("saved: nobody took it, so it's missed, once", got("missed").outcome === "missed" && got("missed").person_id && got("missed").started_at > 1e12, got("missed"));
  is("saved: you took it, with the time", got("owner").outcome === "owner" && got("owner").owner_seconds === 42 && got("owner").ended_at, got("owner"));
  is("saved: the assistant took it", got("message").outcome === "assistant" && got("message").assistant_ended === "done" && got("message").ended_at, got("message"));
  is("saved: asked for you and nobody answered, so it's missed", got("transfer").outcome === "missed" && got("transfer").assistant_ended === "transfer", got("transfer"));
  is("saved: voicemail, and a withheld number has no person", got("voicemail").outcome === "voicemail" && got("voicemail").person_id === null, got("voicemail"));
  let t = rows(DIR, `SELECT * FROM messages WHERE call_id IN ('${sids.message}', '${sids.voicemail}') ORDER BY kind`);
  is("saved: one message and one voicemail", t.length === 2 && t[0].name === "Joe Blow" && t[0].callback === "620-555-0100" && t[0].urgent === 1 && t[1].recording_url === "https://api.twilio.com/x" && t[1].seconds === 7, t);
  is("saved: the answer, under its question", JSON.stringify(JSON.parse(t[0].answers)) === JSON.stringify([{ question: "What would you most like off your plate?", answer: "Missed estimate calls" }]) && t[1].answers === null, t);
  t = rows(DIR, `SELECT body FROM search_docs WHERE source = 'message' AND ref = '${sids.message}:0'`);
  is("saved: search finds the answer", t[0]?.body.includes("Missed estimate calls"), t);
  t = rows(DIR, `SELECT who, text FROM transcript_lines WHERE call_id = '${sids.message}' ORDER BY n`);
  is("saved: the transcript in order", t.length === 3 && t[0].who === "Assistant" && t[1].text.startsWith("My name is Joe <b>") && t[2].text === "Bye.", t);
  t = rows(DIR, `SELECT digits FROM search_docs WHERE call_id = '${sids.message}' AND digits LIKE '%6205550142%'`);
  is("saved: a number read out loud is searchable as digits", t.length === 1, t);
  t = rows(DIR, "SELECT count(*) AS n, count(DISTINCT number) AS d FROM people");
  is("saved: one person per number", t[0].n === 1 && t[0].d === 1, t);
  t = rows(DIR, `SELECT kind, amount FROM usage WHERE call_id IN ('${sids.owner}', '${sids.message}', '${sids.voicemail}') ORDER BY kind`);
  is("saved: usage for each kind", t.length === 3 && t[1].amount === 42 && t[2].amount === 7, t);
  await signInTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), mail: (on) => (script = on ? "ok" : "nomail"), logs: () => log });
  rows(DIR, `UPDATE transcript_lines SET at = at - 366 * 86400000 WHERE call_id = '${sids.message}'`);
  await fetch(BASE + "/cdn-cgi/handler/scheduled"); await wait(500);
  t = rows(DIR, `SELECT (SELECT count(*) FROM transcript_lines WHERE call_id = '${sids.message}') AS old, (SELECT count(*) FROM transcript_lines) AS kept, (SELECT count(*) FROM messages WHERE call_id = '${sids.message}') AS message`);
  is("transcripts older than a year are deleted, messages stay", t[0].old === 0 && t[0].kept > 0 && t[0].message === 1, t);
  t = rows(DIR, "SELECT (SELECT count(*) FROM sign_in_codes) AS codes, (SELECT count(*) FROM sessions) AS sessions");
  is("old sign-in codes and unused sessions are deleted", t[0].codes === 0 && t[0].sessions === 1, t);
  await inboxTests({ BASE, ok, emails, sql: (q) => rows(DIR, q) });
  await searchTests({ BASE, ok, emails, sql: (q) => rows(DIR, q) });
  await reminderTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), mail: (on) => (script = on ? "ok" : "nomail") });
  await lineTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, mk, call, usage: (u) => (usage = u) });
  await callbackTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, mk, placed, twilio: (s) => (twilio = s) });
  await setupTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, mk, seen: () => seen, refused: () => refused });
  await rulesTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, mk, seen: () => seen });
  await describeTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), writer });
  await usageTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), call, writer, bill });
  await talkTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), seen: () => seen, script: (s) => (script = s), refused: () => refused });
  await topicsTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, mk, call, seen: () => seen });
  await refereeTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, mk, placed, twilio: (s) => (twilio = s) });
  await textTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post });
  await sendTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, placed, twilio: (s) => (twilio = s) });
  await noteTests({ BASE, ok, sql: (q) => rows(DIR, q) });
  await liveTests({ BASE, ok, sql: (q) => rows(DIR, q), post, mk, hold: () => (script = "hold"), seen: () => seen });
  await takeOverTests({ BASE, ok, sql: (q) => rows(DIR, q), post, mk, placed, twilio: (s) => (twilio = s), hold: () => (script = "hold") });
  await handOffTests({ BASE, ok, sql: (q) => rows(DIR, q), post, mk, placed, twilio: (s) => (twilio = s), hold: () => (script = "hold"), seen: () => seen });
  await webCallTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), seen: () => seen, script: (s) => (script = s) });
  await chatTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), writer, seen: () => seen, script: (s) => (script = s) });
  await collectTests({ BASE, ok, emails, sql: (q) => rows(DIR, q), post, mk, seen: () => seen, hold: () => (script = "hold") });
} catch (e) { fails++; console.log("FAIL crashed", e, log.slice(-2500)); }
try { process.kill(-srv.pid); } catch {}
console.log(fails ? `\n${fails} failed\n${log.slice(-1500)}` : "\nAll passed"); process.exit(fails ? 1 : 0);
