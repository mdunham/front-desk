// Topics: the list, tags from the assistant and from rules, and Matthew's corrections. Run by run.mjs.
export async function topicsTests({ BASE, ok, emails, sql, post, mk, call, seen }) {
  const jar = {}, x = JSON.stringify, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const go = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.207", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  ok("topics: closed without signing in", (await go("POST", "/api/topics", { name: "x" })).status === 401);
  sql("DELETE FROM sign_in_codes");
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });
  await go("PUT", "/api/line", { name: "callsPerDay", value: 100 });
  const publish = async (data) => {
    const base = (await go("GET", "/api/setup")).draft?.id ?? null;
    const saved = await go("PUT", "/api/setup/draft", { data, base });
    return saved.status === 200 ? go("POST", "/api/setup/publish", { draft: saved.draft.id }) : saved;
  };

  const phones = (await go("POST", "/api/topics", { name: "Phone assistants", hint: "Asks about missed calls." })).topic;
  const old = (await go("POST", "/api/topics", { name: "Old work" })).topic;
  await go("PUT", `/api/topics/${old.id}`, { name: "Old work", retired: true });
  const web = (await go("POST", "/api/topics", { name: "Websites" })).topic;
  ok("topics: two with one name are refused", (await go("POST", "/api/topics", { name: "websites" })).status === 409 && (await go("POST", "/api/topics", { name: " " })).status === 400);

  let r = await publish({ topicNotes: { [phones.id]: { facts: [{ title: "Setup time", text: "About a week." }], questions: ["How many calls a day?"] } } });
  ok("topics: facts and questions are published with the setup", r.status === 200 && r.live.data.topicNotes[phones.id].facts.length === 1, x(r));

  const c = await call("topic", { hangup: 9000 }), sid = c.p.CallSid;
  const told = seen().setup.systemInstruction.parts[0].text;
  ok("topics: the assistant gets the list in use, with its facts and questions", told.includes("- Phone assistants: Asks about missed calls.\n  - Setup time: About a week.") && told.includes("4. (Only if the call is about Phone assistants) How many calls a day?") && !told.includes("Old work") && seen().setup.tools[0].functionDeclarations.some((f) => f.name === "set_topic"), told);
  const answers = seen().msgs.find((m) => m.toolResponse)?.toolResponse.functionResponses.map((f) => f.response.result) ?? [];
  ok("topics: only names on the list are taken", /Noted/.test(answers[0]) && /isn't/.test(answers[1]) && /isn't/.test(answers[2]), x(answers));
  ok("topics: tagging in silence doesn't nudge or ring Matthew", seen().texts.length === 1 && /<Hangup/.test(c.after) && !/<Dial/.test(c.after), x([seen().texts, c.after]));
  const tags = async (id = sid) => (await go("GET", `/api/calls/${id}`)).call?.topics;
  await wait(500);
  ok("topics: the call is tagged, by the assistant", x(await tags()) === x([{ id: phones.id, name: "Phone assistants", by: "assistant" }]), x(await tags()));

  await go("PUT", `/api/topics/${phones.id}`, { name: "Call answering" });
  ok("topics: a rename shows on old calls", (await tags())[0].name === "Call answering");
  ok("topics: a retired or made-up topic can't be added", (await go("PUT", `/api/calls/${sid}/topics/${old.id}`)).status === 404 && (await go("PUT", `/api/calls/${sid}/topics/999`)).status === 404);
  await go("DELETE", `/api/calls/${sid}/topics/${phones.id}`);
  await go("PUT", `/api/calls/${sid}/topics/${web.id}`);
  ok("topics: Matthew's change is kept, and says it was him", x(await tags()) === x([{ id: web.id, name: "Websites", by: "owner" }]), x(await tags()));
  // Twilio asking again writes the call to the database once more, with the assistant's old tag still on it.
  await post("/dialed", { ...c.p, DialCallStatus: "no-answer" });
  await wait(700);
  ok("topics: a late save can't change it back", x((await tags()).map((t) => t.id)) === x([web.id]), x(await tags()));

  const mom = "+16205550142";
  r = await publish({ rules: [{ name: "Mom", who: { numbers: [mom] }, then: { answer: "voicemail", topic: web.id } }] });
  const q = { ...mk(), From: mom };
  await post("/voice", q);
  await wait(700);
  ok("topics: a rule tags the call, voicemail or not", x(await tags(q.CallSid)) === x([{ id: web.id, name: "Websites", by: "rule" }]), x([r.status, await tags(q.CallSid)]));
  const list = await go("GET", `/api/download/call_topics`);
  ok("topics: tags are in the download", list.rows?.length >= 2, x(list));
  await publish({});
}
