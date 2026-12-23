// "Talk to the draft": the browser's microphone to the live voice and back, set up the way a call would be.
// Nothing is saved, nobody is rung or texted, and the real line never uses a draft. It does cost voice time,
// so the Worker sits in the middle: it ends the test on time and counts it against the monthly limit.
import { BUSINESS } from "./store.js";
import { talkPlan } from "./setup.js";
import { line } from "./line.js";
import { dialVoice, voiceSetup } from "./voice.js";
import { toB64 } from "./audio.js";
import { guessedCost, reportedCost } from "./prices.js";

export const TALK_SECONDS = 180;
const RATE = 16000 * 2; // bytes a second from the browser

export const talkRequest = (env, request) => env.CALL.get(env.CALL.idFromName(`talk:${BUSINESS}`)).fetch(request);

// Runs inside that one Durable Object, so there is only ever one test at a time.
export function talk(object, env) {
  const [client, page] = Object.values(new WebSocketPair());
  page.accept();
  page.binaryType = "arraybuffer";
  const tell = (o) => { try { page.send(JSON.stringify(o)); } catch {} };
  const shut = () => { try { page.close(1000, "done"); } catch {} };
  if (object.testing) { tell({ error: "A talk test is already running. Stop it first." }); shut(); }
  else run(object, env, page, tell, shut);
  return new Response(null, { status: 101, webSocket: client });
}

function run(object, env, page, tell, shut) {
  object.testing = true;
  const id = `talk:${crypto.randomUUID()}`, timers = [];
  let voice, plan, cost, ready = 0, over = false, reserved = false, started = false, bytes = 0, heardAt, queue = Promise.resolve();
  const send = (o) => { try { voice?.send(JSON.stringify(o)); } catch (e) { console.error("talk send", e.message); } };
  const end = (why) => {
    if (over) return;
    over = true;
    object.testing = false;
    timers.forEach(clearTimeout); // clearTimeout stops an interval too
    try { voice?.close(1000, "done"); } catch {}
    tell({ ended: why });
    shut();
    // No report from Google means a guess from the time. A voice that never started cost nothing.
    const spent = ready ? cost ?? guessedCost((Date.now() - ready) / 1000) : 0;
    if (reserved) object.ctx.waitUntil(line(env, "spent", id, Date.now(), 0, spent).catch((e) => console.error("talk cost", e.message)));
  };
  const fail = (error) => { tell({ error }); end("failed"); };
  timers.push(setTimeout(() => started || end("idle"), 10e3));

  const connect = async (plain) => {
    const r = await dialVoice(env, object.ctx), v = r.webSocket;
    v.accept();
    if (over) return v.close(1000, "done");
    voice = v;
    v.addEventListener("message", (e) => {
      queue = queue.then(async () => {
        const d = e.data;
        hear(JSON.parse(typeof d === "string" ? d : d instanceof ArrayBuffer ? new TextDecoder().decode(d) : await d.text()));
      }).catch((err) => console.error("talk voice message", err.message));
    });
    v.addEventListener("close", (e) => {
      queue = queue.then(() => {
        if (over) return;
        console.error("talk voice closed", e.code, e.reason);
        if (ready || plain || plan.voice === env.VOICE) return fail("The voice service dropped the test. Try again.");
        // The same second try a call makes.
        tell({ note: "Google turned down this voice, so you're hearing the built-in one. A call would do the same." });
        plan = { ...plan, voice: env.VOICE };
        return connect(true).catch((x) => { console.error("talk", x.message); fail("The voice service didn't answer. Try again."); });
      });
    });
    send(voiceSetup(env, plan));
  };

  const start = async (asked) => {
    const made = await talkPlan(env, asked);
    if (over) return;
    if (!made.plan) return fail(made.error);
    plan = made.plan;
    const seconds = Math.min(TALK_SECONDS, (plan.minutes || Infinity) * 60);
    const room = await line(env, "talk", id, guessedCost(seconds));
    reserved = !room.why;
    // Stopped while the room was being set aside: give it back.
    if (over) return void (reserved && (await line(env, "spent", id, Date.now(), 0, 0)));
    if (room.why) return fail(room.why === "month" ? "This month's limit has no room left for a talk test." : "That's enough talk tests for today.");
    tell({ about: made.about, seconds });
    timers.push(setTimeout(() => end("time"), seconds * 1000), setTimeout(() => ready || fail("The voice service didn't answer. Try again."), 8000));
    await connect();
  };

  function did(call) {
    const args = call.args || {};
    if (call.name === "save_message") {
      tell({ did: `It would save a message from ${String(args.name || "the caller").slice(0, 80)}: ${String(args.reason || "").slice(0, 500)}${args.urgent ? " (urgent)" : ""}` });
      return "saved";
    }
    if (call.name === "set_topic") {
      const found = plan.topics.find((t) => t.name.toLowerCase() === String(args.topic || "").trim().toLowerCase());
      if (found) tell({ did: `It would tag the call: ${found.name}` });
      return found ? "noted" : "not a listed topic";
    }
    if (call.name === "transfer_to_owner") { tell({ did: "It would ring you now." }); return "transfer"; }
    if (call.name === "end_call") { tell({ did: "It would hang up now." }); return "end_call"; }
    return "unknown";
  }

  function hear(m) {
    if (m.usageMetadata) cost = (cost || 0) + reportedCost(m.usageMetadata);
    if (over) return;
    if (m.setupComplete) {
      ready = heardAt = Date.now();
      tell({ ready: true });
      // The page sends silence too, so none at all means it froze or lost the microphone.
      timers.push(setInterval(() => Date.now() - heardAt > 15e3 && end("idle"), 1000));
      send({ realtimeInput: { text: `A caller just connected. Greet them with exactly: "${plan.greeting}"` } });
    }
    const c = m.serverContent;
    if (c) {
      if (c.interrupted) tell({ clear: true });
      if (c.inputTranscription?.text) tell({ who: "You", text: c.inputTranscription.text });
      if (c.outputTranscription?.text) tell({ who: "Assistant", text: c.outputTranscription.text });
      for (const part of c.modelTurn?.parts || [])
        if (part.inlineData?.data) try { page.send(Uint8Array.from(atob(part.inlineData.data), (x) => x.charCodeAt(0))); } catch {}
    }
    for (const call of m.toolCall?.functionCalls || []) {
      const result = did(call);
      // The page finishes playing what it has, then the test is over.
      if (result === "transfer" || result === "end_call") return end(result);
      send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { result } }] } });
    }
  }

  page.addEventListener("message", (e) => {
    if (over) return;
    if (typeof e.data === "string") {
      // The first message says what to test. Sent here, not in the address, to keep a number out of request logs.
      if (started) return;
      started = true;
      let asked;
      try { asked = JSON.parse(e.data.slice(0, 2000)); } catch {}
      return void start(asked).catch((x) => { console.error("talk", x.message); fail("The test didn't start. Try again."); });
    }
    const audio = new Uint8Array(e.data);
    bytes += audio.length;
    heardAt = Date.now();
    // Nobody talks faster than time passes. More than that would cost more than was set aside.
    if (audio.length > RATE / 2 || (ready && bytes > ((heardAt - ready) / 1000 + 5) * RATE)) return end("failed");
    if (ready) send({ realtimeInput: { audio: { data: toB64(audio), mimeType: "audio/pcm;rate=16000" } } });
  });
  page.addEventListener("close", () => end("done"));
  page.addEventListener("error", () => end("done"));
}
