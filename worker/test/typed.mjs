// "Test by typing". Run from describe.mjs, which shares the pretend text model and its daily limit.
export async function typedTests({ BASE, ok, emails, sql, writer }) {
  const jar = {}, x = JSON.stringify, CALLER = "+16205550176";
  const go = async (method, path, body, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.208", cookie: Object.entries(jar).map((c) => c.join("=")).join("; "), ...headers }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const test = (body) => go("POST", "/api/setup/test", body);
  const made = writer.asked.length;
  ok("test: needs a signed-in session", (await test({ question: "hi" })).status === 401 && writer.asked.length === made);
  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  ok("test: another website can't ask", (await go("POST", "/api/setup/test", { question: "hi" }, { origin: "https://example.com" })).status === 403);
  sql("DELETE FROM versions");
  const fact = (text) => ({ facts: [{ title: "Price", text }] });
  await go("PUT", "/api/setup/draft", { data: fact("Setup is 100."), base: null });
  await go("POST", "/api/setup/publish", { draft: (await go("GET", "/api/setup")).draft.id });
  const rules = [
    { name: "Nights", who: { numbers: [CALLER] }, when: { from: "22:00", to: "23:00" }, then: { answer: "voicemail" } },
    { name: "Regular", who: { numbers: [CALLER] }, then: { answer: "assistant", greetingOpen: "Hi again." } },
  ];
  await go("PUT", "/api/setup/draft", { data: { ...fact("Setup is 500. Cell (620) 555-0142."), rules }, base: null });
  const draft = (await go("GET", "/api/setup")).draft.id;
  const ask = (more) => test({ question: "Is setup free? Call 620-555-0188.", number: CALLER, draft, ...more });
  ok("test: nothing typed, too much, or a bad number or time never reaches the model", (await ask({ question: " " })).status === 400 && (await ask({ question: "a".repeat(301) })).status === 400 && (await ask({ number: "12" })).status === 400 && (await ask({ when: { day: 9 } })).status === 400 && (await ask({ draft: draft - 1 })).status === 409 && writer.asked.length === made);

  writer.reply = { answers: [{ question: "changed", answer: "No, it's 500. Ring N1.", action: "talk" }, { question: "Any setup fee?", answer: "500.", action: "transfer" }, { question: "Cost to start?", answer: "500.", action: "hang up" }] };
  let r = await ask({ when: { day: 2, time: "12:00" } });
  const sent = x(writer.asked.at(-1));
  ok("test: the question and two more ways of asking are answered", r.status === 200 && r.runs.length === 3 && r.runs[0].question.startsWith("Is setup free?") && r.runs[1].question === "Any setup fee?" && r.runs[1].action === "transfer" && r.runs[2].action === "talk", x(r));
  ok("test: the draft is used, with the caller's rule", r.rule === "Regular" && r.greeting.startsWith("Hi again.") && sent.includes("Setup is 500") && !sent.includes("Setup is 100"), x(r));
  ok("test: no phone number goes to the model, and it comes back", !/555[-) ]*0(142|176|188)/.test(sent) && r.runs[0].answer.includes("555"), sent.slice(0, 600));
  ok("test: it saves nothing and calls nobody", (await go("GET", "/api/setup")).draft.id === draft && !sql("SELECT 1 FROM calls WHERE from_number LIKE '%5550176'").length);
  const asked = writer.asked.length;
  r = await ask({ when: { day: 2, time: "22:30" } });
  ok("test: the picked time chooses the rule, and voicemail asks the model nothing", r.status === 200 && r.rule === "Nights" && !r.runs.length && /voicemail/.test(r.notes.join()) && writer.asked.length === asked, x(r));
  await go("PUT", "/api/line/blocked", { number: CALLER });
  r = await ask({});
  ok("test: a blocked number asks the model nothing", !r.runs.length && /blocked/.test(r.notes.join()) && writer.asked.length === asked, x(r));
  await go("DELETE", "/api/line/blocked", { number: CALLER });
  writer.reply = "not a form";
  ok("test: an answer that can't be read says so", (await ask({})).status === 502);
  sql("DELETE FROM versions");

  // Checked again once the day's text model requests are used up.
  return async () => {
    const before = writer.asked.length;
    r = await test({ question: "Setup?", draft: null });
    ok("test: it shares the daily limit", r.status === 409 && /today/.test(r.error) && writer.asked.length === before, x(r));
  };
}
