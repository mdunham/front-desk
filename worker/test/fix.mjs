// "Fix this answer". Run from describe.mjs, which shares the pretend text model and its daily limit.
import { askModel } from "../src/describe.js";
import { textCost } from "../src/prices.js";

export async function fixTests({ BASE, ok, emails, sql, writer }) {
  const jar = {}, x = JSON.stringify;
  const go = async (method, path, body, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.207", cookie: Object.entries(jar).map((c) => c.join("=")).join("; "), ...headers }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  // A very long setup sets aside more, so it can't start with too little of the month's limit left.
  let held;
  await askModel({ CALL: { idFromName: (n) => n, get: () => ({ line: async (method, id, most) => ((held = most), { why: "month" }) }) } }, "é".repeat(30000), {}, "fix");
  ok("fix: a long setup sets aside the most it could cost", held >= textCost({ promptTokenCount: 60000, candidatesTokenCount: 2000 }), held);
  const find = (right) => go("POST", "/api/setup/fix", { right }), save = (body) => go("POST", "/api/setup/fix/save", body);
  const made = writer.asked.length;
  ok("fix: needs a signed-in session", (await find("hi")).status === 401 && (await save({})).status === 401 && writer.asked.length === made);
  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  ok("fix: another website can't save", (await go("POST", "/api/setup/fix/save", { key: "new" }, { origin: "https://example.com" })).status === 403);
  sql("DELETE FROM versions");
  let r;
  const facts = [{ title: "Prices", text: "149 a month, setup is free." }, { title: "Offer", text: "Free setup. Call (620) 555-0142." }, { title: "Visits", text: "He visits." }];
  await go("PUT", "/api/setup/draft", { data: { facts }, base: null });
  await go("POST", "/api/setup/publish", { draft: (await go("GET", "/api/setup")).draft.id });
  writer.reply = { fact: "F1", title: "Renamed", text: "149 a month, setup is 500. Call N1.", conflicts: [{ fact: "F2", why: "It says setup is free, call N1." }, { fact: "F1", why: "itself" }, { fact: "F9", why: "made up" }] };
  r = await find("Setup is 500. Call 620-555-0188.");
  const sent = x(writer.asked.at(-1));
  ok("fix: one fact is picked and the one that disagrees is named", r.checked && r.pick === "all:0" && r.title === "Prices" && x(r.conflicts) === x([{ key: "all:1", why: "It says setup is free, call (620) 555-0142." }]), x(r));
  ok("fix: no phone number goes to the model", !/555[-) ]*0(142|188)/.test(sent) && sent.includes("N1") && sent.includes("N2"), sent.slice(0, 400));
  ok("fix: finding saves nothing", (await go("GET", "/api/setup")).draft === null);
  const was = { title: facts[0].title, text: facts[0].text };
  ok("fix: a fact that changed since is left alone", (await save({ key: "all:0", was: { ...was, text: "old" }, title: "Prices", text: "x" })).status === 409);
  ok("fix: an empty fact is refused", (await save({ key: "all:0", was, title: "Prices", text: " " })).status === 400);
  r = await save({ key: "all:0", was, title: "Prices", text: "Setup is 500." });
  let now = await go("GET", "/api/setup");
  ok("fix: one fact changes in the draft, not for callers", r.saved && x(now.draft.data.facts) === x([{ title: "Prices", text: "Setup is 500." }, ...facts.slice(1)]) && x(now.live.data.facts) === x(facts), x(now.draft));
  r = await save({ key: "new", title: "Parking", text: "Free parking." });
  now = await go("GET", "/api/setup");
  ok("fix: a new fact is added to the draft", r.saved && now.draft.data.facts.length === 4 && now.draft.data.facts[3].title === "Parking", x(now.draft));

  const topic = (await go("POST", "/api/topics", { name: "Fix topic" })).topic.id;
  const rules = [{ name: "Vendors", who: { kind: "first" }, then: { facts: [{ title: "Hours", text: "Nine to five." }] } }];
  await go("PUT", "/api/setup/draft", { data: { ...now.draft.data, rules, topicNotes: { [topic]: { facts: [{ title: "Setup", text: "Free." }] } } }, base: now.draft.id });
  const a = await save({ key: `topic:${topic}:0`, was: { title: "Setup", text: "Free." }, title: "Setup", text: "500." });
  const b = await save({ key: "rule:0:0", was: rules[0].then.facts[0], title: "Hours", text: "Eight to five." });
  now = await go("GET", "/api/setup");
  ok("fix: a topic's fact and a rule's fact can be fixed", a.saved && b.saved && now.draft.data.topicNotes[topic].facts[0].text === "500." && now.draft.data.rules[0].then.facts[0].text === "Eight to five.", x(now.draft));
  await go("PUT", `/api/topics/${topic}`, { name: "Fix topic", retired: true });

  writer.status = 500;
  r = await find("Anything");
  ok("fix: if the model fails he picks by hand", r.status === 200 && r.checked === false && r.facts.length > 0, x(r));
  writer.status = 200; writer.reply = { fact: "F99", title: "x", text: "y" };
  ok("fix: a fact it made up is never used", (await find("Anything")).pick === null);
  sql("DELETE FROM versions");

  // Checked again once the day's text model requests are used up.
  return async () => {
    const asked = writer.asked.length;
    r = await find("Setup is 500.");
    ok("fix: at the daily limit he still gets the facts to pick from", r.status === 200 && r.checked === false && r.pick === null && r.facts.length === 6 && writer.asked.length === asked, x(r).slice(0, 300));
  };
}
