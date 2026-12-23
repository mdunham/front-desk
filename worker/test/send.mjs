// Texts Matthew sends, to made-up numbers, with pretend Twilio. Run by run.mjs.
import { segments, canText } from "../src/send.js";
import { randomUUID } from "node:crypto";

export async function sendTests({ BASE, ok, emails, sql, post, placed, twilio }) {
  const jar = {}, x = JSON.stringify, business = "+16205550999", them = "+16205550188";
  const go = async (method, path, body, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, "cf-connecting-ip": "203.0.113.204", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const incoming = (n, Body) => post("/sms", { MessageSid: "SM" + String(n).padStart(32, "0"), From: them, To: business, Body, NumMedia: "0" });
  const sid = "SM" + "e".repeat(32);
  const costs = async () => (await go("GET", "/api/line")).costs.texts;

  ok("send: texts are counted as Twilio bills them", x([segments("a".repeat(160)), segments("a".repeat(161)), segments("[".repeat(81)), segments("é".repeat(71))]) === x([1, 2, 2, 2]));
  ok("send: a two-part character is never split between texts", x([segments("[".repeat(153)), segments("😀".repeat(67)), segments("a".repeat(152) + "[" + "a".repeat(152))]) === x([3, 3, 3]));
  ok("send: off until it's switched on", (await canText({ TEXTING: "off", TWILIO_ACCOUNT_SID: "a", TWILIO_API_KEY_SID: "b", TWILIO_API_KEY_SECRET: "c" }, "p1")) === false);

  sql("DELETE FROM sign_in_codes; DELETE FROM calls; DELETE FROM texts; DELETE FROM sent_texts; DELETE FROM people");
  await incoming(1, "Can you come Thursday?");
  const key = `p${sql(`SELECT id FROM people WHERE number = '${them}'`)[0].id}`, path = `/api/conversations/${key}/text`;
  const from = placed.length, sent = () => placed.slice(from).filter((p) => p.url.endsWith("/Messages.json"));
  ok("send: closed without signing in", (await go("POST", path, { id: randomUUID(), body: "hi" })).status === 401 && !sent().length);
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  await go("PUT", "/api/line", { name: "monthlyLimit", value: 100 });
  ok("send: another website can't press it", (await go("POST", path, { id: randomUUID(), body: "hi" }, "https://evil.example")).status === 403 && !sent().length);
  ok("send: the box is offered", (await go("GET", `/api/conversations/${key}`)).canText === true);
  ok("send: nothing empty or too long", (await go("POST", path, { id: randomUUID(), body: " " })).status === 400 && (await go("POST", path, { id: randomUUID(), body: "a".repeat(481) })).status === 400 && !sent().length);

  const before = await costs(), id = randomUUID(), body = "Yes, Thursday at 2 works.";
  const taps = await Promise.all([1, 2, 3].map(() => go("POST", path, { id, body })));
  ok("send: three taps at once send one text", sent().length === 1 && taps.every((t) => t.status === 200), x([sent().length, taps]));
  const f = sent()[0].form;
  ok("send: to them, from the business number", f.To === them && f.From === business && f.Body === body && f.StatusCallback === `${BASE}/sms/status?id=${id}`, x(f));
  ok("send: counted once", (await costs()) - before === 13300, (await costs()) - before);
  await go("POST", path, { id, body });
  ok("send: asking again later sends nothing", sent().length === 1);

  const report = (MessageStatus, more = {}, sign = true) => post(`/sms/status?id=${id}`, { MessageSid: sid, MessageStatus, ...more }, sign);
  const shown = async () => (await go("GET", `/api/conversations/${key}`)).sent;
  ok("send: an unsigned report changes nothing", (await report("delivered", {}, false)).status === 403 && (await shown())[0].state === "sending");
  await report("delivered");
  await report("sent");
  let list = await shown();
  ok("send: delivered stays delivered when an older report lands after it", list.length === 1 && list[0].state === "delivered" && list[0].body === body, x(list));
  ok("send: it doesn't ask for him or pass for the caller's", (await go("GET", "/api/inbox")).conversations[0].reason === "Can you come Thursday?" && (await go("GET", `/api/conversations/${key}`)).calls.length === 1);
  const found = await go("POST", "/api/search", { q: "works" });
  ok("send: search finds it, marked as his", found.results.length === 1 && found.results[0].who === "You" && found.results[0].conversation === key, x(found));

  twilio(400);
  let was = await costs(), r = await go("POST", path, { id: randomUUID(), body: "refused one" });
  ok("send: a clear no from Twilio shows as not sent, and costs nothing", r.state === "failed" && (await costs()) === was, x(r));
  twilio(500);
  const unsure = randomUUID(), n = sent().length;
  r = await go("POST", path, { id: unsure, body: "who knows" });
  await go("POST", path, { id: unsure, body: "who knows" });
  ok("send: no clear answer is never tried again by itself, and stays counted", r.state === "unknown" && sent().length === n + 1 && (await costs()) - was === 13300, x(r));
  twilio(201);

  const refused = async (why) => { const count = sent().length, got = await go("POST", path, { id: randomUUID(), body: "hello" }); return got.status === 409 && why.test(got.error) && sent().length === count; };
  await incoming(2, "STOP");
  ok("send: never after STOP", (await refused(/opted out/)) && (await go("GET", `/api/conversations/${key}`)).canText === false);
  await new Promise((res) => setTimeout(res, 10));
  await incoming(3, "START");
  await go("PUT", "/api/line/blocked", { number: them });
  ok("send: never to a blocked number", await refused(/Unblock/));
  await go("DELETE", "/api/line/blocked", { number: them });

  for (let i = 0; i < 40; i++) if ((await go("POST", path, { id: randomUUID(), body: "again" })).status !== 200) break;
  ok("send: 30 a day at most", (await refused(/today/)) && sql("SELECT count(*) AS n FROM sent_texts")[0].n === 30, sql("SELECT count(*) AS n FROM sent_texts")[0].n);
  ok("send: in the data download", (await go("GET", "/api/download/sent_texts")).rows.length === 30);
  sql("DELETE FROM sent_texts");
  ok("send: deleting them clears search", (await go("POST", "/api/search", { q: "works" })).results.length === 0);
}
