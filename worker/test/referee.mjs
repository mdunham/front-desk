// The referee (src/referee.js): every pair of choices in both orders, then the same races against the real Worker.
import { createHash, randomBytes } from "node:crypto";
import { decide } from "../src/referee.js";

const NOW = 1e12;
const start = (next = "assistant") => decide(undefined, { type: "ring", key: "/voice", next, secs: 18 }, NOW).ring;
const CHOICES = {
  cellTakes: { type: "connect", by: "cell", round: 1 },
  cellPasses: { type: "pass", by: "cell", round: 1 },
  phoneAnswers: { type: "answer", by: "app:1", round: 1 },
  laptopAnswers: { type: "answer", by: "app:2", round: 1 },
  phonePasses: { type: "pass", by: "app:1", round: 1 },
  laptopPasses: { type: "pass", by: "app:2", round: 1 },
  timeout: { type: "timeout", next: "assistant" },
  hangup: { type: "hangup" },
};
const ENDS = { cellTakes: "owner", cellPasses: "passed", phoneAnswers: "answering", laptopAnswers: "answering", phonePasses: "passed", laptopPasses: "passed", timeout: "timeout", hangup: "gone" };

export function refereeRuleTests(ok) {
  const wrong = [];
  for (const [a, first] of Object.entries(CHOICES))
    for (const [b, second] of Object.entries(CHOICES)) {
      const one = decide(start(), first, NOW + 1), two = decide(one.ring, second, NOW + 2);
      // The first always wins. Only a hang-up changes things afterwards, and only the same tap may repeat.
      // A claim that hasn't connected doesn't hold off the timeout, so no caller is left waiting on an app.
      const lapsed = b === "timeout" && ENDS[a] === "answering";
      const state = b === "hangup" ? "gone" : lapsed ? "timeout" : ENDS[a];
      const yes = b === "hangup" || (a !== "hangup" && (a === b || b === "timeout"));
      if (!one.ok || two.ok !== yes || two.ring.state !== state || (!two.ok && !two.why)) wrong.push(`${a} then ${b}: ${two.ok} ${two.ring.state} ${two.why}`);
    }
  ok("referee: every pair, in both orders, has one winner", !wrong.length, wrong.join("; "));

  const after = (...events) => events.reduce((r, [e, at = 1]) => decide(r.ring, e, NOW + at), { ring: start() });
  const why = (first, second) => after([CHOICES[first]], [CHOICES[second]]).why;
  ok("referee: a late tap is told what happened", why("cellTakes", "phoneAnswers") === "Answered on your cell." && why("phonePasses", "cellTakes") === "The assistant has it." &&
    why("hangup", "cellTakes") === "The caller hung up." && why("timeout", "laptopAnswers") === "The assistant has it." && why("phoneAnswers", "laptopPasses") === "Being answered on another device.");
  let r = after([CHOICES.phoneAnswers], [{ type: "connect", by: "app:1", round: 1 }]);
  ok("referee: the app that claimed it connects", r.ok && r.ring.state === "owner" && r.ring.owner, JSON.stringify(r));
  r = after([CHOICES.phoneAnswers], [{ type: "connect", by: "app:2", round: 1 }]);
  ok("referee: another app can't connect to a claimed call", !r.ok && r.ring.state === "answering", JSON.stringify(r));
  r = after([CHOICES.phoneAnswers], [CHOICES.cellTakes, 11e3]);
  ok("referee: an app that never connects loses its claim", r.ok && r.ring.by === "cell", JSON.stringify(r));
  r = after([CHOICES.phoneAnswers], [CHOICES.timeout]);
  ok("referee: a claim doesn't stop the timeout, so no dead air", r.ring.state === "timeout", JSON.stringify(r));
  ok("referee: rung without a record, the cell can still take it", decide(undefined, { type: "connect", by: "cell" }, NOW).ok && !decide(undefined, CHOICES.phoneAnswers, NOW).ok);
  ok("referee: a tap long after the ringing is refused", !after([CHOICES.phoneAnswers, 60e3]).ok);
  r = after([CHOICES.phonePasses], [CHOICES.phonePasses]);
  ok("referee: a repeated pass is marked, so the call moves once", r.ok && r.again === true);
  r = after([CHOICES.phonePasses], [{ type: "release", by: "app:2", round: 1 }]);
  ok("referee: only the device that passed can take it back", !r.ok && r.ring.state === "passed");
  r = after([CHOICES.phonePasses], [{ type: "release", by: "app:1", round: 1 }], [CHOICES.cellTakes]);
  ok("referee: a call Twilio wouldn't move can still be answered", r.ok && r.ring.state === "owner");
  r = after([CHOICES.cellPasses], [{ type: "ring", key: "/after", next: "voicemail", secs: 20 }]);
  ok("referee: ringing again is a new round", r.ring.round === 2 && r.ring.state === "ringing");
  ok("referee: a tap from the earlier round is late", decide(r.ring, CHOICES.phoneAnswers, NOW + 2).why === "That ring is over.");
  ok("referee: an earlier round's timeout doesn't end a new one", decide(r.ring, CHOICES.timeout, NOW + 2).ring.state === "ringing");
  ok("referee: Twilio asking twice doesn't reopen a taken call", after([CHOICES.cellTakes], [{ type: "ring", key: "/voice", next: "assistant", secs: 18 }]).ring.state === "owner");
}

