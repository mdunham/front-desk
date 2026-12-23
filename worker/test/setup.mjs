// Saved versions of the assistant's setup. Run by run.mjs.
import { WebSocket } from "ws";
import { livePlan } from "../src/setup.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BUILT_IN = 'exactly: "Hi, thanks for calling Consult Matt. I\'m Matthew\'s automated assistant, and I keep a transcript for him. How can I help?"';

// Starts an assistant call, and returns a way to pick it up and hang up later.
async function ring(post, mk, seen) {
  const p = mk(), v = await post("/ai", p), url = v.text.match(/url="([^"]+)"/)?.[1];
  for (let i = 0; i < 40 && !seen().first; i++) await wait(100);
  const finish = async () => {
    const w = new WebSocket(url);
    await new Promise((r, j) => { w.on("open", r); w.on("error", j); });
    w.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", customParameters: { from: p.From } } }));
    await wait(300); w.close(); await wait(600);
  };
  return { sid: p.CallSid, heard: seen().first, setup: seen().setup, finish };
}

export async function builtInCall({ ok, post, mk, seen }) {
  seen().first = undefined;
  const call = await ring(post, mk, seen);
  ok("setup: database down, the call still gets the built-in greeting", call.heard?.includes(BUILT_IN), call.heard);
  await call.finish();
}

