// Caller rules. Run by run.mjs.
import { WebSocket } from "ws";
import { planFor } from "../src/setup.js";
import { explain } from "../src/rules.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const MOM = "+16205550142", SUPPLIER = "+16205550143", BOTH = "+16205550144";

// Which rule a call gets, worked out without any server.
export function matchingTests(ok) {
  const env = { VOICE: "v" }, rule = (name, who, more) => ({ name, who, then: {}, ...more });
  const picked = (rules, from, now, before, groups) => planFor(env, { id: 1, data: { rules, groups } }, { from, to: "+16205550999" }, now, before).rule;
  // Central time is UTC-6 in winter and UTC-5 in summer.
  const at = (iso) => Date.parse(iso);
  const x = JSON.stringify;

  let rules = [rule("first", { numbers: [MOM] }), rule("second", { numbers: [MOM, BOTH] })];
  ok("rules: two match, only the first is used", picked(rules, MOM) === "first" && picked(rules, BOTH) === "second" && picked(rules, SUPPLIER) === null);
  ok("rules: one that's off is skipped", picked([{ ...rules[0], off: true }, rules[1]], MOM) === "second");
  ok("rules: a named group", picked([rule("s", { group: "Suppliers" })], SUPPLIER, 0, false, [{ name: "Suppliers", numbers: [SUPPLIER] }]) === "s");

  rules = [rule("list", { numbers: [MOM] }), rule("new", { kind: "first" }), rule("again", { kind: "returning" }), rule("hidden", { kind: "withheld" })];
  ok("rules: a withheld number only matches the withheld rule", ["+266696687", "+7378742833", "anonymous", ""].every((n) => picked(rules, n, 0, false) === "hidden"));
  ok("rules: first-time and returning callers", picked(rules, SUPPLIER, 0, false) === "new" && picked(rules, SUPPLIER, 0, true) === "again");
  ok("rules: with no history to go on, neither matches", picked(rules, SUPPLIER) === null);

  // Friday 10 PM to 6 AM. December 25, 2026 is a Friday.
  const night = [rule("night", { numbers: [MOM] }, { when: { days: [5], from: "22:00", to: "06:00" } })];
  const got = (iso) => picked(night, MOM, at(iso));
  ok("rules: hours across midnight belong to the day they start", got("2026-12-25T22:00:00-06:00") === "night" && got("2026-12-26T03:00:00-06:00") === "night", x([got("2026-12-25T22:00:00-06:00"), got("2026-12-26T03:00:00-06:00")]));
  ok("rules: and not the night before or after, or at closing time", !got("2026-12-25T03:00:00-06:00") && !got("2026-12-26T23:00:00-06:00") && !got("2026-12-26T06:00:00-06:00") && !got("2026-12-25T21:59:00-06:00"));
  const day = [rule("day", { numbers: [MOM] }, { when: { from: "08:00", to: "17:00" } })];
  ok("rules: 8 AM is Central, before and after the clocks change", picked(day, MOM, at("2027-03-13T14:00:00Z")) === "day" && !picked(day, MOM, at("2027-03-13T13:30:00Z")) && picked(day, MOM, at("2027-03-14T13:00:00Z")) === "day" && !picked(day, MOM, at("2027-03-14T12:59:00Z")));
  const early = [rule("early", { numbers: [MOM] }, { when: { from: "01:00", to: "02:00" } })];
  ok("rules: the hour that happens twice matches both times", picked(early, MOM, at("2026-11-01T06:30:00Z")) === "early" && picked(early, MOM, at("2026-11-01T07:30:00Z")) === "early" && !picked(early, MOM, at("2026-11-01T08:00:00Z")));

  const plan = planFor(env, { id: 1, data: { rules: [rule("Secret rule name", { numbers: [MOM] }, { then: { greetingOpen: "Hi Mom.", facts: [{ title: "Hours", text: "Always." }], urgent: true, minutes: 3 } })] } }, { from: MOM });
  ok("rules: what it changes, and the automated notice stays", plan.greeting.startsWith("Hi Mom. I'm Matthew's automated assistant") && plan.instructions.includes("- Hours: Always.") && !plan.instructions.includes("500 dollars") && plan.urgent && plan.minutes === 3 && !plan.instructions.includes("Secret rule name"), x(plan.greeting));
}