export async function refereeTests({ BASE, ok, sql, post, mk, placed, twilio }) {
  const web = (path, cookie, body) =>
    fetch(BASE + path, { method: body ? "POST" : "GET", headers: { origin: BASE, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }) });
  // Two signed-in devices, put straight into the database. Signing in has its own tests.
  const device = (name) => {
    const token = randomBytes(32).toString("hex"), hashed = createHash("sha256").update(token).digest("hex");
    sql(`INSERT INTO sessions (business_id, token_hash, device, created_at, last_seen_at) VALUES ('consult-matt', '${hashed}', '${name}', ${Date.now()}, ${Date.now()})`);
    return `__Host-session=${token}`;
  };
  const phone = device("phone"), laptop = device("laptop");

  const ringing = async () => {
    const q = mk(), v = await post("/voice", q), screen = v.text.match(/url="([^"]+)"/)[1].replaceAll("&#38;", "&");
    const path = `/api/calls/${q.CallSid}/ring`;
    return {
      q, v,
      cell: async (digit) => { // the key goes wherever the screening question sends it, as with real Twilio
        const asked = await post(screen, mk());
        return post(asked.text.match(/action="([^"]+)"/)[1].replaceAll("&#38;", "&"), { ...mk(), Digits: digit });
      },
      moved: () => post("/ai?moved=1", q),
      app: async (who, action, round = 1) => { const r = await web(path, who, { action, round }); return { status: r.status, ...(await r.json()) }; },
      state: async () => (await web(path, phone)).json(),
      dialEnds: (more) => post("/ai", { ...q, DialCallStatus: "no-answer", ...more }),
      hangup: () => post("/status", { ...q, CallStatus: "completed" }),
    };
  };

  let c = await ringing();
  ok("referee: the round goes to the cell", /\/screen\?c=CA[0-9a-f]{32}&#38;r=1"/.test(c.v.text), c.v.text);
  ok("referee: needs a sign-in", (await web(`/api/calls/${c.q.CallSid}/ring`, null, { action: "answer", round: 1 })).status === 401);
  let both = await Promise.all([c.app(phone, "answer"), c.app(laptop, "answer")]);
  ok("referee: two apps tap Answer together, one wins", both.map((b) => b.status).sort().join() === "200,409" && both.find((b) => b.error).error === "Being answered on another device.", JSON.stringify(both));

  c = await ringing(); const before = placed.length;
  both = await Promise.all([c.app(phone, "assistant"), c.app(laptop, "assistant")]);
  ok("referee: two Let assistant answer taps move the call once", both.map((b) => b.status).sort().join() === "200,409" && placed.length === before + 1, JSON.stringify(both));
  const moved = placed.at(-1);
  ok("referee: Twilio is told to move that call", moved.url === `/2010-04-01/Accounts/ACtest/Calls/${c.q.CallSid}.json` && moved.form.Url === `${BASE}/ai?moved=1`, JSON.stringify(moved));
  let r = await c.cell("1");
  ok("referee: press 1 after that is told, not connected", /The assistant has it.*<Hangup/.test(r.text), r.text);
  r = await c.dialEnds();
  ok("referee: the ring running out meanwhile waits for the move", /<Pause.*<Redirect>\/ai\?moved=1/.test(r.text) && !/<Stream/.test(r.text), r.text);
  r = await c.moved();
  ok("referee: then the assistant takes it", /<Stream/.test(r.text), r.text);
  const winner = both[0].status === 200 ? phone : laptop, count = placed.length;
  r = await c.app(winner, "assistant");
  ok("referee: the same tap again is confirmed without moving the call again", r.status === 200 && placed.length === count, JSON.stringify(r));

  c = await ringing();
  let [tap, key] = await Promise.all([c.app(phone, "assistant"), c.cell("1")]);
  r = tap.status === 200 ? await c.moved() : await c.dialEnds();
  ok("referee: cell and app together, only one gets the call", tap.status === 200 ? !/Connected/.test(key.text) && /<Stream/.test(r.text) : /Connected/.test(key.text) && !/<Stream/.test(r.text), JSON.stringify(tap) + key.text + r.text);

  c = await ringing(); r = await c.dialEnds(); key = await c.cell("1");
  ok("referee: press 1 after the ringing ran out doesn't take the call", /The assistant has it/.test(key.text) && /<Stream/.test(r.text), key.text);
  ok("referee: the app is told too", (await c.app(phone, "answer")).status === 409 && (await c.state()).state === "timeout");

  c = await ringing(); await c.hangup();
  r = await c.dialEnds();
  ok("referee: caller hung up: no assistant starts", !/<Stream|<Dial|<Record/.test(r.text) && /<Hangup/.test(r.text), r.text);
  ok("referee: and every tap is told", (await c.app(phone, "answer")).error === "The caller hung up." && /hung up/.test((await c.cell("1")).text));
  ok("referee: caller hung up, missed once", sql(`SELECT outcome, ended_at FROM calls WHERE id = '${c.q.CallSid}'`)[0]?.ended_at > 0);
  c = await ringing(); r = await c.dialEnds({ CallStatus: "completed" });
  ok("referee: a hang-up Twilio reports with the dial starts nothing", /<Hangup/.test(r.text) && !/<Stream/.test(r.text), r.text);

  c = await ringing(); await c.cell("1"); await c.hangup();
  await new Promise((done) => setTimeout(done, 500));
  r = sql(`SELECT outcome, ended_at, owner_seconds FROM calls WHERE id = '${c.q.CallSid}'`)[0];
  ok("referee: the caller hangs up on you first: the call ends without word of the dial", r?.outcome === "owner" && r.ended_at > 0 && r.owner_seconds !== null, JSON.stringify(r));

  c = await ringing(); await c.cell("1"); await c.hangup(); await c.dialEnds({ DialCallStatus: "completed", DialCallDuration: "9" });
  await new Promise((done) => setTimeout(done, 500));
  r = sql(`SELECT outcome, owner_seconds FROM calls WHERE id = '${c.q.CallSid}'`)[0];
  ok("referee: a hang-up arriving first keeps that Matthew took it", r?.outcome === "owner" && r.owner_seconds === 9, JSON.stringify(r));

  c = await ringing(); twilio(400);
  r = await c.app(phone, "assistant"); key = await c.cell("1");
  ok("referee: Twilio says no: still ringing, the cell can take it", r.status === 502 && /Connected/.test(key.text), JSON.stringify(r) + key.text);
  c = await ringing(); twilio(500);
  r = await c.app(phone, "assistant"); key = await c.cell("1");
  ok("referee: no telling: the choice stands and the assistant takes it", r.status === 502 && !/Connected/.test(key.text) && /<Stream/.test((await c.moved()).text), JSON.stringify(r) + key.text);
  twilio(201);

  c = await ringing(); await c.dialEnds();
  r = await post("/after", c.q); // the assistant never got going, so the cell rings again
  ok("referee: ringing again is round 2", /&#38;r=2"/.test(r.text) && (await c.app(phone, "assistant", 2)).status === 409 && (await c.app(phone, "answer", 1)).error === "That ring is over.", r.text);
  c = await ringing(); await c.dialEnds(); await post("/after", c.q);
  const old = await c.cell("1"); // the helper still holds round 1's screening question
  ok("referee: a key from an earlier round doesn't take the new one", /That ring is over/.test(old.text) && (await c.state()).state === "ringing", old.text);

  ok("referee: a status report that isn't an ending changes nothing", (await post("/status", { ...c.q, CallStatus: "in-progress" })).status === 200 && (await c.state()).state === "ringing");
  ok("referee: /status needs Twilio's signature", (await post("/status", { ...c.q, CallStatus: "completed" }, false)).status === 403);
}
