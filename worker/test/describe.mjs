// "Describe a rule". Run by run.mjs, with a pretend text model.
import { fixTests } from "./fix.mjs";
import { typedTests } from "./typed.mjs";
const MOM = "+16205550142";

export async function describeTests({ BASE, ok, emails, sql, writer }) {
  const jar = {}, x = JSON.stringify;
  const go = async (method, path, body, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.206", cookie: Object.entries(jar).map((c) => c.join("=")).join("; "), ...headers }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const say = (text, groups) => go("POST", "/api/setup/describe", { text, groups });
  ok("describe: needs a signed-in session", (await say("hi")).status === 401 && !writer.asked.length);
  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  ok("describe: another website can't ask", (await go("POST", "/api/setup/describe", { text: "hi" }, { origin: "https://example.com" })).status === 403 && !writer.asked.length);
  ok("describe: nothing typed, or too much, never reaches the model", (await say("  ")).status === 400 && (await say("a".repeat(601))).status === 400 && !writer.asked.length);

  const assistant = async () => (await go("GET", "/api/line")).costs.assistant;
  const before = await assistant(), had = (await go("GET", "/api/setup")).draft;
  writer.reply = { name: "Mom", numbers: ["N1"], days: [5, 6], from: "22:00", to: "06:00", answer: "assistant", urgent: true, greetingOpen: "Hi Mom.", accept: { key: "1" }, facts: [{ title: "x", text: "y" }] };
  let r = await say("Weekend nights, when (620) 555-0142 calls, answer as Hi Mom and mark it urgent");
  const sent = x(writer.asked.at(-1));
  ok("describe: the form is filled in", r.status === 200 && x(r.rule) === x({ name: "Mom", who: { numbers: [MOM] }, when: { days: [5, 6], from: "22:00", to: "06:00" }, then: { answer: "assistant", urgent: true, greetingOpen: "Hi Mom." } }), x(r));
  ok("describe: the number never goes to the model", !/555-?0142/.test(sent) && sent.includes("when N1 calls") && sent.includes('"key":"k"') && sent.includes("gemini-3.5-flash-lite:generateContent"), sent.slice(0, 300));
  ok("describe: nothing is saved", x((await go("GET", "/api/setup")).draft) === x(had));
  ok("describe: what it really cost is counted", (await assistant()) - before === 800, x([before, await assistant()]));

  writer.reply = { name: "Sup", group: "Suppliers", answer: "hang up", minutes: 90, from: "9am", voice: "no-such", cannot: "It can't send a text." };
  r = await say("Suppliers: hang up, text me, and accept the charges on a collect call", ["Suppliers"]);
  ok("describe: what doesn't fit is left out and said so", r.status === 200 && x(r.rule) === x({ name: "Sup", who: { group: "Suppliers" }, then: {} }) && r.notes.length === 6 && r.notes.some((n) => /collect/.test(n)), x(r));
  writer.reply = { name: "Nobody", group: "Made up", numbers: ["N7", "+16205550188"] };
  r = await say("Call from 555-0142 goes to voicemail");
  ok("describe: a number or group it made up is never used", r.status === 200 && x(r.rule.who) === x({ numbers: [] }) && r.notes.some((n) => /full phone number/.test(n)) && r.notes.some((n) => /Who/.test(n)) && !x(writer.asked.at(-1)).includes("0142"), x(r));

  let spent = await assistant();
  writer.status = 429;
  r = await say("Anyone");
  ok("describe: a refused request says so and costs nothing", r.status === 502 && (await assistant()) === spent, x(r));
  writer.status = 200; writer.reply = "not a form";
  ok("describe: an answer that isn't a form says so", (await say("Anyone")).status === 502);

  const atLimit = await fixTests({ BASE, ok, emails, sql, writer });
  const testAtLimit = await typedTests({ BASE, ok, emails, sql, writer });
  writer.reply = { name: "Anyone", kind: "first" };
  const made = writer.asked.length;
  const all = await Promise.all(Array.from({ length: 20 }, () => say("First-time callers")));
  ok("describe: at most 20 a day, even all at once", all.filter((a) => a.status === 200).length === 20 - made && writer.asked.length === 20 && all.some((a) => a.status === 409), x([made, writer.asked.length, all.map((a) => a.status)]));
  await atLimit();
  await testAtLimit();
}
