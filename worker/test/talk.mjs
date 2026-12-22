// "Talk to the draft". Run by run.mjs against its pretend voice.
import { WebSocket } from "ws";

export async function talkTests({ BASE, ok, emails, sql, seen, script, refused }) {
  const jar = {}, x = JSON.stringify, CALLER = "+16205550177";
  const cookies = () => Object.entries(jar).map((c) => c.join("=")).join("; ");
  const go = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.209", cookie: cookies() }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // One talk test from the page's side. Resolves once it's over, or `until` says so.
  const talk = (first, { origin = BASE, cookie = cookies(), audio = 8, big, hold } = {}) => new Promise((done) => {
    const w = new WebSocket(BASE.replace("http", "ws") + "/api/setup/talk", { origin, headers: { cookie } });
    const got = { said: [], bytes: 0, w };
    let tick;
    const finish = () => { clearInterval(tick); clearTimeout(guard); done(got); };
    const guard = setTimeout(() => { got.hung = true; w.terminate(); }, 15000);
    w.on("unexpected-response", (q, r) => { got.status = r.statusCode; q.destroy(); finish(); });
    w.on("error", () => {});
    w.on("close", finish);
    w.on("open", () => w.send(x(first)));
    w.on("message", (d, binary) => {
      if (binary) return void (got.bytes += d.length);
      const m = JSON.parse(d); got.said.push(m);
      if (hold && m.ready) done(got);
      if (m.ready && !hold) { let n = 0; tick = setInterval(() => { if (w.readyState === 1 && n++ < audio) w.send(Buffer.alloc(big || 1280)); }, 40); }
    });
  });
  const said = (t, key) => t.said.filter((m) => m[key] !== undefined).map((m) => m[key]);
  const costs = async () => (await go("GET", "/api/line")).costs;

  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  sql("DELETE FROM versions");
  await go("PUT", "/api/setup/draft", { data: { facts: [{ title: "Price", text: "Setup is 100." }] }, base: null });
  await go("POST", "/api/setup/publish", { draft: (await go("GET", "/api/setup")).draft.id });
  await go("PUT", "/api/setup/draft", { data: { facts: [{ title: "Price", text: "Setup is 500." }], greetingOpen: "Draft here.", rules: [{ name: "Quiet one", who: { numbers: [CALLER] }, then: { answer: "voicemail" } }] }, base: null });
  const draft = (await go("GET", "/api/setup")).draft.id;
  script("ok");

  let t = await talk({ draft }, { cookie: "" });
  ok("talk: needs a signed-in session", t.status === 401, x(t.said));
  t = await talk({ draft }, { origin: "https://example.com" });
  ok("talk: another website can't open it", t.status === 403, x(t.said));

  const before = await costs(), calls = sql("SELECT count(*) AS n FROM calls")[0].n, mail = emails.length;
  t = await talk({ draft });
  const after = await costs(), setup = x(seen().setup);
  ok("talk: the draft greets, in the draft's voice setup", setup.includes("Setup is 500") && !setup.includes("Setup is 100") && /exactly: "Draft here\./.test(seen().first), seen().first);
  ok("talk: the voice comes back to the page, at 24 kHz", t.bytes >= 48000 && seen().audio >= 5 && seen().mime === "audio/pcm;rate=16000", `${t.bytes} ${seen().audio}`);
  ok("talk: both sides are written out", said(t, "who").includes("You") && said(t, "who").includes("Assistant"), x(t.said));
  ok("talk: what it would do is shown, and it ends with the goodbye", said(t, "did")[0]?.startsWith("It would save a message from Joe Blow") && said(t, "ended")[0] === "end_call" && !t.hung, x(t.said));
  ok("talk: nothing is saved, rung or emailed", sql("SELECT count(*) AS n FROM calls")[0].n === calls && emails.length === mail);
  ok("talk: the time it took is counted, not as a call", after.assistant > before.assistant && after.assistant - before.assistant < 20000 && after.today === before.today, x([before, after]));

  const none = async (more) => { const was = seen(); const r = await talk({ draft, ...more }); return { r, asked: seen() !== was }; };
  let n = await none({ draft: draft - 1 });
  ok("talk: an old draft is refused", /draft changed/.test(said(n.r, "error")[0]) && !n.asked, x(n.r.said));
  n = await none({ number: CALLER });
  ok("talk: a caller the rules send to voicemail starts no voice", /voicemail/.test(said(n.r, "error")[0]) && !n.asked, x(n.r.said));

  script("hold");
  const first = await talk({ draft }, { hold: true }), second = await talk({ draft });
  ok("talk: one at a time", /already running/.test(said(second, "error")[0]), x(second.said));
  first.w.close(); await wait(500);
  const big = await talk({ draft }, { big: 20000 });
  ok("talk: sound faster than talking ends it", said(big, "ended")[0] === "failed" && !big.hung, x(big.said));

  script("ok");
  await go("PUT", "/api/setup/draft", { data: { voice: "no-such-voice" }, base: draft });
  const was = refused();
  t = await talk({ draft: (await go("GET", "/api/setup")).draft.id });
  ok("talk: a refused voice gets the built-in one, and says so", refused() === was + 1 && said(t, "note")[0]?.includes("built-in") && t.bytes > 0, x(t.said));

  // Four have started now. One more is allowed today.
  const last = (await go("GET", "/api/setup")).draft.id;
  script("down");
  t = await talk({ draft: last });
  ok("talk: voice service down says so", /didn't (start|answer)/.test(said(t, "error")[0]), x(t.said));
  script("ok");
  t = await talk({ draft: last });
  ok("talk: at most 5 a day", /enough talk tests/.test(said(t, "error")[0]), x(t.said));
  sql("DELETE FROM versions");
}
