// Incoming texts, on made-up numbers, posted the way Twilio posts them. Run by run.mjs.
import { incoming } from "../src/texts.js";

export async function textTests({ BASE, ok, emails, sql, post }) {
  const jar = {};
  const go = async (path, method = "GET", body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.203", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const x = JSON.stringify, id = (n, k = "SM") => k + String(n).padStart(32, "0");
  const from = "+15555550142", to = "+15555550999";
  const text = (n, Body, more = {}, sign) => post("/sms", { MessageSid: id(n), From: from, To: to, Body, NumMedia: "0", ...more }, sign);
  const list = async (filter = "all") => (await go(`/api/inbox?filter=${filter}`));
  const empty = (r) => r.status === 200 && /<Response><\/Response>/.test(r.text);

  const word = (Body) => { const t = incoming(new URLSearchParams({ MessageSid: id(1), From: from, Body })); return [t.keyword, t.quiet]; };
  ok("texts: keywords only count as the whole message", x([word(" Stop "), word("cancel"), word("yes"), word("please stop by"), word("HELP")]) === x([["stop", true], ["stop", false], ["start", false], [null, false], [null, false]]));
  ok("texts: something without a message id isn't one", incoming(new URLSearchParams({ From: from, Body: "hi" })) === null);

  sql("DELETE FROM sign_in_codes; DELETE FROM calls; DELETE FROM texts; DELETE FROM people");
  await go("/api/code", "POST");
  await go("/api/session", "POST", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });

  ok("texts: an unsigned request is refused and saves nothing", (await text(1, "hi", {}, false)).status === 403 && !(await list()).conversations.length);
  const mails = emails.length;
  let r = await text(1, "Is the furnace visit still on? Call six two oh, triple five, oh one six three");
  ok("texts: saved, and nothing is texted back", empty(r) && !r.text.includes("<Message"), x(r));
  await text(1, "Is the furnace visit still on? Call six two oh, triple five, oh one six three");
  let inbox = await list();
  const convo = inbox.conversations[0];
  ok("texts: one conversation that needs him, once even if Twilio repeats it", inbox.conversations.length === 1 && inbox.counts.needs === 1 && inbox.counts.missed === 0 && convo.outcome === "text" && convo.open === 1 && /furnace/.test(convo.reason) && convo.number === from && emails.length === mails, x(inbox));

  let found = await go("/api/search", "POST", { q: "furnace" });
  ok("texts: search finds the words", found.results.length === 1 && found.results[0].source === "text" && found.results[0].conversation === convo.id, x(found));
  ok("texts: search finds a number spoken in words, and the sender's", (await go("/api/search", "POST", { q: "620-555-0163" })).results.length === 1 && (await go("/api/search", "POST", { q: "555-0142" })).results.length === 1);

  ok("texts: Done closes it", (await go(`/api/messages/${id(1)}/done`, "PUT")).done === true && (await list()).counts.needs === 0);
  ok("texts: Reopen opens it", (await go(`/api/messages/${id(1)}/done`, "DELETE")).status === 200 && (await list()).counts.needs === 1);
  ok("texts: an unknown one can't be marked", (await go(`/api/messages/${id(99)}/done`, "PUT")).status === 404);

  // The same sender called before and was missed. The later text doesn't hide that.
  const call = "CA" + "7".repeat(32);
  sql(`INSERT INTO calls (id, business_id, person_id, from_number, to_number, started_at, ended_at, outcome, updated_at)
    SELECT '${call}', 'consult-matt', id, number, '${to}', 1000, 2000, 'missed', 1 FROM people WHERE number = '${from}'`);
  inbox = await list("missed");
  ok("texts: a text after a missed call leaves it under Missed", inbox.counts.missed === 1 && inbox.conversations.length === 1 && inbox.conversations[0].outcome === "text", x(inbox));
  let one = await go(`/api/conversations/${convo.id}`);
  ok("texts: calls and texts share one conversation, oldest first", one.calls.map((c) => c.id).join() === [call, id(1)].join() && one.calls[1].messages[0].kind === "text" && !one.optedOut, x(one));

  await text(2, "STOP");
  one = await go(`/api/conversations/${convo.id}`);
  ok("texts: STOP is remembered and asks nothing of him", one.optedOut === true && one.calls.at(-1).messages[0].done === true && (await list()).conversations[0].open === 1, x(one));
  await new Promise((r) => setTimeout(r, 10));
  await text(3, "START");
  ok("texts: START opts back in", (await go(`/api/conversations/${convo.id}`)).optedOut === false);

  await text(4, "", { NumMedia: "2", MessageSid: id(4, "MM"), From: "22395" });
  inbox = await list();
  const short = inbox.conversations.find((c) => c.number === "22395");
  ok("texts: a short code with only pictures still shows", short?.reason === "Sent an attachment" && (await go(`/api/conversations/${short.id}`)).calls[0].messages[0].media === 2, x(inbox));

  await go("/api/line/blocked", "PUT", { number: "+15555550177" });
  await text(5, "win a prize", { From: "+15555550177" });
  const spam = (await list()).conversations.find((c) => c.number === "+15555550177");
  ok("texts: a blocked number's text is kept and asks nothing of him", spam?.blocked && spam.open === 0, x(spam));
  await go("/api/line/blocked", "DELETE", { number: "+15555550177" });

  ok("texts: in the data download", (await go("/api/download/texts")).rows.length === 5);
  sql("DELETE FROM texts");
  ok("texts: deleting them clears search", (await go("/api/search", "POST", { q: "furnace" })).results.length === 0);

  sql("ALTER TABLE texts RENAME TO texts_gone");
  const before = emails.length;
  r = await text(6, "are you there");
  ok("texts: if it can't be saved it is emailed instead", empty(r) && emails.length === before + 1 && emails.at(-1).text.includes("are you there"), x(r));
  sql("ALTER TABLE texts_gone RENAME TO texts");
}