export async function setupTests({ BASE, ok, emails, sql, post, mk, seen, refused }) {
  const slow = { DB: { prepare: () => ({ bind: () => ({ first: () => new Promise(() => {}) }) }) }, VOICE: "v" };
  const t0 = Date.now(), plan = await livePlan(slow, { from: "+16205550111" }, 100);
  ok("setup: a database that hangs isn't waited for", plan.version === null && plan.voice === "v" && Date.now() - t0 < 1000);

  const jar = {}, x = JSON.stringify;
  const go = async (method, path, body, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, "cf-connecting-ip": "203.0.113.204", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const save = (data, base = null) => go("PUT", "/api/setup/draft", { data, base });
  const publish = (draft) => go("POST", "/api/setup/publish", { draft });
  const assistant = async () => { seen().first = undefined; return ring(post, mk, seen); };
  const version = (sid) => sql(`SELECT version_id FROM calls WHERE id = '${sid}'`)[0]?.version_id;

  sql("DELETE FROM sign_in_codes");
  ok("setup: closed without signing in", (await go("GET", "/api/setup")).status === 401 && (await save({})).status === 401);
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  await go("PUT", "/api/line", { name: "callsPerDay", value: 100 });
  ok("setup: another website can't change it", (await go("PUT", "/api/setup/draft", { data: {} }, "https://evil.example")).status === 403);
  let r = await go("GET", "/api/setup");
  ok("setup: starts from the built-in one, nothing saved", r.draft === null && r.live === null && r.builtIn.facts.length > 3, x(r));
  r = await save({ greetingOpen: "", pauseMs: 5, secrets: "x", facts: [{ title: "A" }] });
  ok("setup: bad or unknown settings are refused", r.status === 400 && ["greetingOpen", "pauseMs", "secrets", "facts"].every((k) => r.error.includes(k)), x(r));

  const one = { greetingOpen: "Version one here.", facts: [{ title: "Hours", text: "Open weekdays." }], voice: "en-us-test-1", pauseMs: 700 };
  const first = await save(one);
  ok("setup: draft saved", first.draft?.data.greetingOpen === one.greetingOpen && !first.live, x(first));
  ok("setup: an old page can't save over it", (await save({ greetingOpen: "Old tab." })).status === 409);
  let c = await assistant();
  ok("setup: a draft never reaches a caller", c.heard.includes(BUILT_IN), c.heard);
  await c.finish();
  ok("setup: a built-in call records no version", version(c.sid) === null);

  r = await publish(first.draft.id);
  ok("setup: publish makes the draft live and keeps the built-in one", r.live?.id === first.draft.id && !r.draft && r.past.length === 1, x(r));
  const builtInId = r.past[0].id;
  ok("setup: publishing twice changes nothing", (await publish(first.draft.id)).status === 409);
  c = await assistant();
  const told = c.setup.systemInstruction.parts[0].text;
  ok("setup: the next call uses it, and still says it's automated", c.heard.includes("Version one here. I'm Matthew's automated assistant, and I keep a transcript for him. How can I help?"), c.heard);
  ok("setup: its facts, voice and pause are used", told.includes("- Hours: Open weekdays.") && !told.includes("500 dollars") && c.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === "en-us-test-1" && c.setup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs === 700, told);

  // Publish again while that call is still going.
  const second = await save({ greetingOpen: "Version two here." });
  r = await publish(second.draft.id);
  await c.finish();
  ok("setup: a call in progress keeps its old version", version(c.sid) === first.draft.id && r.live.id === second.draft.id, x([version(c.sid), r.live]));
  c = await assistant();
  ok("setup: the call after that gets the new one", c.heard.includes("Version two here."), c.heard);
  await c.finish();

  r = await go("POST", `/api/setup/versions/${builtInId}/live`);
  ok("setup: go back to an earlier version", r.live?.id > second.draft.id && r.live.data.greetingOpen === r.builtIn.greetingOpen && r.past.length === 3 && r.past.some((v) => v.id === builtInId && v.publishedAt === 0), x(r));
  const restored = r.live.id;
  ok("setup: can't go to one that isn't past", (await go("POST", `/api/setup/versions/${restored}/live`)).status === 409 && (await go("POST", "/api/setup/versions/999/live")).status === 409 && (await go("GET", "/api/setup")).live.id === restored);
  c = await assistant();
  ok("setup: and callers hear it again", c.heard.includes(BUILT_IN), c.heard);
  await c.finish();
  // How it talks (5.2).
  r = await go("GET", "/api/setup");
  ok("setup: the screen is told the voices and what's built in", r.screen.voices.length === 5 && r.screen.voice === "en-us-varo" && r.screen.pauseMs === 500 && /keep a transcript/.test(r.screen.automated), x(r.screen));
  c = await assistant();
  let style = c.setup.systemInstruction.parts[0].text;
  ok("setup: unset, it talks as before", style.includes("STYLE: Warm and plain. One or two short sentences per turn") && !style.includes("WANTS YOU TO COME ACROSS"), style);
  await c.finish();
  ok("setup: unknown choices are refused", (await save({ tone: "rude", talk: "constructor", manner: "x".repeat(601) })).status === 400);
  const mine = await save({ tone: "formal", talk: "chatty", manner: "Be upbeat." });
  await publish(mine.draft.id);
  c = await assistant();
  style = c.setup.systemInstruction.parts[0].text;
  ok("setup: tone, length and his own words are used, with the rules after them", style.includes("Polite and professional.") && style.includes("Be conversational") && style.indexOf("Be upbeat.") > 0 && style.indexOf("Be upbeat.") < style.indexOf("RULES\n"), style);
  await c.finish();

  // What it knows, asks and his instructions (5.3).
  ok("setup: too many or empty questions are refused", (await save({ questions: Array(11).fill("Why?") })).status === 400 && (await save({ questions: [""] })).status === 400 && (await save({ own: "x".repeat(2001) })).status === 400);
  const asks = await save({ questions: ["Which town are you in?"], own: "Offer Thursday visits first." });
  await publish(asks.draft.id);
  c = await assistant();
  style = c.setup.systemInstruction.parts[0].text;
  ok("setup: his questions replace the built-in ones", style.includes("1. Which town are you in?") && !style.includes("off your plate"), style);
  ok("setup: his instructions are used, with the rules after them", style.indexOf("Offer Thursday") > 0 && style.indexOf("Offer Thursday") < style.indexOf("RULES\n"), style);
  await c.finish();
  const none = await save({ questions: [] });
  await publish(none.draft.id);
  c = await assistant();
  ok("setup: with no questions it asks none", !c.setup.systemInstruction.parts[0].text.includes("QUESTIONS:"));
  await c.finish();

  const odd = await save({ voice: "no-such-voice" });
  await publish(odd.draft.id);
  const before = refused();
  c = await assistant();
  ok("setup: a refused voice gets one more try with the built-in one, and the caller is greeted", refused() === before + 1 && c.setup?.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === "en-us-varo" && c.heard?.includes("automated assistant"), x([refused() - before, c.heard]));
  await c.finish();

  const cookies = Object.entries(jar).map((c) => c.join("=")).join("; ");
  const sample = (id, headers = {}) => fetch(`${BASE}/api/voices/${id}`, { headers: { cookie: cookies, ...headers } });
  let s = await sample("achird");
  ok("setup: a voice sample plays", s.status === 200 && s.headers.get("content-type") === "audio/mpeg" && (await s.text()) === "0123456789");
  s = await sample("achird", { range: "bytes=2-4" });
  ok("setup: and in parts, for Safari", s.status === 206 && s.headers.get("content-range") === "bytes 2-4/10" && (await s.text()) === "234");
  ok("setup: no sample for other names, or without signing in", (await sample("nobody")).status === 404 && (await fetch(`${BASE}/api/voices/achird`)).status === 401);
  ok("setup: one live at most", sql("SELECT count(*) AS n FROM versions WHERE state = 'live'")[0].n === 1);
}
