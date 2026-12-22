// Taking over from the assistant: the assistant stays until Matthew presses 1, and no path strands anyone.
import { createHash, randomBytes } from "node:crypto";
import { WebSocket } from "ws";

export async function takeOverTests({ BASE, ok, sql, post, mk, placed, twilio, hold }) {
  const token = randomBytes(32).toString("hex"), hashed = createHash("sha256").update(token).digest("hex");
  sql(`INSERT INTO sessions (business_id, token_hash, device, created_at, last_seen_at) VALUES ('consult-matt', '${hashed}', 'take', ${Date.now()}, ${Date.now()})`);
  const api = async (path, method = "GET", cookie = `__Host-session=${token}`, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, cookie } });
    return { status: r.status, ...(await r.json()) };
  };
  // A call the assistant is on.
  const onCall = async () => {
    hold();
    const p = mk(), v = await post("/ai", { ...p, DialCallStatus: "no-answer" }), w = new WebSocket(v.text.match(/url="([^"]+)"/)[1]);
    await new Promise((r, j) => { w.on("open", r); w.on("error", j); });
    w.on("message", (d) => { const m = JSON.parse(d); if (m.event === "mark") w.send(JSON.stringify({ event: "mark", mark: m.mark })); });
    w.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", callSid: p.CallSid, customParameters: { from: p.From } } }));
    const mine = async () => (await api("/api/live")).calls.find((c) => c.id === p.CallSid);
    for (let i = 0; i < 40 && !(await mine())?.lines.length; i++) await new Promise((r) => setTimeout(r, 150));
    return { p, w, mine, take: (...a) => api(`/api/calls/${p.CallSid}/takeover`, "POST", ...a) };
  };
  // Twilio's requests go to the addresses it was given.
  const at = (address) => address.replace(BASE, "").replaceAll("&#38;", "&");
  const action = (xml, name = "action") => at(xml.match(new RegExp(`${name}="([^"]+)"`))[1]);

  let c = await onCall();
  ok("take over: needs a sign-in", (await c.take("")).status === 401);
  ok("take over: not from another website", (await c.take(undefined, "https://elsewhere.example")).status === 403);
  const spent = async () => (await api("/api/line")).costs.calls, before = await spent();
  let n = placed.length, r = await c.take();
  ok("take over: sets aside both sides of 30 minutes", (await spent()) - before >= 30 * (14000 + 8500), (await spent()) - before);
  const his = placed.at(-1);
  ok("take over: rings your cell from the business number", r.status === 200 && placed.length === n + 1 && his.form.To === "+16205550123" && his.form.From === c.p.To && his.form.TimeLimit === "1800", JSON.stringify([r, his]));
  ok("take over: the screen says it's ringing, and the assistant is still on", (await c.mine())?.ringing === true);
  ok("take over: a second tap doesn't ring again", (await c.take()).status === 409 && placed.length === n + 1);
  ok("take over: unsigned request refused", (await post(at(his.form.Url), mk(), false)).status === 403);
  let v = await post(at(his.form.Url), mk());
  ok("take over: asks you to press 1", /number ending 0 1 1 1\. Press 1 to take over/.test(v.text), v.text);
  const go = action(v.text);
  v = await post(go, { ...mk(), Digits: "5" });
  ok("take over: any other key leaves the assistant on", /<Hangup/.test(v.text) && placed.length === n + 1 && !!(await c.mine()), v.text);
  await post(at(his.form.StatusCallback), { ...mk(), CallDuration: "12" });
  ok("take over: after a miss you can try again", (await c.mine()).ringing === false && (await c.take()).status === 200);

  const again = placed.at(-1);
  v = await post(action((await post(at(again.form.Url), mk())).text), { ...mk(), Digits: "1" });
  ok("take over: press 1 and your call waits in the queue", /<Enqueue [^>]*>takeover-\d<\/Enqueue>/.test(v.text), v.text);
  const wait = action(v.text, "waitUrl"), left = action(v.text);
  n = placed.length;
  await post(wait, { ...mk(), QueueTime: "0" });
  await post(wait, { ...mk(), QueueTime: "2" });
  const move = placed.at(-1);
  ok("take over: the caller is moved once", placed.length === n + 1 && move.url.endsWith(`/Calls/${c.p.CallSid}.json`) && move.form.Url.includes("/takeover/caller?"), JSON.stringify(placed.slice(n)));
  ok("take over: your wait ends", /<Leave\/>/.test((await post(wait, { ...mk(), QueueTime: "20" })).text));
  c.w.close(); // Twilio drops the audio line when the call is moved
  v = await post(at(move.form.Url), c.p);
  ok("take over: the caller joins you, with a time limit", /<Dial timeout="10" timeLimit="1800"[^>]*><Queue url="[^"]+">takeover-\d<\/Queue>/.test(v.text), v.text);
  await new Promise((r) => setTimeout(r, 400));
  const ended = action(v.text);
  v = await post(ended, { ...c.p, DialCallStatus: "completed", DialCallDuration: "75" });
  await new Promise((r) => setTimeout(r, 600));
  const [row] = sql(`SELECT outcome, owner_seconds, assistant_ended FROM calls WHERE id = '${c.p.CallSid}'`);
  ok("take over: saved as answered by you", /<Hangup\/>/.test(v.text) && row.outcome === "owner" && row.owner_seconds === 75 && row.assistant_ended === "transfer", JSON.stringify(row));
  ok("take over: your leg ends quietly", /^(?!.*Say).*<Hangup/s.test((await post(left, { ...mk(), QueueResult: "bridged" })).text));
  await post(at(again.form.StatusCallback), { ...mk(), CallDuration: "90" });
  v = await post(ended, { ...c.p, DialCallStatus: "no-answer" });
  ok("take over: if you drop before they join, they get voicemail", /couldn't be connected.*<Record/.test(v.text), v.text);
  ok("take over: not once the assistant is off", (await c.take()).status === 409);

  c = await onCall();
  twilio(400);
  r = await c.take();
  ok("take over: a ring Twilio refuses says so and doesn't lock", r.status === 502 && (await c.mine()).ringing === false, JSON.stringify(r));
  twilio(201);
  await c.take();
  const third = placed.at(-1);
  v = await post(action((await post(at(third.form.Url), mk())).text), { ...mk(), Digits: "1" });
  twilio(400);
  const failed = await post(action(v.text, "waitUrl"), { ...mk(), QueueTime: "0" });
  twilio(201);
  ok("take over: if the caller can't be moved, the assistant keeps them", /<Leave\/>/.test(failed.text) && !!(await c.mine()), failed.text);
  await post(at(third.form.StatusCallback), { ...mk(), CallDuration: "20" });
  // Each try has its own queue, so a caller still waiting from an earlier one can't take your next call.
  await c.take();
  const fourth = placed.at(-1);
  v = await post(action((await post(at(fourth.form.Url), mk())).text), { ...mk(), Digits: "1" });
  const queue = (xml) => xml.match(/>(takeover-\d)</)[1];
  const fourthQueue = queue(v.text);
  c.w.close(); // the assistant leaves the call before your leg's first wait
  await new Promise((r) => setTimeout(r, 400));
  n = placed.length;
  const late = await post(action(v.text, "waitUrl"), { ...mk(), QueueTime: "0" });
  ok("take over: a caller the assistant no longer has isn't moved", /<Leave\/>/.test(late.text) && placed.length === n, late.text);
  await post(at(fourth.form.StatusCallback), { ...mk(), CallDuration: "10" });
  await post("/after", c.p);

  c = await onCall();
  await c.take();
  v = await post(action((await post(at(placed.at(-1).form.Url), mk())).text), { ...mk(), Digits: "1" });
  ok("take over: the next try uses another queue", queue(v.text) !== fourthQueue, v.text);
  await post(at(placed.at(-1).form.StatusCallback), { ...mk(), CallDuration: "10" });
  c.w.close();
  await post("/after", c.p);
}
