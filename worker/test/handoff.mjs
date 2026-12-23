// Handing a call Matthew is on to the assistant: the caller reaches it, and a refused move changes nothing.
import { createHash, randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import { marks } from "../src/handoff.js";

export async function handOffTests({ BASE, ok, sql, post, mk, placed, twilio, hold, seen }) {
  const token = randomBytes(32).toString("hex"), hashed = createHash("sha256").update(token).digest("hex");
  sql(`INSERT INTO sessions (business_id, token_hash, device, created_at, last_seen_at) VALUES ('consult-matt', '${hashed}', 'hand', ${Date.now()}, ${Date.now()})`);
  const api = async (path, method = "GET", body, cookie = `__Host-session=${token}`, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, cookie }, ...(body && { body: JSON.stringify(body) }) });
    return { status: r.status, ...(await r.json()) };
  };
  const set = (name, value) => api("/api/line", "PUT", { name, value });
  await set("monthlyLimit", 100);
  await set("callsPerDay", 100);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const hand = (p, ...a) => api(`/api/calls/${p.CallSid}/handoff`, "POST", undefined, ...a);
  const yours = async (p) => (await api("/api/live")).yours.find((c) => c.id === p.CallSid);
  const row = (p) => sql(`SELECT outcome, ended_at, owner_seconds, assistant_seconds FROM calls WHERE id = '${p.CallSid}'`)[0];
  const spent = async () => (await api("/api/line")).costs.assistant;

  // A call that rang Matthew's cell, where he pressed 1.
  const answered = async (p = mk()) => {
    await post("/voice", p);
    await post(`/screened?c=${p.CallSid}`, { ...mk(), Digits: "1" });
    await wait(700);
    return p;
  };
  // The audio line Twilio opens from the TwiML, kept until the test closes it.
  const listen = async (xml, p) => {
    hold();
    const w = new WebSocket(xml.match(/url="([^"]+)"/)[1]);
    await new Promise((r, j) => { w.on("open", r); w.on("error", j); });
    w.on("message", (d) => { const m = JSON.parse(d); if (m.event === "mark") w.send(JSON.stringify({ event: "mark", mark: m.mark })); });
    w.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", callSid: p.CallSid, customParameters: { from: p.From } } }));
    await wait(1500);
    return w;
  };

  let p = await answered();
  ok("hand off: the screen shows the call you're on", (await yours(p))?.from === p.From);
  ok("hand off: needs a sign-in", (await hand(p, "")).status === 401);
  ok("hand off: not from another website", (await hand(p, undefined, "https://elsewhere.example")).status === 403);
  ok("hand off: not a call you aren't on", (await hand(mk())).status === 409);
  ok("hand off: /handoff unasked is just voicemail", /<Record/.test((await post("/handoff", p)).text));

  let n = placed.length, before = await spent();
  twilio(400);
  let r = await hand(p);
  twilio(201);
  ok("hand off: if Twilio won't move the call, you keep it and nothing is set aside", r.status === 502 && !!(await yours(p)) && (await spent()) === before, JSON.stringify([r, before, await spent()]));

  n = placed.length;
  const both = await Promise.all([hand(p), hand(p)]);
  ok("hand off: two taps move the caller once", both.map((x) => x.status).sort().join() === "200,409" && placed.length === n + 1, JSON.stringify(both));
  ok("hand off: Twilio is asked to move the caller", placed.at(-1).url.endsWith(`/Calls/${p.CallSid}.json`) && placed.at(-1).form.Url.endsWith("/handoff"), JSON.stringify(placed.at(-1)));
  ok("hand off: sets the assistant's cost aside", (await spent()) > before);
  // Twilio reports the Dial the move ended, then asks for the new instructions.
  let v = await post("/ai", { ...p, DialCallStatus: "completed", DialCallDuration: "65" });
  ok("hand off: the ended Dial sends the caller on, not away", /<Redirect>\/handoff<\/Redirect>/.test(v.text), v.text);
  v = await post("/handoff", p);
  ok("hand off: the caller goes to the assistant", /<Stream/.test(v.text) && /<Redirect>\/after/.test(v.text), v.text);
  let w = await listen(v.text, p);
  ok("hand off: says it's automated and keeps a transcript", /Matthew asked me to take a message.*automated assistant.*transcript/.test(seen().first), seen().first);
  ok("hand off: told its one job", /HANDED OVER/.test(seen().setup.systemInstruction.parts[0].text));
  ok("hand off: now an assistant call, not yours", !(await yours(p)) && (await api("/api/live")).calls.some((c) => c.id === p.CallSid));
  n = placed.length;
  r = await hand(p);
  ok("hand off: a late tap from another device doesn't move them again", r.status === 409 && placed.length === n, JSON.stringify(r));
  seen().ws.send(Buffer.from(JSON.stringify({ serverContent: { inputTranscription: { text: "Tell him Joe called." } } })));
  await wait(400);
  w.send(JSON.stringify({ event: "stop" })); // the caller hangs up
  w.close();
  await wait(800);
  v = await post("/after", p);
  await wait(500);
  let got = row(p);
  ok("hand off: hangs up when the assistant is done, with both parts saved", /<Hangup\/>/.test(v.text) && got.outcome === "assistant" && got.owner_seconds === 65 && got.assistant_seconds >= 1 && !!got.ended_at, v.text + JSON.stringify(got));

  // The assistant had the call, Matthew took it, and hands it back.
  p = mk();
  w = await listen((await post("/ai", { ...p, DialCallStatus: "no-answer" })).text, p);
  seen().ws.send(Buffer.from(JSON.stringify({ serverContent: { inputTranscription: { text: "Can I talk to Matthew?" } } })));
  seen().ws.send(Buffer.from(JSON.stringify({ toolCall: { functionCalls: [{ id: "1", name: "transfer_to_owner", args: {} }] } })));
  await new Promise((done) => w.on("close", done));
  v = await post("/after", p);
  const action = v.text.match(/action="([^"]+)"/)[1];
  await post(`/screened?c=${p.CallSid}&r=1`, { ...mk(), Digits: "1" });
  await wait(700);
  ok("hand off: a call the assistant passed to you shows as yours", !!(await yours(p)), JSON.stringify(row(p)));
  r = await hand(p);
  v = await post(action, { ...p, DialCallStatus: "completed", DialCallDuration: "30" });
  ok("hand off: back again", r.status === 200 && /<Redirect>\/handoff/.test(v.text), JSON.stringify(r) + v.text);
  w = await listen((await post("/handoff", p)).text, p);
  seen().ws.send(Buffer.from(JSON.stringify({ toolCall: { functionCalls: [{ id: "2", name: "transfer_to_owner", args: {} }] } })));
  await new Promise((done) => w.on("close", done));
  v = await post("/after", p);
  ok("hand off: they can still ask for you", /<Dial[^>]*action="\/dialed"/.test(v.text), v.text);
  v = await post("/dialed", { ...p, DialCallStatus: "no-answer" });
  ok("hand off: and if you don't pick up, voicemail", /<Record/.test(v.text), v.text);
  await wait(500);
  const said = sql(`SELECT text FROM transcript_lines WHERE call_id = '${p.CallSid}' ORDER BY n`).map((l) => l.text).join(" ");
  ok("hand off: the transcript keeps both turns", /talk to Matthew.*Hi there/.test(said), said);

  p = await answered();
  await set("off", true);
  r = await hand(p);
  ok("hand off: not while the line is off", r.status === 409 && /off/.test(r.error), JSON.stringify(r));
  await set("off", false);

  // Taken over from the assistant, so Matthew joined through the queue.
  p = mk();
  w = await listen((await post("/ai", { ...p, DialCallStatus: "no-answer" })).text, p);
  w.close();
  await wait(800);
  await post(`/takeover/joined?c=${p.CallSid}`, mk());
  await wait(500);
  ok("hand off: a call you took over shows as yours", !!(await yours(p)), JSON.stringify(row(p)));
  r = await hand(p);
  v = await post(`/takeover/ended?c=${p.CallSid}`, { ...p, DialCallStatus: "completed", DialCallDuration: "20" });
  ok("hand off: from a taken-over call too", r.status === 200 && /<Redirect>\/handoff/.test(v.text), JSON.stringify(r) + v.text);
  w = await listen((await post("/handoff", p)).text, p);
  w.close();
  await wait(500);
}

