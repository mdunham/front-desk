// Checks pretend Twilio itself: starts "npm run call" with a stand-in voice, and plays the part of its page.
import { spawn } from "node:child_process";
import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "node:http";
import { parse, sign, Call } from "../pretend-twilio/call.mjs";
let fails = 0, voice, m;
const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : x); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 12000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(20)) if (f()) return true; return false; };

// Twilio's own worked example: twilio.com/docs/usage/security
ok("signs like Twilio's documented example", sign("12345", "https://example.com/myapp.php?foo=1&bar=2", { CallSid: "CA1234567890ABCDE", Caller: "+14158675310", Digits: "1234", From: "+14158675310", To: "+18005551212" }) === "L/OH5YylLD5NRKLltdqwSvS0BnU=");
ok("reads TwiML", (([d]) => d.name === "Dial" && d.kids[0].text === "+1 & 2" && d.attrs.action === "/a?x=1&y='")(parse(`<?xml version="1.0"?><Response><Dial action="/a?x=1&amp;y=&#39;"><Number>+1 &#38; 2</Number></Dial></Response>`)));
let bad; try { parse("<Response><Say>hi</Response>"); } catch (e) { bad = e.message; } ok("refuses broken TwiML", /12100/.test(bad));

// A key pressed by the Worker reaches the caller, in order, and only in the form Twilio accepts.
{
  const line = new WebSocketServer({ port: 9144 }).on("connection", (w) => w.on("message", (d) => {
    const x = JSON.parse(d);
    if (x.event !== "start") return;
    const to = (o) => w.send(JSON.stringify({ streamSid: x.streamSid, ...o }));
    to({ event: "dtmf", dtmf: { digit: "9" } }); to({ event: "dtmf", dtmf: { digits: "1" } }); to({ event: "mark", mark: { name: "pressed" } });
    w.on("message", (e) => JSON.parse(e).event === "mark" && w.close());
  }));
  const hook = createServer((q, r) => r.writeHead(200, { "content-type": "text/xml" }).end(q.url === "/voice" ? '<Response><Connect><Stream url="ws://127.0.0.1:9144/"/></Connect></Response>' : "<Response/>")).listen(9145);
  const seen = [], call = new Call({ webhook: "http://127.0.0.1:9145/voice", token: "t", from: "+16205550111", to: "+16205550999", send: (x) => Buffer.isBuffer(x) || seen.push(x) });
  await call.start();
  ok("plays a key the Worker presses", seen.some((x) => x.do === "tone" && x.digits === "1") && seen.some((x) => /pressed 1/.test(x.text)), JSON.stringify(seen));
  ok("refuses a key press Twilio wouldn't accept", seen.some((x) => /needs dtmf.digits/.test(x.text)) && !seen.some((x) => x.digits === "9"));
  hook.close(); line.close();
}

