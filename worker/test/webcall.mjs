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
  ok("web call: the assistant takes it", r.status === 200 && !r.why, x(r));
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

  // The assistant always answers first. Asking it for Matthew rings his open screens, and one gets the call (webring.js).
  const socket = (path, { cookie = Object.entries(jar).map((c) => c.join("=")).join("; "), origin = BASE } = {}) => new Promise((done) => {
    const w = new WebSocket(BASE.replace("http", "ws") + path, { headers: { origin, cookie } }), s = { w, said: [], bytes: 0 };
    w.on("unexpected-response", (q, r) => { s.status = r.statusCode; q.destroy(); done(s); });
    w.on("error", () => {}); w.on("open", () => done(s)); w.on("close", (code) => (s.closed = code));
    w.on("message", (d, binary) => (binary ? (s.bytes += d.length) : s.said.push(d.toString() === "pong" ? { event: "pong" } : JSON.parse(d))));
  });
  const heard = async (s, f, ms = 8000) => { for (let i = 0; i < ms / 50; i++, await wait(50)) { const m = s.said.find(f); if (m) return m; } };
  const last = (s) => s.said.at(-1), call = async () => { const way = await press("/web/call", someone()), v = await talk(way, { hold: true }), rung = await heard(s1, (m) => m.id === way.id, 15e3); return { way, v, rung }; };
  script("transfer"); await set("ringSeconds", 12);
  ok("web ring: a screen has to be signed in, and on this site", (await socket("/api/screen", { cookie: "" })).status === 401 && (await socket("/api/screen", { origin: "https://example.com" })).status === 403);
  const s1 = await socket("/api/screen"), s2 = await socket("/api/screen");
  s1.w.send("ping"); ok("web ring: a waiting screen says hello", !!(await heard(s1, (m) => m.event === "pong")));
  let { way, v, rung } = await call(); await wait(300); was = seen();
  ok("web ring: asking the assistant for Matthew rings every open screen, with nothing about the visitor", rung?.event === "ring" && (await heard(s2, (m) => m.id === way.id)) && !x(rung).includes("web:") && v.said.findIndex((m) => m.event === "ringing") > v.said.findIndex((m) => m.who === "Assistant") && v.bytes > 0, x([rung, v.said]));
  ok("web ring: no message can be left while it rings", (await press("/web/message", from(1), { ...note, id: way.id, key: way.key })).status === 409);
  const answer = (id, round, how) => socket(`/api/calls/${id}/talk?round=${round}`, how);
  ok("web ring: answering takes a sign-in, on this site", (await answer(way.id, rung.round, { cookie: "" })).status === 401 && (await answer(way.id, rung.round, { origin: "https://example.com" })).status === 403);
  let [o1, o2] = await Promise.all([answer(way.id, rung.round), answer(way.id, rung.round)]); await wait(400);
  let won = o1.said[0]?.event === "joined" ? o1 : o2, lost = won === o1 ? o2 : o1;
  ok("web ring: two taps at once, one winner, and the other is told", won.said[0]?.event === "joined" && lost.said[0]?.event === "ended" && /another device/.test(lost.said[0].why) && last(s2)?.event === "stop", x([o1.said, o2.said, s2.said]));
  const from0 = v.bytes; won.w.send(Buffer.alloc(1280)); await wait(300);
  ok("web ring: they hear each other", v.bytes === from0 + 1280 && won.bytes > 1280 && v.said.some((m) => m.event === "owner"), x([v.bytes, won.bytes, v.said]));
  ok("web ring: a tap that comes late is told", /another device/.test((await answer(way.id, rung.round).then(async (s) => (await wait(200), s))).said[0]?.why));
  won.w.send(x({ event: "hangup" })); await wait(500);
  c = await until(`SELECT * FROM calls WHERE id = '${way.id}'`, (c) => c?.ended_at);
  ok("web ring: when he hangs up the visitor is told, and it's saved as his, with no more assistant time", ended(v)?.how === "owner" && c?.outcome === "owner" && c.owner_seconds >= 0 && c.assistant_seconds !== null && seen() === was, x([v.said, c]));

  ({ way, v, rung } = await call());
  won = await answer(way.id, rung.round); await wait(200); v.w.close(); await wait(500);
  ok("web ring: when the visitor hangs up he is told", won.said.at(-1)?.event === "ended" && won.said.at(-1).how === "done", x(won.said));
  ({ way, v, rung } = await call());
  won = await answer(way.id, rung.round); await wait(200); won.w.terminate(); await wait(600);
  ok("web ring: if his connection drops, the visitor can leave a message", ended(v)?.how === "failed" && (await press("/web/message", from(visitors), { ...note, id: way.id, key: way.key })).sent, x(v.said));
  ({ way, v, rung } = await call()); v.w.close(); await wait(500);
  won = await answer(way.id, rung.round); await wait(200);
  ok("web ring: the visitor leaves while it rings: it stops, and a late tap gets nothing", last(s1)?.event === "stop" && won.said[0]?.event === "ended", x([s1.said.at(-1), won.said]));

  c = await until(`SELECT outcome FROM calls WHERE id = '${way.id}'`, (c) => c?.outcome === "missed");
  ok("web ring: and it counts as missed", c?.outcome === "missed", x(c));

  // One website call at a time, or both visitors would hear him.
  ({ way, v, rung } = await call());
  const other = await call();
  won = await answer(way.id, rung.round); await wait(300);
  let second = await answer(other.way.id, other.rung.round); await wait(300);
  const heardBefore = other.v.bytes; second.w.send(Buffer.alloc(1280)); await wait(200);
  ok("web ring: he can't answer a second visitor while he's on with the first, and it keeps ringing", won.said[0]?.event === "joined" && /already on another/.test(second.said[0]?.why) && second.said[0].still && other.v.bytes === heardBefore && !ended(other.v) && !ended(v), x([won.said, second.said]));
  won.w.send(x({ event: "hangup" })); await wait(500);
  second = await answer(other.way.id, other.rung.round); await wait(300);
  ok("web ring: once he hangs up, he can answer the other", second.said[0]?.event === "joined", x(second.said));
  second.w.send(x({ event: "hangup" })); await wait(400);

  // He can't talk, or doesn't answer.
  ({ way, v, rung } = await call());
  const passed = await go("POST", `/api/calls/${way.id}/ring`, { action: "assistant", round: rung.round }); await wait(400);
  ok("web ring: he can't talk now, so the visitor can leave a message", passed.status === 200 && ended(v)?.how === "missed" && /leave a message/.test(last(s2).why), x([passed, v.said]));
  won = await answer(way.id, rung.round); await wait(200);
  ok("web ring: then a late tap can't take it", won.said[0]?.event === "ended", x(won.said));
  ({ way, v, rung } = await call());
  ok("web ring: nobody answers, so the visitor can leave a message", (await heard(v, (m) => m.event === "ended", 15e3))?.how === "missed" && (await press("/web/message", from(visitors), { ...note, id: way.id, key: way.key })).sent, x(v.said));
  script("ok");
  for (const who of ["only", "assistant"]) {
    await set("answer", who); const n = s1.said.length;
    r = await press("/web/call", someone()); t = await talk(r); await wait(200);
    ok(`web call: the assistant answers at once, even when phone calls are set to "${who}"`, ended(t)?.how === "done" && ended(t).wrote && s1.said.length === n && !t.said.some((m) => m.event === "ringing"), x([r, t.said.filter((m) => m.event !== "words")]));
  }
  await set("answer", "ring");
  script("drop"); r = await press("/web/call", someone()); t = await talk(r);
  ok("web call: if the assistant breaks, nobody is put straight through to Matthew", ended(t)?.how === "failed" && !s1.said.some((m) => m.id === r.id), x(t.said));
  script("hold"); r = await press("/web/call", someone()); t = await talk(r, { frames: 3 });
  ok("web call: a page that goes silent is let go", ended(t)?.how === "done" && !t.hung, x(t.said));

  // Taking over from the assistant: he talks from the screen he's on (webring.js).
  script("hold");
  const live = async (id) => (await go("GET", "/api/live")).calls.find((c) => c.id === id), take = (id, how) => socket(`/api/calls/${id}/talk?take=1`, how);
  const going = async () => { const way = await press("/web/call", someone()), v = await talk(way, { hold: true }); await wait(1000); return { way, v }; };
  const rang = s1.said.length; ({ way, v } = await going());
  let on = await live(way.id);
  ok("web take over: a website call shows as live, with its words, and nothing rings", on?.lines.length > 0 && s1.said.length === rang, x(on));
  ok("web take over: needs a sign-in, on this site", (await take(way.id, { cookie: "" })).status === 401 && (await take(way.id, { origin: "https://example.com" })).status === 403 && !!(await live(way.id)));
  [o1, o2] = await Promise.all([take(way.id), take(way.id)]);
  won = (await Promise.race([heard(o1, (m) => m.event === "joined").then((m) => m && o1), heard(o2, (m) => m.event === "joined").then((m) => m && o2)])); lost = won === o1 ? o2 : o1;
  ok("web take over: the assistant is asked to say he's joining, then he's on, and only one screen gets it", !!won && lost.said[0]?.event === "ended" && seen().msgs.some((m) => /Matthew is joining us now/.test(m.realtimeInput?.text)) && !!(await heard(v, (m) => m.event === "owner")), x([o1.said, o2.said]));
  await wait(300); const mark = v.bytes; won.w.send(Buffer.alloc(1280)); await wait(300);
  ok("web take over: they hear each other, and the assistant is off", v.bytes === mark + 1280 && won.bytes > 1280 && !(await live(way.id)), x([v.bytes, mark, won.bytes]));
  c = await until(`SELECT * FROM calls WHERE id = '${way.id}'`, (c) => c?.outcome === "owner" && c.ended_at === null);
  ok("web take over: it's saved as a call he's on, with the assistant's part kept", c?.outcome === "owner" && c.ended_at === null && c.assistant_ended === "transfer" && sql(`SELECT count(*) AS n FROM transcript_lines WHERE call_id = '${way.id}'`)[0].n > 0, x(c));
  won.w.terminate(); await wait(500);
  c = await until(`SELECT * FROM calls WHERE id = '${way.id}'`, (c) => c?.ended_at);
  ok("web take over: if he drops, the visitor is told and can leave a message", ended(v)?.how === "failed" && c?.outcome === "owner" && (await press("/web/message", from(visitors), { ...note, id: way.id, key: way.key })).sent, x([v.said, c]));
  ok("web take over: too late once the call is over", /off that call/.test((await take(way.id).then(async (s) => (await wait(200), s))).said[0]?.why));
  ({ way, v } = await going());
  o1 = await take(way.id); o1.w.terminate(); await wait(5500);
  ok("web take over: if he goes before he's on, the assistant keeps the call", !ended(v) && !v.said.some((m) => m.event === "owner") && !!(await live(way.id)) && seen().msgs.some((m) => /couldn't join after all/.test(m.realtimeInput?.text)), x(v.said));
  o1 = await take(way.id); v.w.close(); await wait(500);
  ok("web take over: the visitor leaves as he joins, and he is told", last(o1)?.event === "ended", x(o1.said));

  // A device that signs out stops hearing about calls.
  ({ way, v } = await going());
  const stolen = await take(way.id); await heard(stolen, (m) => m.event === "joined");
  const mine = (await go("GET", "/api/devices")).devices.find((d) => d.thisOne).id;
  sql("DELETE FROM sign_in_codes"); await go("POST", "/api/code"); await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  const s3 = await socket("/api/screen"); await go("DELETE", `/api/devices/${mine}`); await wait(500);
  ok("web take over: and ends the call it was on, so nobody there goes on listening", stolen.said.some((m) => m.event === "joined") && /signed out/.test(last(stolen)?.why) && !!stolen.closed && ended(v)?.how === "failed", x([stolen.said, v.said]));
  ok("web ring: signing a device out closes its screens, and no others", last(s1)?.event === "signedOut" && last(s2)?.event === "signedOut" && !s3.said.length, x([last(s1), last(s2), s3.said]));
  for (const s of [s1, s2, s3]) s.w.close(); await wait(300);

  // Limits.
  script("hold");
  const their = someone(), one = await press("/web/call", their), a = await talk(one, { hold: true }), b = await talk(await press("/web/call", someone()), { hold: true });
  was = seen(); r = await press("/web/call", someone());
  ok("web call: a message while the call is going has to wait", (await press("/web/message", from(1), { ...note, id: one.id, key: one.key })).status === 409);
  ok("web call: two at once, and a third can leave a message", r.why === "busy" && r.key && seen() === was, x(r));
  a.w.close(); b.w.close(); await wait(600);
  r = await press("/web/call", someone()); t = await talk(r, { big: 15000 });
  ok("web call: hanging up makes room, and sound faster than talking ends it", !r.why && ended(t) && !t.hung, x([r, t.said]));

  const visitor = sql(`SELECT from_number AS n FROM calls WHERE id = '${one.id}'`)[0].n;
  await go("PUT", "/api/line/blocked", { number: visitor });
  const blocked = await press("/web/call", their);
  mail = emails.length;
  ok("web call: a blocked visitor gets no assistant", blocked.why === "away", x(blocked));
  await press("/web/message", their, { ...note, id: blocked.id, key: blocked.key });
  c = await until(`SELECT done_at FROM messages WHERE call_id = '${blocked.id}'`, (m) => m);
  ok("web call: a blocked visitor's message is kept, quietly", c?.done_at && emails.length === mail, x(c));
  await go("DELETE", "/api/line/blocked", { number: visitor });

  const busy = "192.0.2.77"; await set("off", true);
  for (let i = 0; i < 5; i++) r = await press("/web/call", busy);
  ok("web call: line off means no assistant", r.why === "away", x(r));
  await set("off", false);
  ok("web call: five a day for one visitor", (await press("/web/call", busy)).status === 429);
  await set("answer", "ring"); await set("web", false);
}