// Twilio can report Matthew's phone dropping at any moment, so nothing may start the assistant before the
// money for it is set aside.
export async function handOffMarkTests(ok) {
  const kept = new Map([["ring", { round: 1, state: "owner", owner: true }]]), rec = { ownerAt: 1 };
  const call = {
    ctx: { storage: { get: async (k) => kept.get(k), put: async (k, v) => void kept.set(k, v), delete: async (k) => void kept.delete(k) } },
    record: async () => rec, save: async (more) => void Object.assign(rec, more),
  };
  await marks.start(call);
  ok("hand off: before the money is set aside, nothing can start the assistant", !(await marks.handed(call)) && kept.get("ring").owner === true);
  ok("hand off: and a second tap is already refused", (await marks.start(call)).why === "asked");
  ok("hand off: with the money set aside, it can", (await marks.ready(call)) === true && (await marks.handed(call)) && kept.get("ring").owner === false);
  await marks.release(call);
  ok("hand off: released, the call is as it was", !(await marks.handed(call)) && kept.get("ring").owner === true && rec.ownerAt === 1);
  await marks.start(call);
  rec.endedAt = 2; // he hung up while the money was being set aside
  ok("hand off: a call that ended meanwhile isn't handed over", (await marks.ready(call)) === false && !(await marks.handed(call)));
}
