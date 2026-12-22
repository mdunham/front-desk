// One pretend phone call. Does what Twilio's documentation says Twilio does with the TwiML it is given.
// A verb it doesn't know stops the call with an error, so a test can't pass by skipping something.
import { createHmac, randomBytes } from "node:crypto";
import WebSocket from "ws";
import { decodeMulaw, encodeMulaw, pcmBytes } from "../src/audio.js";

const id = (kind) => kind + randomBytes(16).toString("hex");
const ACCOUNT = id("AC");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const loud = (pcm) => pcm.reduce((a, x) => a + Math.abs(x), 0) / pcm.length > 400;
class HungUp extends Error {}

export const sign = (token, url, params = {}) =>
  createHmac("sha1", token).update(url + Object.keys(params).sort().map((k) => k + params[k]).join("")).digest("base64");

export function parse(xml) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  const plain = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (name ? named[name] ?? all : String.fromCodePoint(hex ? parseInt(hex, 16) : +dec)));
  const root = { kids: [], text: "" }, open = [root];
  for (const [, close, name, attrs, empty, text] of xml.replace(/^\s*<\?xml.*?\?>/, "").matchAll(/<(\/?)(\w+)((?:\s+\w+="[^"]*")*)\s*(\/?)>|([^<]+|<)/g)) {
    if (text) open.at(-1).text += plain(text);
    else if (close) { if (open.pop().name !== name) throw new Error("The TwiML isn't valid XML (Twilio error 12100)"); }
    else {
      const node = { name, kids: [], text: "", attrs: Object.fromEntries([...attrs.matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, plain(v)])) };
      open.at(-1).kids.push(node);
      if (!empty) open.push(node);
    }
  }
  if (open.length !== 1 || root.kids.length !== 1 || root.kids[0].name !== "Response") throw new Error("The TwiML isn't one <Response> (Twilio error 12100)");
  return root.kids[0].kids;
}

// One end of the call: the caller, or Matthew's cell.
class Leg {
  constructor(side, params) {
    Object.assign(this, { side, params: { CallSid: id("CA"), AccountSid: ACCOUNT, ApiVersion: "2010-04-01", ...params, Called: params.To, Caller: params.From } });
    this.gone = new Promise((_, no) => (this.hangUp = () => { this.over = true; no(new HungUp()); }));
    this.gone.catch(() => {});
  }
  orGone(...p) { return Promise.race([...p, this.gone]); }
  nextKey() { return new Promise((r) => (this.onKey = r)); }
}

export class Call {
  // send(message) goes to the page. A message is an object, or a Buffer of 8 kHz 16-bit sound to play.
  constructor({ webhook, token, from, to, send }) {
    Object.assign(this, { webhook, token, send, said: new Map(), n: 0 });
    this.caller = new Leg("caller", { From: from, To: to, Direction: "inbound", CallStatus: "ringing" });
  }
  log(text) { this.send({ do: "log", text }); }

  async start() {
    try {
      await this.run(this.caller, { url: this.webhook });
      this.log("The instructions ran out, so Twilio hangs up.");
    } catch (e) {
      if (!(e instanceof HungUp)) {
        this.log("PROBLEM: " + e.message);
        await this.say(this.caller, "We are sorry, an application error has occurred. Goodbye.").catch(() => {});
      }
    }
    this.caller.hangUp();
    this.send({ do: "over" });
  }

  // What the page can do.
  hangUp() { this.log("Caller hung up."); this.caller.hangUp(); }
  key(side, digit) { this[side]?.onKey?.(digit); }
  cellDoes(what) { if (what === "hangup") this.cell?.hangUp(); else this.cell?.onAnswer?.(what); }
  hear(pcm) { if (!this.caller.over) this.caller.onAudio?.(pcm); }
  finishedSaying(n) { this.said.get(n)?.(); }

  async fetchTwiml(leg, { url, extra = {}, method = "POST" }) {
    if (method !== "POST") throw new Error(`Pretend Twilio only does POST, not ${method}`);
    const params = { ...leg.params, ...extra };
    const r = await fetch(url, { method, body: new URLSearchParams(params), headers: { "x-twilio-signature": sign(this.token, url, params) }, signal: AbortSignal.timeout(15e3) })
      .catch((e) => { throw new Error(`No answer from the Worker at ${new URL(url).pathname}: ${e.cause?.code || e.message}`); });
    const text = await r.text();
    if (!r.ok) throw new Error(`The Worker answered ${r.status} at ${new URL(url).pathname}${r.status === 403 ? " (signature refused: wrong auth token or address)" : ""}`);
    if (!/xml/.test(r.headers.get("content-type"))) throw new Error("The Worker's answer isn't XML (Twilio error 12300)");
    const nodes = parse(text);
    this.log(`${new URL(url).pathname} → ${nodes.map((n) => n.name).join(", ") || "nothing"}${extra.DialCallStatus ? ` (cell: ${extra.DialCallStatus})` : ""}`);
    return nodes;
  }

