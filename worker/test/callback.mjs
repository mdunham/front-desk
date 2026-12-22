// Calling back from the business number. Run by run.mjs, with pretend Twilio's REST API.
import { DatabaseSync } from "node:sqlite";
import { canCall } from "../src/callback.js";
import { runLine } from "../src/line.js";

// The line's own storage, with a clock we can move: waiting out a real ring would slow every test run.
function lostCallBack(ok) {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (q, ...a) => {
    if (!a.length && q.includes(";")) return void db.exec(q);
    const rows = db.prepare(q).all(...a);
    return { toArray: () => rows, one: () => rows[0], [Symbol.iterator]: () => rows[Symbol.iterator]() };
  } };
  const run = (method, ...args) => runLine(sql, {}, method, args), t = Date.UTC(2026, 11, 10);
  const start = (at) => run("startCallback", "+16205550166", "+16205550999", null, at);
  const calls = (at) => run("show", at).costs.calls;
  start(t);
  ok("call back: set aside while the cell could still ring", calls(t + 60e3) === 60 * 14000);
  ok("call back: never heard from again, so nothing counted", calls(t + 91e3) === 0, calls(t + 91e3));
  const { id } = start(t + 100e3);
  run("answerCallback", id, t + 110e3);
  ok("call back: answered but never ended stays counted", calls(t + 3600e3) === 60 * 14000);
  start(t + 7200e3);
  start(t + 3 * 86400e3); // a day later the old record is dropped, after its money is released
  ok("call back: a lost one is released before it's forgotten", calls(t + 4 * 86400e3) === 60 * 14000, calls(t + 4 * 86400e3));
}