// "Try a number" says what happened to every rule.
export function explainTests(ok) {
  const rules = [
    { name: "Off", off: true, who: { numbers: [MOM] }, then: {} },
    { name: "Suppliers", who: { group: "Suppliers" }, then: {} },
    { name: "Nights", who: { numbers: [MOM] }, when: { days: [5], from: "22:00", to: "06:00" }, then: {} },
    { name: "Mom", who: { numbers: [MOM] }, then: {} },
    { name: "Later", who: { numbers: [MOM] }, then: {} },
  ];
  const got = (time) => explain({ rules, groups: [{ name: "Suppliers", numbers: [SUPPLIER] }] }, MOM, time, false);
  const noon = got({ day: 1, time: "12:00" }), x = JSON.stringify(noon);
  ok("try: the first match is used, and each rule says why or why not", noon.rule === "Mom" && /off/i.test(noon.checks[0].why) && /group "Suppliers"/.test(noon.checks[1].why) && /day or at this time/.test(noon.checks[2].why) && /used/.test(noon.checks[3].why) && /above/.test(noon.checks[4].why), x);
  ok("try: a chosen day and time is read as Central, across midnight", got({ day: 6, time: "03:00" }).rule === "Nights" && got({ day: 5, time: "03:00" }).rule === "Mom");
}