  async run(leg, next) {
    while (next) {
      const { url } = next, nodes = await leg.orGone(this.fetchTwiml(leg, next));
      leg.params.CallStatus = "in-progress";
      next = null;
      for (const node of nodes) {
        if (!Object.hasOwn(verbs, node.name)) throw new Error(`Pretend Twilio doesn't know <${node.name}> yet`);
        if (leg.side === "cell" && !["Say", "Gather", "Hangup", "Redirect", "Pause"].includes(node.name)) throw new Error(`Twilio doesn't allow <${node.name}> while screening a call`);
        const to = await verbs[node.name].call(this, leg, node);
        if (to) { next = { ...to, url: new URL(to.url || url, url).href }; break; }
      }
    }
  }

  async say(leg, text) {
    const n = ++this.n;
    this.log(`${leg.side === "cell" ? "Your cell" : "Caller"} hears: “${text}”`);
    this.send({ do: "say", n, side: leg.side, text });
    // If the browser never says it's done, move on after about how long it would have taken.
    try { await leg.orGone(new Promise((r) => this.said.set(n, r)), sleep(4000 + text.length * 120)); }
    finally { this.said.delete(n); if (leg.over) this.send({ do: "hush" }); }
  }
}

const verbs = {
  Say(leg, node) { return this.say(leg, node.text); },
  Pause(leg, node) { return leg.orGone(sleep((+node.attrs.length || 1) * 1000)); },
  Hangup(leg) { this.log(leg.side === "cell" ? "Twilio hangs up on your cell." : "Twilio hangs up."); throw new HungUp(); },
  Redirect(leg, node) { return { url: node.text.trim(), method: node.attrs.method }; },

  async Gather(leg, { attrs, kids }) {
    let digits = "", key = leg.nextKey(), pressed = false;
    key.then(() => (pressed = true));
    for (const k of kids) {
      if (k.name !== "Say") throw new Error(`Pretend Twilio doesn't know <${k.name}> inside <Gather> yet`);
      if (!pressed) await Promise.race([this.say(leg, k.text), key]);
    }
    if (pressed) this.send({ do: "hush" });
    for (;;) {
      const d = await leg.orGone(key, sleep(+(attrs.timeout ?? 5) * 1000));
      if (d === undefined || d === (attrs.finishOnKey ?? "#")) break;
      digits += d;
      if (digits.length >= +attrs.numDigits) break;
      key = leg.nextKey();
    }
    leg.onKey = null;
    if (digits) return { url: attrs.action, method: attrs.method, extra: { Digits: digits } }; // nothing pressed: carry on with the next verb
  },

  async Dial(leg, { attrs, kids }) {
    const [number] = kids;
    if (kids.length !== 1 || number.name !== "Number") throw new Error("Pretend Twilio can only <Dial> one <Number>");
    const cell = (this.cell = new Leg("cell", { From: attrs.callerId || leg.params.From, To: number.text.trim(), Direction: "outbound-dial", CallStatus: "in-progress", ParentCallSid: leg.params.CallSid }));
    const secs = Math.min(600, Math.max(5, +attrs.timeout || 30)) + 5; // Twilio adds five seconds
    let status = "completed", since, bridged = false;
    this.log(`Your cell rings for up to ${secs} seconds.`);
    this.send({ do: "ring", secs });
    try {
      const how = await leg.orGone(new Promise((r) => (cell.onAnswer = r)), sleep(secs * 1000));
      if (how !== "answer") status = how === "decline" ? "busy" : "no-answer";
      else {
        since = Date.now();
        this.send({ do: "answered" });
        try {
          if (number.attrs.url) await leg.orGone(this.run(cell, { url: new URL(number.attrs.url, this.webhook).href }));
          bridged = true;
          this.log("Caller and cell are connected. On a real call you'd be talking now.");
          this.send({ do: "bridged" });
          await leg.orGone(cell.gone);
        } catch (e) { if (leg.over || !(e instanceof HungUp)) throw e; } // the cell's end hung up
      }
    } finally { cell.hangUp(); this.cell = null; this.send({ do: "cell-over" }); }
    // If the caller hung up first we never get here: Twilio skips the action address then too.
    if (attrs.action) return { url: attrs.action, method: attrs.method, extra: { DialCallSid: cell.params.CallSid, DialCallStatus: status, DialBridged: String(bridged), ...(since && { DialCallDuration: String(Math.round((Date.now() - since) / 1000)) }) } };
  },

  async Record(leg, { attrs }) {
    if (attrs.playBeep !== "false") { this.send({ do: "beep" }); await leg.orGone(sleep(600)); }
    const began = Date.now(), quiet = +(attrs.timeout || 5) * 1000, max = +(attrs.maxLength || 3600) * 1000;
    let heardAt = began, heard = false, digit;
    this.log("Recording a voicemail. Press any key to finish.");
    leg.onAudio = (pcm) => { if (loud(pcm)) { heard = true; heardAt = Date.now(); } };
    leg.onKey = (d) => { if ((attrs.finishOnKey ?? "1234567890*#").includes(d)) digit = d; };
    while (!leg.over && !digit && Date.now() - heardAt < quiet && Date.now() - began < max) await sleep(50);
    leg.onAudio = leg.onKey = null;
    const next = { url: attrs.action, method: attrs.method, extra: { RecordingUrl: "https://api.twilio.com/pretend-recording", RecordingSid: id("RE"), RecordingDuration: String(Math.round((Date.now() - began) / 1000)), ...(leg.over ? { Digits: "hangup" } : digit && { Digits: digit }) } };
    if (!heard) return void this.log("Nothing was said, so there's no recording.");
    if (!leg.over) return next;
    leg.params.CallStatus = "completed"; // Twilio still reports a recording that ended with a hang-up
    await this.fetchTwiml(leg, { ...next, url: new URL(next.url || "", this.webhook).href });
    throw new HungUp();
  },

  async Connect(leg, { kids: [stream] }) {
    if (stream?.name !== "Stream") throw new Error("Pretend Twilio can only <Connect> a <Stream>");
    const { url } = stream.attrs, streamSid = id("MZ"), FRAME = 160; // 20 ms of 8 kHz mu-law
    const ws = new WebSocket(url, { headers: { "x-twilio-signature": sign(this.token, url) } });
    let seq = 0, chunk = 0, queue = [], clock = 0, tick;
    const tell = (event, body) => ws.readyState === 1 && ws.send(JSON.stringify({ event, sequenceNumber: String(++seq), ...body, streamSid }));
    const echo = (name) => tell("mark", { mark: { name } });
    // Sound plays in the order it came, at the speed it's heard. A mark comes back when everything before it has played.
    const play = () => {
      for (const now = Date.now(); clock <= now; clock += 20) {
        let frame = Buffer.alloc(0);
        while (queue.length && frame.length < FRAME) {
          if (queue[0].mark !== undefined) { if (frame.length) break; echo(queue.shift().mark); continue; }
          if (queue[0].digits !== undefined) { if (frame.length) break; const { digits } = queue.shift(); this.log(`The Worker pressed ${digits}. The caller hears the tone.`); this.send({ do: "tone", digits }); continue; }
          const take = queue[0].sound.subarray(0, FRAME - frame.length);
          frame = Buffer.concat([frame, take]);
          queue[0].sound = queue[0].sound.subarray(take.length);
          if (!queue[0].sound.length) queue.shift();
        }
        if (frame.length) this.send(Buffer.from(pcmBytes(decodeMulaw(frame))));
      }
    };
    ws.on("message", (data) => {
      const m = JSON.parse(data);
      if (m.streamSid !== streamSid) return this.log("PROBLEM: the Worker sent a message with the wrong streamSid. Twilio ignores it.");
      if (m.event === "media") queue.push({ sound: Buffer.from(m.media.payload, "base64") });
      else if (m.event === "mark") queue.push({ mark: m.mark.name });
      else if (m.event === "dtmf") /^[0-9A-D*#wW]+$/.test(m.dtmf?.digits) ? queue.push({ digits: m.dtmf.digits }) : this.log("PROBLEM: the Worker sent a key press Twilio wouldn't accept (it needs dtmf.digits).");
      else if (m.event === "clear") { const marks = queue.filter((q) => q.mark !== undefined); queue = []; this.send({ do: "clear" }); marks.forEach((q) => echo(q.mark)); }
      else this.log(`PROBLEM: the Worker sent “${m.event}”, which pretend Twilio doesn't know.`);
    });
    let failed;
    const closed = new Promise((r) => { ws.on("close", r); ws.on("error", (e) => (failed = e.message)); });
    try {
      await leg.orGone(new Promise((r) => ws.on("open", r)), closed);
      if (ws.readyState !== 1) return void this.log(`PROBLEM: the live audio line didn't open: ${failed}`);
      this.log("Live audio is open. Say hello.");
      ws.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
      const customParameters = Object.fromEntries(stream.kids.filter((k) => k.name === "Parameter").map((k) => [k.attrs.name, k.attrs.value]));
      tell("start", { start: { accountSid: ACCOUNT, streamSid, callSid: leg.params.CallSid, tracks: ["inbound"], mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 }, customParameters } });
      leg.onAudio = (pcm) => tell("media", { media: { track: "inbound", chunk: String(++chunk), timestamp: String((chunk - 1) * 20), payload: Buffer.from(Uint8Array.from(pcm, encodeMulaw)).toString("base64") } });
      leg.onKey = (digit) => tell("dtmf", { dtmf: { track: "inbound", digit } });
      clock = Date.now();
      tick = setInterval(play, 10);
      await leg.orGone(closed);
      this.log("The Worker closed the live audio.");
    } finally {
      clearInterval(tick);
      leg.onAudio = leg.onKey = null;
      this.send({ do: "clear" });
      if (leg.over) tell("stop", { stop: { accountSid: ACCOUNT, callSid: leg.params.CallSid } });
      ws.close();
    }
  },
};
