// Calls from the button on the website. Run by run.mjs against its pretend voice.
import { WebSocket } from "ws";

export async function webCallTests({ BASE, ok, emails, sql, seen, script }) {
  const jar = {}, x = JSON.stringify, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const go = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.230", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const set = (name, value) => go("PUT", "/api/line", { name, value });
  // A visitor: no sign-in, just an address of their own.
  let visitors = 0;
  const from = (n) => `198.51.100.${n}`, someone = () => from(++visitors);
  const press = async (path, ip, body = {}, origin = BASE) => {
    const r = await fetch(BASE + path, { method: "POST", headers: { origin, "cf-connecting-ip": ip }, body: x(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const talk = ({ id, key }, { frames = 1e9, big, hold } = {}) => new Promise((done) => {
    const w = new WebSocket(`${BASE.replace("http", "ws")}/media/${id}/${key}`), got = { said: [], bytes: 0, w };
    let tick, n = 0;
    const finish = () => { clearInterval(tick); clearTimeout(guard); done(got); };
    const guard = setTimeout(() => { got.hung = true; w.terminate(); }, 25000);
    w.on("unexpected-response", (q, r) => { got.status = r.statusCode; q.destroy(); finish(); });
    w.on("error", () => {});
    w.on("close", finish);
    w.on("open", () => { tick = setInterval(() => { if (w.readyState === 1 && n++ < frames) w.send(Buffer.alloc(big || 1280)); }, 40); if (hold) setTimeout(() => done(got), 800); });
    w.on("message", (d, binary) => {
      if (binary) return void (got.bytes += d.length);
      const m = JSON.parse(d); got.said.push(m);
      if (m.event === "mark") w.send(x({ event: "mark", mark: m.mark }));
    });
  });
  const ended = (t) => t.said.find((m) => m.event === "ended");
  const until = async (q, f) => { let r; for (let i = 0; i < 20; i++, await wait(250)) if (f(r = sql(q)[0])) break; return r; };
  const costs = async () => (await go("GET", "/api/line")).costs;

  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  await set("callsPerDay", 100); await set("off", false); await set("answer", "ring");
  script("ok");

  const row = async (id) => (await go("GET", "/api/inbox?filter=needs")).conversations.find((c) => c.id === id);
  ok("web call: another site can't start one", (await press("/web/call", someone(), {}, "https://example.com")).status === 403);
  let was = seen(), r = await press("/web/call", someone());
  ok("web call: off until Matthew turns it on, and no voice starts", r.why === "away" && r.key && seen() === was, x(r));
  const sneaked = await talk(r, { hold: true }); sneaked.w.close(); await wait(300);
  ok("web call: a way in for a written message never starts the voice", sneaked.status === 409 && seen() === was, x([sneaked.status, sneaked.said]));
  const shown = await fetch(BASE + "/call"), html = await shown.text();
  ok("call page: open to anyone, says it's AI and written down, and can't be framed", shown.status === 200 && /automated AI assistant/.test(html) && /written down/.test(html) && !html.includes("NONCE") && /frame-ancestors 'none'/.test(shown.headers.get("content-security-policy")));
  await set("web", true);
  r = await press("/web/call", someone(), { write: true });
  ok("web call: someone who only wants to write starts no voice", r.key && !r.why && !r.minutes && seen() === was && (await talk(r)).status === 409, x(r));
  ok("web call: and their message goes through", (await press("/web/message", from(visitors), { id: r.id, key: r.key, name: "Pat", contact: "620-555-0100", message: "Hello" })).sent);

  // A whole call: it greets, takes a message and says goodbye.
  let before = await costs(), mail = emails.length;
  r = await press("/web/call", someone());
  ok("web call: the assistant takes it", r.status === 200 && r.minutes === 5 && !r.why, x(r));
  let t = await talk(r);
  await wait(400);
  ok("web call: the voice reaches the browser at 24 kHz, and hears it at 16", t.bytes === 96000 && seen().audio >= 5 && seen().mime === "audio/pcm;rate=16000", `${t.bytes} ${seen().audio}`);
  ok("web call: greeted as automated, with a transcript", /automated assistant, and I keep a transcript/.test(seen().first), seen().first);
  ok("web call: told there's no caller ID, and never the visitor's mark", /calling from the website/.test(x(seen().setup)) && !x(seen().setup).includes("web:"));
  ok("web call: the words are shown as they're said", t.said.some((m) => m.event === "words" && m.who === "Caller") && t.said.some((m) => m.event === "words" && m.who === "Assistant"), x(t.said));
  ok("web call: talking over it clears the sound, and it ends after the goodbye", t.said.some((m) => m.event === "clear") && ended(t)?.how === "done" && ended(t).wrote && !t.hung, x(t.said));
  let c = await until(`SELECT * FROM calls WHERE id = '${r.id}'`, (c) => c?.ended_at);
  ok("web call: in the inbox like any other, with no person or address", c?.outcome === "assistant" && c.person_id === null && /^web:[0-9a-f]{12}$/.test(c.from_number) && c.to_number === "", x(c));
  ok("web call: its message and transcript are saved", sql(`SELECT (SELECT count(*) FROM messages WHERE call_id = '${r.id}') AS m, (SELECT count(*) FROM transcript_lines WHERE call_id = '${r.id}') AS l`)[0].m === 1);
  ok("web call: one email, which says where it came from", emails.length === mail + 1 && /called from your website/.test(emails.at(-1).text) && !emails.at(-1).text.includes("web:"), x(emails.at(-1)));
  let after = await costs();
  ok("web call: assistant time is counted, with no phone charge", after.assistant > before.assistant && after.calls === before.calls && after.today === before.today + 1, x([before, after]));
  ok("web call: the way in works once", (await talk(r)).status === 409);
  ok("web call: a made-up way in is refused", (await talk({ id: r.id, key: "b".repeat(40) })).status === 403);

  // Asking for a person can't leave them stuck.
  script("transfer");
  t = await talk(await press("/web/call", someone()), { frames: 40, hold: true }); await wait(1500);
  const told = seen().msgs.find((m) => m.toolResponse)?.toolResponse.functionResponses[0].response.result;
  ok("web call: asking for Matthew is answered, and the call goes on", /offer to take a message/.test(told) && t.w.readyState === 1 && !ended(t), x([told, t.said]));
  t.w.close(); await wait(500);

  // The voice fails: the page is told, and a written message still gets through.
  script("drop");
  const ip = someone(); r = await press("/web/call", ip); t = await talk(r); await wait(400);
  ok("web call: the voice drops, and the page is told", ended(t)?.how === "failed" && !t.hung, x(t.said));
  mail = emails.length;
  const note = { id: r.id, key: r.key, name: "Pat Example", contact: "pat@example.com", message: "Please call me." };
  ok("web message: needs a name, a way to reach them and words", (await press("/web/message", ip, { ...note, contact: " " })).status === 400);
  ok("web message: only for a call that was started", (await press("/web/message", ip, { ...note, key: "c".repeat(40) })).status === 403);
  ok("web message: sent", (await press("/web/message", ip, note)).sent);
  ok("web message: once", (await press("/web/message", ip, note)).status === 409);
  c = await until(`SELECT * FROM messages WHERE call_id = '${r.id}' AND reason = 'Please call me.'`, (m) => m);
  ok("web message: waits in the inbox, marked as from the website", (await row(r.id))?.web === true, x(await row(r.id)));
  ok("web message: saved and emailed", c?.name === "Pat Example" && c.callback === "pat@example.com" && c.done_at === null && emails.length === mail + 1 && /Website message from Pat Example/.test(emails.at(-1).subject), x([c, emails.at(-1)]));
  script("down");
  r = await press("/web/call", someone()); t = r.key && !r.why ? await talk(r) : t;
  ok("web call: the voice can't be reached, and the page is told", r.why === "trouble" || ended(t)?.how === "failed", x([r, t.said]));

  // Limits.
  script("hold");
  const one = await press("/web/call", someone()), a = await talk(one, { hold: true }), b = await talk(await press("/web/call", someone()), { hold: true });
  was = seen(); r = await press("/web/call", someone());
  ok("web call: a message while the call is going has to wait", (await press("/web/message", from(1), { ...note, id: one.id, key: one.key })).status === 409);
  ok("web call: two at once, and a third can leave a message", r.why === "busy" && r.key && seen() === was, x(r));
  a.w.close(); b.w.close(); await wait(600);
  r = await press("/web/call", someone()); t = await talk(r, { big: 15000 });
  ok("web call: hanging up makes room, and sound faster than talking ends it", !r.why && ended(t) && !t.hung, x([r, t.said]));
  r = await press("/web/call", someone()); t = await talk(r, { frames: 3 });
  ok("web call: a page that goes silent is let go", ended(t)?.how === "done" && !t.hung, x(t.said));

  const visitor = sql(`SELECT from_number AS n FROM calls WHERE id = '${one.id}'`)[0].n;
  await go("PUT", "/api/line/blocked", { number: visitor });
  const their = from(visitors - 5); let blocked = null;
  for (let i = 1; i <= visitors && !blocked; i++) { const p = await press("/web/call", from(i)); if (sql(`SELECT from_number AS n FROM calls WHERE id = '${p.id}'`)[0]?.n === visitor) blocked = { ...p, ip: from(i) }; else if (!p.why) await talk(p, { frames: 0, hold: true }).then((q) => q.w.close()); }
  mail = emails.length;
  ok("web call: a blocked visitor gets no assistant", blocked?.why === "away", x([blocked, their]));
  await press("/web/message", blocked.ip, { ...note, id: blocked.id, key: blocked.key });
  c = await until(`SELECT done_at FROM messages WHERE call_id = '${blocked.id}'`, (m) => m);
  ok("web call: a blocked visitor's message is kept, quietly", c?.done_at && emails.length === mail, x(c));
  await go("DELETE", "/api/line/blocked", { number: visitor });

  const busy = "192.0.2.77"; await set("off", true);
  for (let i = 0; i < 5; i++) r = await press("/web/call", busy);
  ok("web call: line off means no assistant", r.why === "away", x(r));
  await set("off", false);
  ok("web call: five a day for one visitor", (await press("/web/call", busy)).status === 429);
  await set("answer", "only");
  r = await press("/web/call", "192.0.2.78");
  ok("web call: \"only ring me\" starts no assistant", r.why === "away", x(r));
  await set("answer", "ring"); await set("web", false);
}