const gemini = new WebSocketServer({ port: 9143 }).on("connection", (w) => {
  voice = { audio: 0, w, say: (o) => w.send(JSON.stringify(o)) };
  voice.speak = () => voice.say({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.from(Int16Array.from({ length: 24000 }, (_, i) => 9000 * Math.sin(i / 9)).buffer).toString("base64") } }] } } });
  w.on("message", (d) => { const g = JSON.parse(d); if (g.setup) voice.say({ setupComplete: {} }); if (g.realtimeInput?.text) voice.speak(); if (g.realtimeInput?.audio) voice.audio++; });
});
const PORT = 8030, HOME = `http://127.0.0.1:${PORT}`;
let out = "";
const app = spawn(process.execPath, ["pretend-twilio/run.mjs"], { env: { ...process.env, PRETEND_PORT: PORT, GEMINI_API_KEY: "k", GEMINI_URL: "http://127.0.0.1:9143", RING_ME_SECONDS: "10" } });
app.stdout.on("data", (d) => (out += d)); app.stderr.on("data", (d) => (out += d));
const connect = (origin) => new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin }); w.on("open", () => r(w)); w.on("error", () => r(null)); });
try {
  ok("starts", await until(() => out.includes("Ready."), 60000), out);
  ok("another website can't place calls", (await connect("https://example.com")) === null);
  const page = await connect(HOME), tell = (o) => page.send(JSON.stringify(o)), has = (d) => m.some((x) => x.do === d), logged = (re) => m.some((x) => x.do === "log" && re.test(x.text));
  let sound = 0, first, last;
  page.on("message", (d, binary) => { if (binary) { sound += d.length; first ??= Date.now(); last = Date.now(); return; } const x = JSON.parse(d); m.push(x); if (x.do === "say") setTimeout(() => tell({ do: "said", n: x.n }), 50); });
  const mic = (level) => { const t = setInterval(() => page.send(Buffer.from(new Int16Array(160).fill(level).buffer)), 20); return () => clearInterval(t); };
  const begin = (from = "+16205550111") => { m = []; voice = null; sound = 0; first = last = undefined; tell({ do: "call", from }); return Date.now(); };
  const answer = async () => { await until(() => has("ring")); tell({ do: "cell", what: "answer" }); await until(() => m.some((x) => x.do === "say" && x.side === "cell")); };
  const press = (side, digit) => tell({ do: "key", side, digit });

  begin(); await answer(); press("cell", "1");
  ok("cell answers and presses 1: connected", await until(() => has("bridged")), JSON.stringify(m));
  tell({ do: "cell", what: "hangup" }); ok("then the assistant stays out", (await until(() => has("over"))) && !logged(/Live audio/) && logged(/^\/ai → Hangup \(cell: completed\)/), JSON.stringify(m));

  begin(); await answer(); press("cell", "2"); let quiet = mic(0);
  ok("cell presses 2: live audio opens", await until(() => logged(/Live audio is open/)), JSON.stringify(m));
  await until(() => sound >= 16000); await wait(300);
  ok("a second of voice plays as a second", Math.abs(sound - 16000) < 100 && last - first > 850 && last - first < 1300, `${sound} bytes in ${last - first} ms`);
  ok("your microphone reaches the voice", voice.audio > 10, voice.audio);
  voice.speak(); await wait(200); voice.say({ serverContent: { interrupted: true } }); await until(() => has("clear")); const at = sound; await wait(400);
  ok("interrupting stops the sound", sound - at < 700, sound - at);
  voice.speak(); voice.say({ toolCall: { functionCalls: [{ id: "1", name: "end_call", args: {} }] } }); const t = Date.now();
  ok("the goodbye finishes before the line closes", (await until(() => has("over"))) && Date.now() - t > 800 && logged(/^\/after → Hangup/), `${Date.now() - t}`);
  ok("the email shows up on the page", await until(() => m.some((x) => x.do === "email" && /\+16205550111/.test(x.subject))), JSON.stringify(m.at(-1)));

  let t0 = begin(); await until(() => logged(/Live audio is open/), 20000);
  ok("nobody answers: ten seconds, then the assistant", logged(/cell: no-answer/) && Math.abs(Date.now() - t0 - 10000) < 1500, Date.now() - t0);
  await until(() => sound); press("caller", "0"); await until(() => m.filter((x) => x.do === "ring").length === 2);
  ok("pressing 0 rings the cell", logged(/^\/after → Say, Dial/), JSON.stringify(m)); quiet();
  tell({ do: "cell", what: "decline" }); ok("declined: voicemail", (await until(() => has("beep"))) && logged(/cell: busy/), JSON.stringify(m));
  await wait(700); quiet = mic(3000); await wait(500); tell({ do: "hangup" }); quiet();
  ok("a voicemail that ends in a hang-up is still reported", await until(() => m.some((x) => x.do === "email" && /^Voicemail/.test(x.subject))), JSON.stringify(m.slice(-4)));

  await until(() => has("over")); begin(); await until(() => has("ring")); tell({ do: "hangup" }); await until(() => has("over")); await wait(500);
  ok("caller hangs up while it rings: nothing else runs", !logged(/^\/ai/) && !voice, JSON.stringify(m));
  begin("+16205550999"); ok("forwarding loop goes to voicemail", await until(() => has("beep")), JSON.stringify(m));
} catch (e) { fails++; console.log("FAIL crashed", e, out.slice(-2000)); }
app.kill(); gemini.close();
console.log(fails ? `\n${fails} failed\n${out.slice(-1500)}` : "\nAll passed"); process.exit(fails ? 1 : 0);