export async function rulesTests({ BASE, ok, emails, sql, post, mk, seen }) {
  const jar = {}, x = JSON.stringify;
  const go = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.205", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  let version = (await go("GET", "/api/setup")).draft?.id ?? null;
  const publish = async (data) => {
    const saved = await go("PUT", "/api/setup/draft", { data, base: version });
    if (saved.status !== 200) return saved;
    version = null;
    return go("POST", "/api/setup/publish", { draft: saved.draft.id });
  };
  const from = (number) => ({ ...mk(), From: number });
  await go("PUT", "/api/line", { name: "hidden", value: "answer" }); // the line tests leave withheld callers blocked
  const called = (sid) => sql(`SELECT rule, version_id, outcome FROM calls WHERE id = '${sid}'`)[0] || {};

  const nobody = { name: "x", who: { numbers: [MOM] }, then: {} };
  const refused = await Promise.all([
    [{ ...nobody, then: { rules: [] } }], [{ ...nobody, then: { allowPayments: true } }], [{ ...nobody, who: {} }],
    [{ ...nobody, when: { from: "09:00" } }], [{ ...nobody, who: { group: "Nobody" } }], [{ ...nobody, then: { minutes: 60 } }],
  ].map((rules) => go("PUT", "/api/setup/draft", { data: { rules }, base: version })));
  ok("rules: ones that make no sense are refused", refused.every((r) => r.status === 400), x(refused.map((r) => r.status)));

  const live = await publish({ rules: [
    { name: "Mom", who: { numbers: [MOM] }, then: { answer: "assistant", greetingOpen: "Hi there, family.", urgent: true } },
    { name: "Suppliers", who: { group: "Suppliers" }, then: { answer: "voicemail", urgent: true } },
    { name: "Ring me", who: { numbers: [BOTH] }, then: { answer: "ring" } },
    { name: "Hidden", who: { kind: "withheld" }, then: { answer: "voicemail" } },
  ], groups: [{ name: "Suppliers", numbers: [SUPPLIER, MOM] }] });
  ok("rules: published", live.status === 200 && live.live.data.rules.length === 4, x(live));

  // Picks up the live audio, says nothing or presses a key, and returns what Twilio does next.
  const talk = async (twiml, q, key) => {
    const w = new WebSocket(twiml.match(/url="([^"]+)"/)[1]);
    await new Promise((r, j) => { w.on("open", r); w.on("error", j); });
    w.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", customParameters: { from: q.From } } }));
    await wait(400);
    if (key) w.send(JSON.stringify({ event: "dtmf", streamSid: "MZ1", dtmf: { digit: key } })); else { w.send(JSON.stringify({ event: "stop" })); w.close(); }
    await new Promise((r) => w.on("close", r));
    await wait(300);
    return (await post("/after", q)).text;
  };

  let q = from(MOM);
  seen().first = undefined;
  let v = await post("/voice", q);
  ok("rules: assistant first, so the cell doesn't ring", /<Stream/.test(v.text) && !/<Dial/.test(v.text), v.text);
  let after = await talk(v.text, q, "0");
  ok("rules: the rule's greeting is what the caller hears", seen().first?.includes("Hi there, family. I'm Matthew's automated assistant"), seen().first);
  ok("rules: and 0 still rings Matthew", /<Dial/.test(after), after);
  await wait(500);
  ok("rules: the call records its rule and version", called(q.CallSid).rule === "Mom" && called(q.CallSid).version_id === live.live.id, x(called(q.CallSid)));
  const seenIt = await go("GET", `/api/calls/${q.CallSid}`);
  ok("rules: and the transcript screen is told", seenIt.call?.rule === "Mom", x(seenIt));

  q = from(SUPPLIER);
  v = await post("/voice", q);
  ok("rules: straight to voicemail, offering 0, with no ring and no assistant", /Press 0 to try Matthew/.test(v.text) && /<Record/.test(v.text) && !/<Dial|<Stream/.test(v.text), v.text);
  v = await post("/zero", { ...q, Digits: "0" });
  ok("rules: 0 before the tone rings Matthew", /<Dial/.test(v.text), v.text);
  v = await post("/recorded?rule=1", { ...q, Digits: "0", RecordingUrl: "https://api.twilio.com/x", RecordingDuration: "4" });
  ok("rules: 0 while recording rings Matthew, and what was said is kept", /<Dial/.test(v.text) && emails.at(-1).subject === `URGENT: Voicemail from ${SUPPLIER}`, v.text + x(emails.at(-1)));
  await wait(500);
  const urgent = sql(`SELECT urgent FROM messages WHERE call_id = '${q.CallSid}'`)[0];
  ok("rules: an urgent rule marks the voicemail urgent", urgent?.urgent === 1 && called(q.CallSid).rule === "Suppliers", x([urgent, called(q.CallSid)]));

  q = from(BOTH);
  v = await post("/voice", q);
  ok("rules: ring me first", /<Dial[^>]*action="\/ai"/.test(v.text), v.text);
  v = await post("/ai", { ...q, DialCallStatus: "no-answer" });
  ok("rules: 0 works after the cell didn't answer", /<Dial/.test(await talk(v.text, q, "0")));

  v = await post("/voice", from("+266696687"));
  ok("rules: a withheld number gets its rule, and can still press 0", /Press 0 to try Matthew/.test(v.text), v.text);

  // A rule published while the cell is still ringing waits for the next call.
  q = from(BOTH);
  await post("/voice", q);
  await publish({ greetingOpen: "Changed while ringing." });
  seen().first = undefined;
  v = await post("/ai", { ...q, DialCallStatus: "no-answer" });
  await talk(v.text, q);
  ok("rules: a call keeps the plan it arrived with", seen().first?.includes("Hi, thanks for calling"), seen().first);

  // Has this number called before? The call that's arriving doesn't count.
  await publish({ rules: [{ name: "New", who: { kind: "first" }, then: { answer: "voicemail" } }, { name: "Back", who: { kind: "returning" }, then: { answer: "voicemail" } }] });
  const one = from("+16205550177"), two = from("+16205550177");
  await post("/voice", one); await wait(700); await post("/voice", two); await wait(700);
  ok("rules: first call, then a returning caller", called(one.CallSid).rule === "New" && called(two.CallSid).rule === "Back", x([called(one.CallSid), called(two.CallSid)]));
  await publish({});

  // What the screen sends: numbers typed any usual way, and "Try a number".
  const typed = { rules: [{ name: "Mom", who: { numbers: ["(620) 555-0142"] }, then: {} }, { name: "Pals", who: { group: "Pals" }, then: {} }], groups: [{ name: "Pals", numbers: ["620.555.0143"] }] };
  const tried = (number, more) => go("POST", "/api/setup/try", { ...typed, number, ...more });
  let t = await tried("620-555-0143");
  ok("try: answers for the rules on the screen, without saving them", t.status === 200 && t.rule === "Pals" && t.number === SUPPLIER && !(await go("GET", "/api/setup")).draft, x(t));
  t = await tried("");
  ok("try: an empty number is a withheld one", t.status === 200 && t.rule === null && t.number === null, x(t));
  ok("try: half a number or half a time is refused", (await tried("555")).status === 400 && (await tried(MOM, { when: { day: 1 } })).status === 400);
  await go("PUT", "/api/line/blocked", { number: MOM });
  t = await tried(MOM);
  ok("try: a blocked number is said to be blocked first", /blocked/.test(t.first), x(t));
  await go("DELETE", "/api/line/blocked", { number: MOM });
  const bad = await go("PUT", "/api/setup/draft", { data: { rules: [{ name: "Mom", who: { numbers: ["12"] }, then: {} }] }, base: version });
  ok("rules: a number that isn't one is named", bad.status === 400 && /"12" in the rule "Mom"/.test(bad.error), x(bad));
  const saved = await publish(typed);
  ok("rules: typed numbers are saved in one form", saved.live?.data.rules[0].who.numbers[0] === MOM && saved.live.data.groups[0].numbers[0] === SUPPLIER, x(saved));
  await publish({});

  // The phone company vouching for a number is kept with the call and shown, nothing more.
  const vouched = { ...from("+16205550166"), StirVerstat: "TN-Validation-Passed-A" }, not = { ...from("+16205550167"), StirVerstat: "TN-Validation-Passed-B" };
  await post("/voice", vouched); await post("/voice", not); await wait(700);
  const marks = await Promise.all([vouched, not].map(async (c) => (await go("GET", `/api/calls/${c.CallSid}`)).call?.verified));
  ok("verified: only a full pass is marked", marks[0] === true && marks[1] === false, x(marks));
}
