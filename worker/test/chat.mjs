// The text chat on the call page. Run by run.mjs, with a pretend text model.
import { DatabaseSync } from "node:sqlite";
import { runLine } from "../src/line.js";

// A chat that runs past midnight keeps its own count.
function midnight(ok) {
  const db = new DatabaseSync(":memory:");
  const sql = { exec(q, ...args) {
    if (!args.length && q.includes(";")) return void db.exec(q);
    const all = db.prepare(q).all(...args);
    return { toArray: () => all, one: () => all[0], [Symbol.iterator]: () => all[Symbol.iterator]() };
  } };
  const run = (...args) => runLine(sql, {}, args[0], args.slice(1)), t = Date.UTC(2026, 11, 10, 5, 50), next = t + 20 * 60e3; // 11:50 PM Central
  run("set", "web", true);
  run("chatArrive", "a", "web:1", t);
  for (let i = 0; i < 30; i++) run("chatReply", `chat:${i}`, 1, "a", "web:1", t);
  const fresh = run("chatArrive", "b", "web:2", next), why = run("chatReply", "chat:x", 1, "a", "web:1", next).why;
  ok("chat: midnight doesn't give a chat 30 more replies", !fresh.why && why === "long", String(why));
  for (let i = 0; i < 4; i++) run("chatArrive", `c${i}`, "web:3", t);
  ok("chat: but a new day does start a visitor's chats over", !run("chatArrive", "d", "web:3", next).why && !run("chatArrive", "e", "web:3", next).why);
}
export async function chatTests({ BASE, ok, emails, sql, writer, seen, script }) {
  midnight(ok);
  const jar = {}, x = JSON.stringify, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const go = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.231", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const set = (name, value) => go("PUT", "/api/line", { name, value });
  let n = 0;
  const someone = () => `192.0.2.${++n}`;
  const press = async (path, ip, body = {}, origin = BASE) => {
    const r = await fetch(BASE + path, { method: "POST", headers: { origin, "cf-connecting-ip": ip }, body: x(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const say = (text, ip, chat) => press("/web/chat", ip, { ...(chat && { id: chat.id, key: chat.key }), text });
  const until = async (f) => { let r; for (let i = 0; i < 24; i++, await wait(250)) if ((r = await f())) break; return r; };
  const asked = () => writer.asked.length, body = () => writer.asked.at(-1).body;
  const talk = (reply, more) => (writer.reply = { reply, action: "talk", ...more });

  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  await set("web", false); await set("off", false); writer.status = 200; talk("He builds phone assistants.");

  let was = asked(), ip = someone(), r = await say("Hi", ip);
  ok("chat: off with website calls, and the model isn't asked", r.why === "away" && !r.id && asked() === was, x(r));
  await set("web", true);
  ok("chat: another site can't start one, and nothing typed is refused", (await press("/web/chat", ip, { text: "Hi" }, "https://example.com")).status === 403 && (await say("  ", ip)).status === 400 && asked() === was);
  const html = await (await fetch(BASE + "/call")).text();
  ok("chat: the page greets as automated, with a transcript, before anything is typed", /I'm Matthew's automated assistant, and I keep a transcript/.test(html) && !html.includes("HELLO"));

  const before = (await go("GET", "/api/line")).costs, mail = emails.length;
  r = await say("What does Matthew do?", ip);
  const chat = r, system = body().systemInstruction.parts[0].text;
  ok("chat: answered, with one request to the model", r.reply === "He builds phone assistants." && r.action === "talk" && r.key && asked() === was + 1, x(r));
  ok("chat: the same setup as a call, told it's typed, and never the visitor's mark", /local developer in the Coffeyville/.test(system) && /in a text chat/.test(system) && !/live phone call/.test(system) && !x(body()).includes("web:"), system.slice(0, 200));
  talk("Sure. Is that right?");
  r = await say("Have him email pat@example.com", ip, chat);
  ok("chat: the whole conversation goes along, visitor first", x(body().contents.map((c) => [c.role, c.parts[0].text])) === x([["user", "What does Matthew do?"], ["model", "He builds phone assistants."], ["user", "Have him email pat@example.com"]]), x(body().contents));
  talk("Matthew will get it.", { action: "message", message: { name: "Pat Example", callback: "pat@example.com", reason: "Wants a phone assistant", answers: [{ number: 2, answer: "Missed calls" }] } });
  r = await say("Yes", ip, chat);
  ok("chat: a message is saved", r.action === "message", x(r));
  writer.reply = { ...writer.reply, message: { name: "Pat Example", callback: "Pat@example.com", reason: "Wants a phone assistant." } };
  r = await say("Yes, send it", ip, chat);
  const again = r.action;
  talk("Anything else?");
  r = await say("Thanks", ip, chat);
  ok("chat: it's told what is saved already", /Already saved for Matthew/.test(body().systemInstruction.parts[0].text));
  const costs = (await go("GET", "/api/line")).costs;
  ok("chat: counted at what it really cost, and not as a call", costs.assistant > before.assistant && costs.assistant - before.assistant < 10_000 && costs.today === before.today, x([before, costs]));
  ok("chat: someone without its key can't read or write in it", (await press("/web/chat", ip, { id: chat.id, key: "b".repeat(40), text: "Hi" })).status === 403);
  const row = await until(async () => (await go("GET", "/api/inbox?filter=needs")).conversations.find((c) => c.id === chat.id && c.tookMessage));
  ok("chat: in the inbox as a website chat, with its message", row?.chat && row.web && row.name === "Pat Example" && row.outcome === "assistant", x(row));
  ok("chat: it isn't shown as a live call", !(await go("GET", "/api/live")).calls.some((c) => c.id === chat.id));
  const mailed = await until(() => emails.length > mail && emails.at(-1));
  await wait(1500);
  ok("chat: one email once it goes quiet, with the message and the transcript", emails.length === mail + 1 && /Message from Pat Example/.test(mailed.subject) && /TRANSCRIPT\nAssistant: Hi, I'm Matthew's automated[^]*Caller: What does Matthew do\?/.test(mailed.text) && /Missed calls/.test(mailed.text) && !mailed.text.includes("web:"), x(mailed));
  const c = sql(`SELECT * FROM calls WHERE id = '${chat.id}'`)[0];
  ok("chat: it's over in the database then, with every line", c.chat === 1 && c.ended_at && sql(`SELECT count(*) AS n FROM transcript_lines WHERE call_id = '${chat.id}'`)[0].n === 11, x(c));
  ok("chat: the same message again isn't saved twice", again === "message" && sql(`SELECT count(*) AS n FROM messages WHERE call_id = '${chat.id}'`)[0].n === 1);
  r = await say("One more thing", ip, chat);
  ok("chat: they can still carry on", r.reply === "Anything else?" && body().contents.length === 11, x(r));

  talk("Matthew will get it.", { action: "message", message: { name: "Pat", reason: "Another thing" } });
  await say("Two", ip, chat); writer.reply.message.reason = "A third thing"; await say("Three", ip, chat); writer.reply.message.reason = "A fourth thing";
  r = await say("Four", ip, chat);
  ok("chat: a fourth message isn't promised, and the page offers the form", r.why === "full" && !r.reply && (await press("/web/message", ip, { id: chat.id, key: chat.key, name: "Pat", contact: "620-555-0100", message: "Four" })).sent, x(r));

  // On to a call, which knows what was typed.
  script("ok"); r = await press("/web/call", ip, { chat: { id: chat.id, key: chat.key } });
  ok("chat: a call from it starts with what was typed", r.key && !r.why && !!(await until(() => /What does Matthew do\?/.test(x(seen().setup)))), x(r));
  const stranger = await press("/web/call", someone(), { chat: { id: chat.id, key: "c".repeat(40) } }); await wait(500);
  ok("chat: nobody else's call does", stranger.key && !/What does Matthew do\?/.test(x(seen().setup)));

  // Trouble.
  ip = someone(); let sent = emails.length;
  talk("Get out and call 911.", { action: "message", message: { name: "", reason: "Smells gas", urgent: true } });
  const gas = await say("I smell gas right now", ip);
  ok("chat: an urgent message is emailed at once", !!(await until(() => emails.slice(sent).some((m) => /^URGENT: Message from a website visitor/.test(m.subject)))), x(emails.at(-1)));
  talk("Matthew will get it.", { action: "message" });
  r = await say("Tell him hi", ip, gas);
  ok("chat: it can't promise a message that isn't there", r.why === "trouble" && !r.reply, x(r));
  writer.status = 429; r = await say("Hello?", ip, gas); writer.status = 200;
  ok("chat: at Google's limit the page is told, and the words are kept", r.why === "trouble" && !!(await until(() => sql(`SELECT text FROM transcript_lines WHERE call_id = '${gas.id}' AND text = 'Hello?'`)[0])), x(r));
  talk("Here now.", { action: "owner" });
  const both = await Promise.all([say("Are you there?", ip, gas), say("Are you there?", ip, gas)]);
  ok("chat: one reply at a time", both.filter((b) => b.reply).length === 1 && both.some((b) => b.why === "wait") && both.some((b) => b.action === "owner"), x(both));
  ok("chat: a written message goes with it", (await press("/web/message", ip, { id: gas.id, key: gas.key, name: "Pat", contact: "620-555-0100", message: "Call me" })).sent);

  // Limits.
  const visitor = sql(`SELECT from_number AS n FROM calls WHERE id = '${gas.id}'`)[0].n;
  await go("PUT", "/api/line/blocked", { number: visitor }); was = asked();
  ok("chat: a blocked visitor gets no reply, in an old chat or a new one", (await say("Hi", ip, gas)).why === "away" && (await say("Hi", ip)).why === "away" && asked() === was);
  await go("DELETE", "/api/line/blocked", { number: visitor });
  await set("off", true); ok("chat: the line's off switch stops it", (await say("Hi", ip, gas)).why === "away" && asked() === was); await set("off", false);
  talk("Yes.");
  ip = someone(); const long = await say("1", ip); let last;
  for (let i = 0; i < 30; i++) last = await say("more", ip, long);
  ok("chat: 30 replies in one chat", last.why === "long" && asked() === was + 30, x([last, asked() - was]));
  const next = await say("1", ip); for (let i = 0; i < 30; i++) last = await say("more", ip, next);
  ok("chat: 60 a day for one visitor", asked() === was + 60, `${asked() - was}`);
  const third = await say("1", ip);
  ok("chat: then they're told to leave a message", third.why === "many" && asked() === was + 60, x(third));
  for (let i = 0; i < 3 && !third.stop; i++) last = await say("1", ip);
  ok("chat: five a day for one visitor", last.why === "many" && !last.id, x(last));
  for (let k = 0; k < 3; k++) { const who = someone(); for (let j = 0; j < 2; j++) { const one = await say("1", who); for (let i = 0; i < 29; i++) last = await say("more", who, one); } }
  ok("chat: 200 replies a day for everyone, which leaves room for Matthew's own tools", last.why === "many" && asked() <= 230 + was && (await say("1", someone())).why === "many", x([last, asked() - was]));
  await set("web", false);
}