export async function callbackTests({ BASE, ok, emails, sql, post, mk, placed, twilio }) {
  lostCallBack(ok);
  const jar = {}, x = JSON.stringify, business = "+16205550999";
  const go = async (method, path, body, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, "cf-connecting-ip": "203.0.113.203", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const set = (name, value) => go("PUT", "/api/line", { name, value });
  const spent = async () => (await go("GET", "/api/line")).costs.calls;
  // Twilio's requests arrive at the address the Worker gave it.
  const hook = (address, more = {}, sign = true) => post(address.replace(BASE, ""), { CallSid: mk().CallSid, From: business, To: "+16205550123", ...more }, sign);

  ok("call back: which numbers", canCall({ OWNER_CELL: "+16205550123" }, "+16205550166", business) &&
    ![business, "+16205550123", "+18765550100", "+19005550100", "+19075550100", "+17875550100", "+19395550100", "+18675550100", "+442079460000", "+266696687", "unknown"].some((n) => canCall({ OWNER_CELL: "+16205550123" }, n, business)));

  sql("DELETE FROM sign_in_codes");
  await post("/voice", { ...mk(), From: "+16205550166" });
  await new Promise((r) => setTimeout(r, 400));
  const key = `p${sql("SELECT id FROM people WHERE number = '+16205550166'")[0].id}`, path = `/api/conversations/${key}/call`;
  ok("call back: closed without signing in", (await go("POST", path)).status === 401 && !placed.length);
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  await set("monthlyLimit", 100);
  ok("call back: another website can't press it", (await go("POST", path, undefined, "https://evil.example")).status === 403 && !placed.length);
  ok("call back: the button is offered", (await go("GET", `/api/conversations/${key}`)).callBack?.calling === false);

  const before = await spent();
  const taps = await Promise.all([go("POST", path), go("POST", path), go("POST", path)]);
  ok("call back: three taps at once make one call", placed.length === 1 && taps.filter((t) => t.status === 200).length === 1 && taps.filter((t) => t.status === 409).length === 2, x([placed.length, taps]));
  const sent = placed[0], f = sent.form;
  ok("call back: rings only your cell, from the business number, with a time limit", f.To === "+16205550123" && f.From === business && f.TimeLimit === "1800" && f.Timeout === "15" && !x(f).includes("5550166"), x(f));
  ok("call back: uses the API key", sent.url === "/2010-04-01/Accounts/ACtest/Calls.json" && sent.auth === `Basic ${btoa("SKtest:made-up")}`, x(sent));
  ok("call back: the page says it's calling", (await go("GET", `/api/conversations/${key}`)).callBack?.calling === true);
  ok("call back: the most it could cost is set aside", (await spent()) - before === 60 * 14000);

  ok("call back: unsigned request refused", (await hook(f.Url, {}, false)).status === 403);
  let v = await hook(f.Url);
  ok("call back: your cell must press 1 before anyone is called", /<Gather[^>]*action="\/callback\/go[^>]*><Say>Call back to the number ending 0 1 6 6\. Press 1/.test(v.text) && !/<Dial/.test(v.text), v.text);
  const press = v.text.match(/action="([^"]+)"/)[1];
  v = await hook(press, { Digits: "2" });
  ok("call back: any other key calls nobody", !/<Dial/.test(v.text) && /<Hangup/.test(v.text), v.text);
  v = await hook(press, { Digits: "1" });
  ok("call back: press 1 connects them, showing the business number", /<Dial callerId="\+16205550999" timeout="25" timeLimit="1800"[^>]*><Number statusCallback="[^"]+" statusCallbackEvent="completed">\+16205550166</.test(v.text), v.text);
  v = await hook(v.text.match(/action="([^"]+)"/)[1], { DialCallStatus: "completed", DialCallDuration: "61" });
  ok("call back: hangs up after", /<Hangup/.test(v.text) && !/<Say/.test(v.text), v.text);
  await hook(f.StatusCallback, { CallStatus: "completed", CallDuration: "90" });
  ok("call back: then counts what it really took", (await spent()) - before === 4 * 14000, (await spent()) - before);
  ok("call back: a late request for a finished one calls nobody", !/<Dial|<Gather/.test((await hook(f.Url)).text) && !/<Dial/.test((await hook(press, { Digits: "1" })).text));

  // The finished call in that person's history. Twilio's reports use the ids of its two calls.
  const calls = async () => (await go("GET", `/api/conversations/${key}`)).calls.filter((c) => c.outgoing);
  const row = async (filter) => (await go("GET", `/api/inbox?filter=${filter}`)).conversations.find((c) => c.id === key);
  const asked = async (id) => (await go("GET", "/api/live")).ended.find((c) => c.id === id);
  const settle = () => new Promise((r) => setTimeout(r, 500));
  // One call back up to "press 1". Returns what Twilio would then report, in whatever order the test picks.
  const callBack = async (digit = "1") => {
    const sid = mk().CallSid;
    await go("POST", path);
    const { Url, StatusCallback } = placed.at(-1).form;
    const gather = (await hook(Url, { CallSid: sid })).text.match(/action="([^"]+)"/)[1];
    const dial = (await hook(gather, { CallSid: sid, Digits: digit })).text;
    return { sid, dial, ended: (DialCallStatus, DialCallDuration) => hook(dial.match(/action="([^"]+)"/)[1], { CallSid: sid, DialCallStatus, ...(DialCallDuration && { DialCallDuration }) }),
      them: (CallStatus, CallDuration, sign) => hook(dial.match(/statusCallback="([^"]+)"/)[1], { ParentCallSid: sid, CallStatus, ...(CallDuration && { CallDuration }) }, sign),
      yours: (CallDuration) => hook(StatusCallback, { CallSid: sid, CallStatus: "completed", CallDuration }) };
  };
  await settle(); // the first one, above
  sql("DELETE FROM calls WHERE outgoing = 1; UPDATE calls SET started_at = started_at - 120000 WHERE from_number = '+16205550166'"); // no longer "just called"
  const mails = emails.length, cost = await spent();
  ok("call back: they rang and nobody took it, so it's missed", !!(await row("missed")));

  let c = await callBack();
  ok("call back: not in history while it's going on, and can't be handed off", (await calls()).length === 0 && !(await go("GET", "/api/live")).yours.some((y) => y.id === c.sid));
  ok("call back: an unsigned report is refused", (await c.them("completed", "9", false)).status === 403);
  await c.ended("no-answer"); await c.them("no-answer"); await c.yours("30"); await settle();
  let mine = await calls();
  ok("call back: no answer is one call he made, with no conversation", mine.length === 1 && mine[0].id === c.sid && mine[0].outcome === "missed" && mine[0].ownerSeconds === 0 && !(await asked(c.sid)), x(mine));
  ok("call back: with no answer, they still show as missed", !!(await row("missed")) && (await row("all")).outgoing === true);

  c = await callBack(); await c.yours("100"); await settle();
  mine = (await calls()).find((m) => m.id === c.sid);
  ok("call back: only your side reported, so it doesn't say whether they answered", mine?.outcome === "missed" && mine.ownerSeconds === null, x(mine));
  await c.them("completed", "85"); await settle();
  mine = (await calls()).filter((m) => m.id === c.sid);
  ok("call back: their side reported late, so now it does", mine.length === 1 && mine[0].outcome === "owner" && mine[0].ownerSeconds === 85, x(mine));

  c = await callBack(); await c.them("completed", "240"); await c.yours("260"); await settle(); // he hung up first
  mine = (await calls()).at(-1);
  ok("call back: you hung up first, and the time they were on stays", mine.id === c.sid && mine.outcome === "owner" && mine.ownerSeconds === 240 && mine.messages.length === 0, x(mine));
  let after = await asked(c.sid);
  ok("call back: After your call asks about it", after?.outgoing === true && after.seconds === 240 && after.conversation === key && after.from === "+16205550166", x(after));
  ok("call back: once you've talked, they're not missed, and nothing new needs you", !(await row("missed")) && (await row("all")).open === 0 && !(await row("needs")));
  ok("call back: a note on it saves", (await go("PUT", `/api/calls/${c.sid}/note`, { note: "Booked Friday", was: null })).status === 200 && !(await asked(c.sid)));
  ok("call back: found by their number", (await go("POST", "/api/search", { q: "6205550166" })).results.some((h) => h.id === c.sid));
  ok("call back: no email about any of them", emails.length === mails);

  mine = (await calls()).length;
  c = await callBack("2"); await c.yours("8"); await settle();
  ok("call back: you didn't press 1, so nobody was called and nothing is saved", (await calls()).length === mine);
  const counted = (await spent()) - cost; // 30 s and no answer, 100 s with no word from them, 260 s (5 minutes each side), 8 s
  ok("call back: history adds nothing to the cost", counted === (1 + 4 + 10 + 1) * 14000, counted / 14000);

  // A voicemail on the cell never presses 1, and an unanswered cell costs nothing.
  let was = await spent(), tried = placed.length;
  ok("call back: can call again once it's over", (await go("POST", path)).status === 200 && placed.length === tried + 1);
  await hook(placed.at(-1).form.StatusCallback, { CallStatus: "no-answer" });
  ok("call back: nobody answered, nothing counted", (await spent()) === was);

  twilio(400); let r = await go("POST", path);
  ok("call back: Twilio says no, so say so and unlock", r.status === 502 && /Twilio/.test(r.error) && (await spent()) === was && (await go("GET", `/api/conversations/${key}`)).callBack.calling === false, x(r));
  twilio(201);

  await go("PUT", "/api/line/blocked", { number: "+16205550166" }); let n = placed.length; r = await go("POST", path);
  ok("call back: not to a blocked number", r.status === 409 && /Unblock/.test(r.error) && placed.length === n, x(r));
  await go("DELETE", "/api/line/blocked", { number: "+16205550166" });
  await go("POST", path); const last = placed.at(-1).form;
  const held = (await hook(last.Url)).text.match(/action="([^"]+)"/)[1];
  await go("PUT", "/api/line/blocked", { number: "+16205550166" });
  ok("call back: blocked while your cell rang, so not connected", !/<Dial/.test((await hook(held, { Digits: "1" })).text));
  await go("DELETE", "/api/line/blocked", { number: "+16205550166" });
  await hook(last.StatusCallback, { CallDuration: "10" });

  // Long call backs until the month is full.
  await set("monthlyLimit", 5);
  for (let i = 0; i < 20 && (r = await go("POST", path)).status === 200; i++) await hook(placed.at(-1).form.StatusCallback, { CallDuration: "1800" });
  n = placed.length;
  const room = 5e6 - (await go("GET", "/api/line")).costs.total;
  r = await go("POST", path);
  ok("call back: refused when the month has no room", room < 60 * 14000 && r.status === 409 && /limit/.test(r.error) && placed.length === n, x([room, r]));
  await set("monthlyLimit", 100);

  await post("/voice", { ...mk(), From: "+18765550100" });
  await new Promise((done) => setTimeout(done, 400));
  const far = `p${sql("SELECT id FROM people WHERE number = '+18765550100'")[0].id}`; n = placed.length;
  ok("call back: no button and no call for a number that costs extra", (await go("GET", `/api/conversations/${far}`)).callBack === null && (await go("POST", `/api/conversations/${far}/call`)).status === 409 && placed.length === n);
}
