// Live words: what a signed-in screen sees while the assistant is on a call, and only then.
import { createHash, randomBytes } from "node:crypto";
import { WebSocket } from "ws";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function liveTests({ BASE, ok, sql, post, mk, hold, seen }) {
  const token = randomBytes(32).toString("hex"), hashed = createHash("sha256").update(token).digest("hex");
  sql(`INSERT INTO sessions (business_id, token_hash, device, created_at, last_seen_at) VALUES ('consult-matt', '${hashed}', 'live', ${Date.now()}, ${Date.now()})`);
  const ask = async (cookie = `__Host-session=${token}`) => {
    const r = await fetch(`${BASE}/api/live`, { headers: { cookie } });
    return { status: r.status, ...(await r.json()) };
  };
  ok("live words: needs a sign-in", (await ask("")).status === 401);

  hold();
  const p = mk(), v = await post("/ai", { ...p, DialCallStatus: "no-answer" }), w = new WebSocket(v.text.match(/url="([^"]+)"/)[1]);
  await new Promise((r, j) => { w.on("open", r); w.on("error", j); });
  w.on("message", (d) => { const m = JSON.parse(d); if (m.event === "mark") w.send(JSON.stringify({ event: "mark", mark: m.mark })); });
  w.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", callSid: p.CallSid, customParameters: { from: p.From } } }));
  const mine = async () => (await ask()).calls.find((c) => c.id === p.CallSid);
  const until = async (want) => {
    let c;
    for (let i = 0; i < 40; i++) { c = await mine(); if (want(c)) return c; await wait(150); }
    return c;
  };
  let c = await until((c) => c?.lines.length);
  ok("live words: the greeting is there while the call is on", c?.from === p.From && c.lines[0].who === "Assistant" && c.lines[0].text === "Hi there." && c.seconds >= 0, JSON.stringify(c));
  seen().ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: " I need a phone assistant" } } }));
  c = await until((c) => c?.lines.length === 2);
  ok("live words: then what the caller says, before their turn is over", c?.lines[1]?.who === "Caller" && c.lines[1].text === "I need a phone assistant", JSON.stringify(c));
  w.close();
  ok("live words: gone when the call ends", (await until((c) => !c)) === undefined);
  await post("/after", p);
}
