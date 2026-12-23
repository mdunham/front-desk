import { profile } from "./profile.js";
import { livePlan } from "./setup.js";
import { decodeMulaw, Up2, Down3, fromB64, toB64, pcmBytes, bytesPcm } from "./audio.js";
import { writeCall, forgetOldTranscripts, isWeb } from "./store.js";
import { webCallApi } from "./webcall.js";
import { screens, signedOut, openScreens, passOn, startAssistant, afterAssistant, leave, joinOwner, joinNow, tooFast } from "./webring.js";
import { api, webPage, visitorPage, forgetOldSignIns } from "./signin.js";
import { sendReminders } from "./reminders.js";
import { callBackTwiml } from "./callback.js";
import { stopTakeOver, takeOverTwiml } from "./takeover.js";
import { handedPlan, marks, HANDOFF_MINUTES } from "./handoff.js";
import { line, runLine, pausedEmail } from "./line.js";
import { phoneCost, reportedCost, guessedCost } from "./prices.js";
import { says, isCollect, LISTEN_MS, QUIET_MS } from "./collect.js";
import { dialVoice, voiceSetup } from "./voice.js";
import { talk } from "./talk.js";
import { decide } from "./referee.js";
import { usual } from "./route.js";
import { incoming, saveText } from "./texts.js";
import { textStatus } from "./send.js";
import { answered, written, spoken, chatTurn, chatLeft, chatSoFar, chatGoing } from "./chat.js";

const enc = new TextEncoder();
const xml = (s) => String(s).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const twiml = (body) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, { headers: { "content-type": "text/xml" } });

async function hmac(hash, secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}
const same = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
const ticket = async (env, sid) =>
  [...(await hmac("SHA-256", env.TWILIO_AUTH_TOKEN, `media:${sid}`))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);

// Only Twilio can sign requests with your auth token, so strangers can't run up your bill.
async function fromTwilio(request, env, params) {
  const base = env.PUBLIC_URL ? env.PUBLIC_URL + new URL(request.url).pathname + new URL(request.url).search : request.url;
  const text = base + [...params.keys()].sort().map((k) => k + params.get(k)).join("");
  return same(toB64(await hmac("SHA-1", env.TWILIO_AUTH_TOKEN, text)), request.headers.get("x-twilio-signature") || "");
}

const within = (ms, p) => {
  let t;
  return Promise.race([p, new Promise((_, no) => (t = setTimeout(() => no(new Error("too slow")), ms)))]).finally(() => clearTimeout(t));
};

const voicemail = (blocked) =>
  `<Say>Sorry, no one can pick up right now. Please leave your name, number and what you need after the tone.</Say><Record maxLength="120" playBeep="true" action="/recorded${blocked ? "?blocked=1" : ""}" /><Hangup/>`;
// Your cell must press 1 to take the call, so your own carrier voicemail can never swallow a customer.
// Twilio always waits about 5 seconds longer than the timeout it is given, so ask for 5 less.
// When a rule sends a caller straight to voicemail, nobody has tried Matthew yet, so 0 still has to.
const ruleVoicemail = () =>
  `<Gather numDigits="1" timeout="1" action="/zero"><Say>Sorry, no one can pick up right now. Press 0 to try ${xml(profile.owner)}, or leave your name, number and what you need after the tone.</Say></Gather><Record maxLength="120" playBeep="true" action="/recorded?rule=1" /><Hangup/>`;
const dialOwner = (env, to, sid, next, secs, round) =>
  `<Dial timeout="${Math.max(5, secs - 5)}" callerId="${xml(to)}" action="${next}"><Number url="${xml(`/screen?c=${sid}${next === "/dialed" ? "&next=voicemail" : ""}${round ? `&r=${round}` : ""}`)}">${xml(env.OWNER_CELL)}</Number></Dial>`;
// Tells the referee the phones are ringing. If that can't be done, they ring anyway.
const referee = (env, sid, event) =>
  within(2000, env.CALL.get(env.CALL.idFromName(sid)).referee(event)).catch((e) => (console.error("referee", e.message), {}));
// `from` is the request that started this ringing, so Twilio asking twice doesn't start a second one.
const ring = async (env, to, sid, from, next, secs) =>
  dialOwner(env, to, sid, next, secs, (await referee(env, sid, { type: "ring", key: from, next: next === "/ai" ? "assistant" : "voicemail", secs })).ring?.round);
const ringOwner = async (env, to, sid, from, say) =>
  env.OWNER_CELL ? `<Say>${xml(say)}</Say>${await ring(env, to, sid, from, "/dialed", 20)}` : voicemail();

export default {
  async scheduled(event, env) {
    // If the setting can't be read, nothing is deleted this time.
    const jobs = [sendReminders(env, email), line(env, "settings").then((s) => forgetOldTranscripts(env, s.transcriptDays)), forgetOldSignIns(env)];
    for (const j of await Promise.allSettled(jobs)) if (j.status === "rejected") console.error("every minute", j.reason?.message);
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const media = url.pathname.match(/^\/media\/(CA[0-9a-f]{32})\/([0-9a-f]{40})$/);
    if (media) {
      if (request.headers.get("upgrade") !== "websocket" || !same(await ticket(env, media[1]), media[2]))
        return new Response("no", { status: 403 });
      return env.CALL.get(env.CALL.idFromName(media[1])).fetch(request);
    }
    if (url.pathname.startsWith("/api/")) return api(request, env, email);
    if (url.pathname.startsWith("/web/")) return webCallApi(request, env, ctx, { ticket, same, hmac, within, email });
    if (request.method === "GET" && url.pathname === "/") return webPage();
    if (request.method === "GET" && url.pathname === "/call") return visitorPage();
    if (request.method !== "POST") return new Response("Front desk is running.");
    const p = new URLSearchParams(await request.text());
    if (!(await fromTwilio(request, env, p))) return new Response("no", { status: 403 });
    if (url.pathname === "/callback" || url.pathname.startsWith("/callback/")) {
      try { return await callBackTwiml(env, url, p, { twiml, xml, later: (p) => ctx.waitUntil(within(5000, p).catch((e) => console.error("call back not saved", e.message))) }); }
      catch (e) { console.error("call back", e.message); return twiml("<Say>Sorry, something went wrong. Goodbye.</Say><Hangup/>"); }
    }
    if (url.pathname.startsWith("/takeover")) return takeOverTwiml(env, url, p, { twiml, xml, voicemail });
    // Whether a text Matthew sent arrived. If it can't be noted, Twilio is told, and logs it.
    if (url.pathname === "/sms/status") {
      try { await textStatus(env, url.searchParams.get("id") || "", p); }
      catch (e) { console.error("text status", e.message); return new Response("not saved", { status: 500 }); }
      return twiml("");
    }
    // The number's "A message comes in" address. The answer is always empty: nothing is texted from here.
    if (url.pathname === "/sms") {
      const t = incoming(p);
      if (!t) return twiml("");
      t.blocked = await within(2000, line(env, "blocked", t.from)).catch((e) => void console.error("settings", e.message));
      try { await within(5000, saveText(env, t)); }
      catch (e) {
        console.error("text not saved", e.message);
        // Emailed instead, so it isn't lost. If that fails too, Twilio is told, and logs it.
        const sent = await email(env, `Text from ${t.from} (not saved)`, `${t.from} texted your business line, and it couldn't be saved to the inbox.\n\n${t.body || "(no words)"}`).catch(() => false);
        if (!sent) return new Response("not saved", { status: 500 });
      }
      return twiml("");
    }
    const sid = p.get("CallSid") || "", to = p.get("To") || "", from = p.get("From") || "";
    // The call's own object keeps the record, then copies it to the database. Trouble here never holds up the caller.
    const save = (more) => {
      const saved = within(2000, env.CALL.get(env.CALL.idFromName(sid)).save({ id: sid, from, to, ...more })).catch((e) => console.error("call not saved", e.message));
      ctx.waitUntil(saved);
      return saved;
    };
    // Trouble with the settings never holds up a caller either. It just means no paid assistant time.
    const ask = async (method, ...args) => {
      const asked = line(env, method, ...args);
      const r = await within(2000, asked).catch((e) => {
        console.error("settings", e.message);
        // Assistant time that is set aside after the caller was sent on is given back.
        if (method === "claim") ctx.waitUntil(asked.then((late) => late.minutes && call().giveUp()).catch((x) => console.error("give up", x.message)));
      }) || {};
      if (r.tell) ctx.waitUntil(email(env, ...pausedEmail(env, r.why)).catch((e) => console.error("email", e.message)));
      return r;
    };
    const ringCell = (say) => ringOwner(env, to, sid, url.pathname, say);
    // Whether the caller is blocked or the line is off. Asked twice, because without it nothing may ring.
    const arrive = async () => { const r = await ask("arrive", from, to); return "blocked" in r ? r : ask("arrive", from, to); };
    const gone = () => p.get("CallStatus") === "completed";
    // He pressed 1, but his phone dropped before Twilio joined the two. The caller is still waiting, so nobody has them.
    const dropped = async (next) => {
      if (gone() || p.get("DialBridged") !== "false") return;
      const { ring } = await referee(env, sid, { type: "lost", next });
      if (ring && !ring.owner) await save({ outcome: "missed", ownerAt: undefined });
    };
    const dialed = () => ({ endedAt: Date.now(), ownerSeconds: +p.get("DialCallDuration") || 0 });

    const call = () => env.CALL.get(env.CALL.idFromName(sid));
    // The assistant is ready, with its time limit, before Twilio is told to open the audio line. "gone" means the
    // caller hung up meanwhile. Undefined means there was trouble, so the caller gets a person or voicemail.
    const ready = (started) => within(2000, started).catch((e) => {
      console.error("assistant not started", e.message);
      ctx.waitUntil(call().giveUp().catch((x) => console.error("give up", x.message)));
    });
    const handed = () => within(2000, call().handed()).catch((e) => void console.error("hand off", e.message));
    // Handing a call to the assistant ends the Dial Matthew was on, and Twilio reports that here.
    if ((url.pathname === "/ai" || url.pathname === "/dialed") && !gone() && (await handed())) {
      const seconds = +p.get("DialCallDuration") || 0;
      save({ [url.pathname === "/ai" ? "cellFirst" : "cellLast"]: seconds, ownerSeconds: seconds });
      return twiml("<Redirect>/handoff</Redirect>");
    }
    if (url.pathname === "/handoff") {
      if (gone()) return twiml("<Hangup/>");
      if (!(await handed())) return twiml(voicemail());
      const up = await ready(call().warmHandoff(from));
      if (up !== "ready") return twiml(up === "gone" ? "<Hangup/>" : voicemail());
      const wss = (env.PUBLIC_URL || url.origin).replace(/^http/, "ws") + `/media/${sid}/${await ticket(env, sid)}`;
      return twiml(`<Say>One moment.</Say><Connect><Stream url="${xml(wss)}"><Parameter name="from" value="${xml(from)}"/></Stream></Connect><Redirect>/after</Redirect>`);
    }

    if (url.pathname === "/voice") {
      // The rule is picked once, here, and kept for the rest of the call.
      const picked = within(2000, livePlan(env, { from, to, id: sid }).then((plan) => env.CALL.get(env.CALL.idFromName(sid)).keepPlan(plan)))
        .catch((e) => void console.error("setup", e.message));
      // "A" means the caller's own phone company vouches for the number. Shown, never trusted.
      const verified = p.get("StirVerstat") === "TN-Validation-Passed-A";
      const [, caller, plan] = await Promise.all([save(verified ? { verified } : {}), arrive(), picked]); // saved before anything else can fail
      // A transferred call that your cell forwards straight back would loop forever. Send it to voicemail.
      if (from === to) return twiml(voicemail());
      // Blocked callers never ring Matthew or cost assistant time, but someone blocked by mistake can still leave word.
      if (caller.blocked) { save({ blocked: true }); return twiml(voicemail(true)); }
      // Matthew switched the line off: a message and voicemail. Nothing rings and no assistant time starts.
      if (caller.off) return twiml(voicemail());
      // The settings can't be read, so there's no telling if he blocked them or switched the line off.
      if (!("blocked" in caller)) return twiml(voicemail());
      if (plan?.version) save({ version: plan.version, rule: plan.rule, ...(plan.topic && { ruleTopic: plan.topic }) });
      if (plan?.answer === "voicemail") return twiml(ruleVoicemail());
      // A caller rule's choice wins over Matthew's usual one (route.js). If his can't be read, the upload's applies.
      const how = plan?.answer ?? caller.route ?? usual(env).answer, secs = caller.ringSeconds ?? usual(env).ringSeconds;
      // "Only ring me": no assistant, so its limits don't matter. Voicemail if he doesn't take it.
      if (how === "only") return twiml(env.OWNER_CELL ? await ring(env, to, sid, "/voice", "/dialed", secs) : voicemail());
      // At a limit there is no assistant to follow, so ring Matthew once, then voicemail.
      if (caller.why) return twiml(await ringCell("One moment while I connect you."));
      if (how === "ring" && env.OWNER_CELL) return twiml(await ring(env, to, sid, "/voice", "/ai", secs));
    }
    if (url.pathname === "/screen" || url.pathname === "/screened") {
      const parent = url.searchParams.get("c") || "";
      if (!/^CA[0-9a-f]{32}$/.test(parent)) return twiml("<Hangup/>");
      if (url.pathname === "/screen")
        return twiml(`<Gather numDigits="1" timeout="8" action="/screened?c=${parent}${/^\d{1,6}$/.test(url.searchParams.get("r")) ? `&#38;r=${url.searchParams.get("r")}` : ""}"><Say>${xml(profile.business)} call. Press 1 to take it, or 2 to send it to ${url.searchParams.get("next") === "voicemail" ? "voicemail" : "your assistant"}.</Say></Gather><Hangup/>`);
      // 1 takes the call, 2 passes it on. A key that comes too late is told what happened.
      const type = { 1: "connect", 2: "pass" }[p.get("Digits")];
      if (!type) return twiml("<Hangup/>");
      const round = +url.searchParams.get("r") || undefined;
      const r = await env.CALL.get(env.CALL.idFromName(parent)).referee({ type, by: "cell", round, id: parent });
      if (!r.ok) return twiml(`<Say>${xml(r.why)}</Say><Hangup/>`);
      return twiml(type === "connect" ? "<Say>Connected.</Say>" : "<Hangup/>");
    }
    // Twilio's "call status changes" address on the number: the only sure word that a caller hung up.
    if (url.pathname === "/status") {
      if (["completed", "busy", "failed", "no-answer", "canceled"].includes(p.get("CallStatus")) && (await referee(env, sid, { type: "hangup" })).open)
        save({ endedAt: Date.now() });
      // The caller is gone, so a take over still ringing his cell is for nobody.
      if (gone()) ctx.waitUntil(stopTakeOver(env, call()).catch((e) => console.error("take over", e.message)));
      return twiml("");
    }
    if (url.pathname === "/voice" || url.pathname === "/ai") {
      if (url.pathname === "/ai") {
        await dropped("assistant");
        const { ring } = await referee(env, sid, { type: "timeout", next: "assistant" });
        // Matthew took it, or the caller left while it rang: no assistant, and nothing to pay for.
        if (ring?.owner || ring?.state === "gone" || gone()) {
          save({ cellFirst: +p.get("DialCallDuration") || 0, ...dialed() });
          return twiml("<Hangup/>");
        }
        // An app passed the call and Twilio is still being told to move it. Starting the assistant now would
        // have the move restart it and cut the caller off, so wait for the move to land. It comes here either way.
        if (ring?.state === "passed" && ring.by !== "cell" && !url.searchParams.has("moved"))
          return twiml(`<Say>One moment.</Say><Pause length="8"/><Redirect>/ai?moved=1</Redirect>`);
      }
      save(url.pathname === "/ai" ? { cellFirst: +p.get("DialCallDuration") || 0 } : {});
      const { minutes, off } = await ask("claim", sid);
      // No assistant time: the limit was reached while this call rang, or the settings can't be read.
      // Matthew's cell has already rung if this is /ai, so don't make the caller sit through it twice.
      const noAssistant = async () => twiml(off || url.pathname === "/ai" ? voicemail() : await ringCell("One moment while I connect you."));
      if (!minutes) return noAssistant();
      // This only starts the voice connecting. It carries on while Twilio opens the audio line.
      const up = await ready(call().warm(from, minutes));
      if (up !== "ready") return up === "gone" ? twiml("<Hangup/>") : noAssistant();
      const wss = (env.PUBLIC_URL || url.origin).replace(/^http/, "ws") + `/media/${sid}/${await ticket(env, sid)}`;
      return twiml(`<Connect><Stream url="${xml(wss)}"><Parameter name="from" value="${xml(from)}"/></Stream></Connect><Redirect>/after</Redirect>`);
    }
    if (url.pathname === "/after") {
      await within(2000, call().handoffDone()).catch((e) => console.error("hand off", e.message));
      const how = await call().outcome();
      if (how === "done") return twiml("<Hangup/>");
      // A collect call that wasn't accepted. 0 still tries Matthew.
      if (how === "collect" || how === "limit") return twiml(ruleVoicemail());
      // His cell may still be ringing because he tapped Take over. That stops first, so he isn't rung twice. If
      // Twilio can't stop it, the caller waits a little: it rings for about 20 seconds, no longer than these tries.
      const tries = +url.searchParams.get("t") || 0;
      if (tries < 4 && !(await within(4000, stopTakeOver(env, call())).catch((e) => void console.error("take over", e.message))))
        return twiml(`<Say>One moment${tries ? " more" : ""}. I'm getting Matthew.</Say><Pause length="4"/><Redirect>/after?t=${tries + 1}</Redirect>`);
      return twiml(await ringCell(how === "transfer" ? "Connecting you now." : "Sorry, I'm having trouble. Let me ring Matthew."));
    }
    if (url.pathname === "/dialed") {
      await dropped("voicemail");
      const { ring } = await referee(env, sid, { type: "timeout", next: "voicemail" }), took = ring?.owner;
      save({ cellLast: +p.get("DialCallDuration") || 0, ...(took ? dialed() : { outcome: "missed" }) }); // they wanted a person and didn't get one
      return twiml(took || ring?.state === "gone" || gone() ? "<Hangup/>" : voicemail());
    }
    if (url.pathname === "/zero")
      return twiml(p.get("Digits") === "0" ? await ringCell("One moment while I connect you.") : voicemail());
    if (url.pathname === "/recorded") {
      const at = Date.now(), link = p.get("RecordingUrl"), rule = url.searchParams.has("rule");
      const urgent = rule && (await within(2000, env.CALL.get(env.CALL.idFromName(sid)).keptPlan()).catch((e) => void console.error("setup", e.message)))?.urgent;
      await save({ endedAt: at, ...(link && { outcome: "voicemail", voicemail: { url: link, seconds: +p.get("RecordingDuration") || 0, at, ...(urgent && { urgent: 1 }) } }) });
      if (!url.searchParams.has("blocked")) await email(env, `${urgent ? "URGENT: " : ""}Voicemail from ${from}`, `New voicemail from ${from}.\n\nListen in the Twilio console, or here:\n${p.get("RecordingUrl") || "(no recording)"}`);
      if (rule && p.get("Digits") === "0") return twiml(await ringCell("One moment while I connect you."));
      return twiml("<Say>Thanks. Goodbye.</Say><Hangup/>");
    }
    return new Response("not found", { status: 404 });
  },
};

async function email(env, subject, text) {
  if (!env.RESEND_API_KEY || !env.OWNER_EMAIL) return void console.log("email not set up"); // the subject names the caller
  const r = await fetch(env.RESEND_URL || "https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.RESEND_FROM || "Front desk <onboarding@resend.dev>", to: [env.OWNER_EMAIL], subject: subject.replace(/\s+/g, " ").slice(0, 150), text }),
  });
  if (!r.ok) console.error("email failed", r.status);
  return r.ok;
}

import { DurableObject } from "cloudflare:workers";

const KEEP = 6 * 3600e3;

export class Call extends DurableObject {
  // One object of this class isn't a call: it keeps the business line's settings and costs. See line.js.
  line(method, ...args) { return runLine(this.ctx.storage.sql, this.env, method, args); }
  // Who gets a ringing call (referee.js). Nothing but storage is awaited between reading and writing, so
  // choices that arrive together are taken one at a time.
  async referee(event) {
    const before = await this.ctx.storage.get("ring"), r = decide(before, event, Date.now());
    if (r.ring) await this.ctx.storage.put("ring", r.ring);
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + KEEP);
    // A caller who hung up leaves no voice running, whether or not the audio line opened or has closed yet. A website
    // call has already ended its own by now (webring.js).
    if (event.type === "hangup" && this.queue && !(this.web && this.twilio)) this.finish("done");
    if (event.type === "hangup") await this.ownerOff(before).catch((e) => console.error("call not saved", e.message));
    if (event.type === "connect" && r.ok) await this.ownerOn({ id: event.id }).catch((e) => console.error("call not saved", e.message));
    return r;
  }
  // Matthew is on the call. An assistant that had it first will have marked it ended.
  ownerOn(more) { return this.save({ ...more, outcome: "owner", ownerAt: Date.now(), endedAt: undefined }); }
  // The caller hung up on Matthew. Twilio often doesn't report the Dial then, so the call ends here, with the
  // time since he took it. If the Dial is reported after all, its own time replaces this.
  async ownerOff(ring) {
    const rec = await this.record();
    if (rec.outcome !== "owner" || rec.endedAt) return;
    // While he is handing the call over, the time he took it is with the hand off's marks.
    const from = rec.ownerAt || (rec.ownerSeconds === undefined && (await this.ctx.storage.get("handed"))?.ownerAt), now = Date.now();
    const seconds = from && Math.round((now - from) / 1000);
    await this.save({ endedAt: now, ...(from && { ownerSeconds: seconds, ...(ring?.state === "owner" && { [ring.next === "voicemail" ? "cellLast" : "cellFirst"]: seconds }) }) });
  }

  // Handing the call to the assistant. The marks are in handoff.js.
  startHandoff() { return marks.start(this); }
  readyHandoff() { return marks.ready(this); }
  releaseHandoff() { return marks.release(this); }
  handed() { return marks.handed(this); }
  async handoffDone() { await this.ctx.storage.delete("handed"); }
  // Starts a second voice for this call, adding to what is already written down.
  async warmHandoff(from) {
    this.gaveUp = false; // an earlier start that failed has no say in this one
    const h = await this.ctx.storage.get("handed"), rec = await this.record();
    if (!h) return;
    if (this.prior && !this.over) return "ready"; // Twilio may ask twice
    // Everything left from an earlier turn on this call is dropped.
    for (const k of Object.keys(this)) if (!["ctx", "env", "rec", "copying", "gaveUp"].includes(k)) delete this[k];
    await this.ctx.storage.delete("outcome");
    this.prior = h;
    this.earlier = rec;
    const cap = (await this.keptPlan())?.minutes;
    if (!(await this.start(from, Math.min(HANDOFF_MINUTES, cap || HANDOFF_MINUTES), h.voiceCost, HANDOFF_MINUTES))) return "gone";
    return "ready";
  }

  async ringing() { return this.ctx.storage.get("ring"); }
  async outcome() { return (await this.ctx.storage.get("outcome")) || "failed"; }

  // The first plan made for a call is the one it keeps.
  async keptPlan() { return this.ctx.storage.get("plan"); }
  async keepPlan(plan) {
    const kept = await this.keptPlan();
    if (kept) return kept;
    await this.ctx.storage.put("plan", plan);
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + KEEP);
    return plan;
  }

  record() { return (this.rec ??= this.ctx.storage.get("rec").then((r) => r || {})); }
  // Kept here first, then copied to the database in the background.
  async save(more) {
    const rec = Object.assign(await this.record(), more);
    rec.startedAt ??= Date.now();
    rec.updatedAt = Math.max(Date.now(), (rec.updatedAt || 0) + 1);
    await this.ctx.storage.put("rec", rec);
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + KEEP);
    this.ctx.waitUntil(this.copy());
  }
  // One at a time, so an older copy can't land on top of a newer one.
  copy() { return (this.copying = (this.copying || Promise.resolve()).then(() => this.copyNow()).catch((e) => console.error("copy", e.message))); }
  async copyNow() {
    const rec = await this.record(), version = rec.updatedAt;
    if (!rec.id || (await this.ctx.storage.get("copied")) === version) return;
    try {
      // Both are tried, so a database that's down doesn't lose the cost.
      // A call back's cost is already counted (line.js).
      const cost = !rec.outgoing && within(10e3, line(this.env, "spent", rec.id, rec.startedAt, phoneCost(rec), rec.voiceCost));
      for (const r of await Promise.allSettled([within(10e3, writeCall(this.env, rec)), cost])) if (r.status === "rejected") throw r.reason;
      await this.ctx.storage.put("copied", version);
    } catch (e) {
      console.error("database", e.message);
      const again = Date.now() + (+this.env.SAVE_RETRY_MS || 15 * 60e3), next = await this.ctx.storage.getAlarm();
      if (!next || next > again) await this.ctx.storage.setAlarm(again);
    }
  }
  // Retries the database for three days if it was down. Otherwise forgets the call after six hours.
  async alarm() {
    if (await chatGoing(this)) return;
    const { id, startedAt, updatedAt } = await this.record();
    if (id) {
      await this.copy();
      const copied = (await this.ctx.storage.get("copied")) === updatedAt, age = Date.now() - startedAt;
      if (!copied && age < 72 * 3600e3) return; // copyNow set the next try
      if (age < KEEP) return void (await this.ctx.storage.setAlarm(startedAt + KEEP));
    }
    this.rec = undefined;
    await this.ctx.storage.deleteAll();
  }

  // For the live words on screen. Nothing once the assistant is off the call, and it changes nothing.
  live() {
    if (this.over || !this.answered) return null;
    return { seconds: Math.round((Date.now() - this.answered) / 1000), from: this.from, name: this.messages.at(-1)?.name || null, ringing: this.ringingUntil > Date.now(),
      lines: this.lines.slice(-200).map(({ who, text }) => ({ who, text: text.trim() })).filter((l) => l.text) };
  }

  // For taking over (takeover.js). Null unless the assistant is on the line talking with a person.
  async takeable() {
    if (this.web || this.over || !this.answered || this.listening || this.leaving) return null;
    return { from: this.from, to: (await this.record()).to, name: this.messages.at(-1)?.name || null };
  }
  takeRinging(until, leg) { this.ringingUntil = until; this.ringingLeg = leg; } // your cell is ringing for this call, or 0
  // A tap on Take over. Marked before anything else is asked, so a caller who presses 0 meanwhile waits for this
  // ring to stop, and doesn't start a second one. Null if the assistant can't hand the call over, or it's ringing.
  async startTaking() {
    const on = await this.takeable();
    if (!on || this.over || this.leaving) return null;
    if (this.ringingNow()) return { busy: true };
    this.takeRinging(Date.now() + 30e3);
    return on;
  }
  // The call ringing your cell, with no `leg` until Twilio has said which it is. Null if nothing rings, or you have the caller.
  ringingNow() { return !this.taken && this.ringingUntil > Date.now() ? { leg: this.ringingLeg } : null; }
  taking(yes) { this.taken = yes; } // the caller is being moved to you

  begin(from) {
    if (this.queue) return;
    this.web = isWeb(from);
    Object.assign(this, { from, up: new Up2(), down: new Down3(), pending: [], outbox: [], gaps: [], began: Date.now(), queue: Promise.resolve() });
    // What an earlier turn on this call wrote down. New messages follow it, so none takes the number of an old one.
    for (const k of ["lines", "messages", "topics"]) this[k] = [...(this.earlier?.[k] || [])];
    // The audio line never opened, or opened and never started. The caller may still be there, so his cell rings.
    this.timers = [setTimeout(() => this.answered || this.hungUp(), 20e3)];
    this.playingUntil = 0; // when the caller will have heard everything sent so far
    this.connect().catch((e) => { console.error("voice service", e.message); this.finish("failed"); });
  }
  // A rule can shorten a call, never lengthen it.
  async warm(from, minutes) {
    if (this.queue) return "ready"; // Twilio may ask twice
    const cap = (await this.keptPlan())?.minutes;
    return (await this.start(from, Math.min(minutes, cap || minutes), 0, minutes)) ? "ready" : "gone";
  }
  // Starts the paid voice, unless the caller has already hung up. Then the money set aside is given back,
  // down to what an earlier turn on this call cost. `paidFor` is how many minutes the money was set aside for.
  async start(from, minutes, cost, paidFor) {
    this.room = guessedCost(paidFor * 60 + 30);
    await this.ctx.storage.put("minutes", minutes); // both kept, in case this object restarts before the line opens
    await this.ctx.storage.put("room", this.room);
    if ((await this.ctx.storage.get("ring"))?.state === "gone") {
      await this.save({ endedAt: Date.now(), voiceCost: cost });
      return false;
    }
    if (this.gaveUp) throw new Error("too late, the caller was sent on");
    this.minutes = minutes;
    this.begin(from);
    return true;
  }
  // The caller was sent on because the assistant didn't start in time. A start still under way stops, and the
  // money set aside is given back, down to what was really used.
  async giveUp() {
    this.gaveUp = true;
    if (this.queue && !this.over) return this.finish("done");
    await this.save({ voiceCost: (await this.ctx.storage.get("handed"))?.voiceCost || 0 });
  }
  // The call's time limit, counted from when the assistant answered.
  limit() {
    (this.limits || []).forEach(clearTimeout);
    const left = (this.minutes || +this.env.MAX_MINUTES || 6) * 60e3 - (Date.now() - this.answered);
    this.limits = [
      setTimeout(() => this.tell("The call has reached its time limit. Say so kindly, offer that Matthew will call back, say goodbye, then call end_call."), left),
      setTimeout(() => this.finish("done"), left + 30e3),
    ];
    this.timers.push(...this.limits);
  }

  async fetch(request) {
    // One object of this class holds the talk test, if any. Only a signed-in session is sent here.
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/api/setup/talk") return talk(this, this.env);
    if (pathname === "/api/screen") return screens.open(this.ctx, searchParams.get("by"));
    if (pathname.startsWith("/api/calls/")) return joinOwner(this, searchParams.get("by"), +searchParams.get("round"), searchParams.has("take"));
    const minutes = await this.ctx.storage.get("minutes"), { from } = await this.record();
    if (this.twilio) return new Response("busy", { status: 409 });
    // A visitor who was turned away also holds a way in, for a written message. Only a call whose limits were
    // checked has a voice started, so without one no sound is taken.
    if (isWeb(from) && !this.queue) return new Response("no", { status: 409 });
    // The way in never expires, but the call does. Without a voice running, only a call that was given its time and
    // hasn't had it yet may start one (this object can restart in between). A forgotten call has neither.
    if (!this.queue && (!minutes || (await this.ctx.storage.get("outcome")))) return new Response("no", { status: 409 });
    this.minutes ??= minutes;
    if (!this.queue) { // restarted, so what start() and warmHandoff() knew is read again
      this.earlier = await this.record();
      this.room = await this.ctx.storage.get("room");
      const handed = await this.ctx.storage.get("handed");
      if (handed?.ready) this.prior = handed;
      if (this.twilio) return new Response("busy", { status: 409 }); // another got here first
    }
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.twilio = server;
    // A socket from before a hand off has no say any more.
    if (isWeb(from)) this.openWeb(server, from);
    else server.addEventListener("message", (e) => this.twilio === server && this.fromTwilio(JSON.parse(e.data)));
    for (const how of ["close", "error"]) server.addEventListener(how, () => this.twilio === server && this.hungUp());
    // After a restart nothing else is counting. Without a start, Twilio is let go and asks /after what to do.
    if (!this.queue) setTimeout(() => { if (this.twilio !== server || this.queue) return; this.twilio = null; server.close(1000, "no start"); }, 10e3);
    return new Response(null, { status: 101, webSocket: client });
  }

  // A visitor's browser instead of Twilio (webcall.js). It sends sound as it is, 16 kHz, and gets the voice
  // back at 24 kHz. Everything else uses Twilio's own messages, so the rest of the call runs the same.
  openWeb(server, from) {
    server.binaryType = "arraybuffer";
    let bytes = 0;
    const began = (this.frameAt = Date.now());
    server.addEventListener("message", (e) => {
      if (typeof e.data === "string") {
        let m;
        try { m = JSON.parse(e.data); } catch {}
        if (m?.event === "mark" && m.mark) this.fromTwilio({ event: "mark", mark: m.mark });
        return;
      }
      const audio = new Uint8Array(e.data);
      this.frameAt = Date.now();
      // Nobody talks faster than time passes. More than that would cost more than was set aside.
      if (tooFast((bytes += audio.length), audio.length, this.frameAt - began)) return this.hungUp();
      if (this.owner) { try { this.owner.send(e.data); } catch {} return; } // Matthew has the call
      if (audio.length > 1) this.hear(bytesPcm(audio));
    });
    // It ended before the page got here, so the page has to be told now.
    if (this.gone) { this.toVisitor({ event: "ended", how: this.gone, wrote: false }); return server.close(1000, "done"); }
    this.fromTwilio({ event: "start", start: { streamSid: "web", customParameters: { from } } });
    // So the page can tell a quiet moment from a connection that died.
    const here = setInterval(() => (this.gone || server.readyState > 1 ? clearInterval(here) : this.toVisitor({ event: "here" })), 4000);
  }
  toVisitor(o) { try { this.twilio?.send(JSON.stringify(o)); } catch {} }
  // The visitor left. Once the assistant is off a website call, there is still a ring or Matthew to end.
  hungUp() {
    if (this.web && this.over) return this.ctx.waitUntil(leave(this, "done"));
    if (this.web) this.left = true; // nobody is there to ring him for
    // Twilio says "stop" when a caller hangs up. Without it, only the audio connection went, and they may still be
    // there. Then Twilio asks /after what to do, and his cell rings.
    this.finish(this.web ? "done" : this.leaving || "dropped");
  }
  // For webring.js and signin.js.
  tellScreens(message) { return screens.tell(this.ctx, message); }
  closeScreens(session) { screens.close(this.ctx, session); }
  signedOut(session) { return signedOut(this, session); }
  webSocketMessage() {} // screens only say hello, which is answered without waking this object
  webSocketClose(socket) { try { socket.close(); } catch {} }
  chatTurn(words) { return chatTurn(this, words); }
  chatLeft() { return chatLeft(this); }
  chatSoFar() { return chatSoFar(this); }
  passWeb(by, round) { return passOn(this, by, round); }
  assistWeb() { return startAssistant(this); }
  email(subject, text) { return email(this.env, subject, text); }
  // Asked for Matthew: his screens ring if any is open. If not, the assistant says so and takes a message.
  async askForOwner(f) {
    const open = await openScreens(this.env);
    if (this.over) return;
    this.send({ toolResponse: { functionResponses: [{ id: f.id, name: f.name, response: { result: open ? "ok" : "Matthew can't be connected from the website right now. Say so kindly, and offer to take a message." } }] } });
    if (open) this.leave("transfer");
  }
  // Sound from the caller. `up` turns a phone's 8 kHz into the 16 kHz Google hears.
  hear(heard, up) {
    if (this.over || !this.queue || this.joining) return;
    if (heard.reduce((a, x) => a + Math.abs(x), 0) / heard.length > 400) {
      this.lastVoice = this.callerAt = Date.now();
      if (Date.now() > this.playingUntil && !this.listening) this.owe();
    }
    this.pending.push(...pcmBytes(up ? up.run(heard) : heard));
    if (this.pending.length >= 1280) { // 40 ms, the most Google suggests for low delay
      const audio = { data: toB64(Uint8Array.from(this.pending)), mimeType: "audio/pcm;rate=16000" };
      this.pending = [];
      if (this.ready) this.send({ realtimeInput: { audio } });
    }
  }
  // A written message from the call page, once nobody is talking. One for each call.
  async leaveWord(message) {
    const rec = await this.record();
    if (!isWeb(rec.from)) return { why: "That call is over. Please start again." };
    if ((this.queue && !this.over) || (this.web && !this.gone)) return { why: "The call is still going. Hang up first." };
    if (rec.wrote) return { why: "Your message was already sent." };
    const messages = [...(this.messages || rec.messages || []), { ...message, at: Date.now() }];
    if (this.messages) this.messages = messages;
    await this.save({ messages, wrote: true, endedAt: rec.endedAt || Date.now() });
    return { ok: true, send: !rec.blocked };
  }

  fromTwilio(m) {
    if (m.event === "start") {
      this.stream = m.start.streamSid || m.streamSid;
      this.begin(m.start.customParameters?.from || "");
      this.answered = Date.now();
      if (this.prior) this.ctx.waitUntil(this.handoffDone());
      if (this.spoke) this.keep({ outcome: "assistant" });
      if (this.over) return this.twilio.close(1000, "done"); // the voice already failed, so ring the owner
      for (const o of this.outbox.splice(0)) this.play(o);
      this.timers.push(
        // While it's listening to a recording it says nothing on purpose.
        setTimeout(() => this.spoke || (this.ready && this.listening) || this.finish("failed"), 8000),
        setInterval(() => this.watch(), 1000), // clearTimeout stops this too
      );
      this.limit();
    } else if (m.event === "media" && m.media.track !== "outbound") {
      this.hear(decodeMulaw(fromB64(m.media.payload)), this.up);
    } else if (m.event === "dtmf" && m.dtmf?.digit === "0") this.finish("transfer"); // no waiting, even if a goodbye is playing
    else if (m.event === "mark" && m.mark.name === "leave") this.finish(this.leaving);
    else if (m.event === "mark" && m.mark.name === "pressed") this.greet();
    else if (m.event === "mark" && m.mark.name === "joining") joinNow(this);
    else if (m.event === "stop") this.finish("done");
  }

  // Normally picked when the call arrived. If that was lost, it's picked now.
  async setup() {
    const kept = await this.keptPlan().catch(() => null);
    return kept || livePlan(this.env, { from: this.from, id: (await this.record()).id });
  }

  // `plain` is the second try, with the built-in voice, after Google turned down the chosen one.
  async connect(plain) {
    // The setup is read once, here, so a call keeps its version even if another is published meanwhile.
    const setup = plain ? { ...this.plan, voice: this.env.VOICE } : this.setup();
    const r = await dialVoice(this.env, this.ctx);
    const g = r.webSocket, chosen = await setup, plan = (this.plan = this.prior ? handedPlan(chosen) : chosen);
    // The rule was only found now, so its shorter time limit is too.
    if (plan.minutes < this.minutes) {
      this.minutes = plan.minutes;
      if (this.answered && !this.over) this.limit();
    }
    g.accept(); // after the wait, so nothing the voice does is missed
    if (this.over) return g.close(1000, "done"); // the call ended while we were connecting
    this.gemini = g;
    g.addEventListener("message", (e) => {
      if (this.gemini !== g) return;
      // Frames can arrive as text or binary. The queue keeps them in order.
      this.queue = this.queue.then(async () => {
        const d = e.data;
        this.fromGemini(JSON.parse(typeof d === "string" ? d : d instanceof ArrayBuffer ? new TextDecoder().decode(d) : await d.text()));
      }).catch((err) => console.error("voice message", err.message));
    });
    g.addEventListener("close", (e) => {
      // After any messages still queued, so a setup that was accepted isn't taken for a refusal.
      this.queue = this.queue.then(() => {
        if (this.over || this.gemini !== g) return;
        console.error("voice closed", e.code, e.reason);
        // Closed before the setup was accepted: it may be the voice, so try once with the built-in one.
        if (!this.ready && plan.voice !== this.env.VOICE) return void this.connect(true).catch((x) => { console.error("voice service", x.message); this.finish("failed"); });
        this.finish(this.leaving || "failed");
      });
    });
    this.send(voiceSetup(this.env, plan));
  }

  send(o) { try { this.gemini?.send(JSON.stringify(o)); } catch (e) { console.error("send", e.message); } }
  tell(text) { this.owe(); this.send({ realtimeInput: { text } }); }
  owe() { this.owed ??= Date.now(); } // the assistant should be saying something

  // The voice can stall without closing its connection. Nudge it once, then ring the owner.
  watch() {
    const now = Date.now();
    // The page sends silence too, so nothing at all means it froze or lost the microphone.
    if (this.web && now - this.frameAt > 15e3) return this.finish("done");
    // A recording that goes quiet, or never says the words, is treated as an ordinary caller.
    if (this.collect === "listening") {
      const quiet = now - Math.max(this.answered, this.readyAt, this.callerAt || 0) >= QUIET_MS;
      // If someone asked for Matthew meanwhile, and no recording's words followed, they get him.
      if (this.ready && (quiet || now - this.answered >= LISTEN_MS)) this.wantsPerson ? this.finish("transfer") : this.greet();
      return;
    }
    if (this.listening) return;
    if (this.talking && now > this.playingUntil + 3000) this.owe(); // a sentence that never finished
    if (!this.owed || this.leaving || now < this.playingUntil) return;
    if (this.nudged) return void (now - this.nudged > 5000 && this.finish("failed"));
    const since = Math.max(this.owed, this.playingUntil, this.heardAt || 0);
    // Quiet for 6 seconds, or 20 seconds of nothing from the voice on a noisy line.
    if (now - Math.max(since, this.callerAt || 0) < 6000 && now - since < 20e3) return;
    this.nudged = now;
    this.send({ realtimeInput: { text: "The caller is waiting. Answer them now in one short sentence." } });
  }
  // Not yet greeted, because this may be a recording: it listens, and nothing it says is played.
  get listening() { return this.collect === "listening" || this.collect === "pressing"; }
  greet() {
    if (!this.listening || this.over) return;
    this.collect = "greeted";
    this.muted = this.busy; // the rest of a turn it began while listening is still not played
    this.owed = this.nudged = undefined;
    this.cut = false;
    this.tell(`Greet the person on the line now, with exactly: "${this.plan.greeting}"`);
    this.timers.push(setTimeout(() => this.spoke || this.finish("failed"), 8000));
  }
  // Words from the caller's side, in the first 45 seconds.
  hearRecording(text) {
    if (Date.now() - (this.answered || Date.now()) > LISTEN_MS) return;
    this.heard = ((this.heard || "") + text).slice(-2000);
    if (this.collect === "listening" && says(this.heard, this.plan.accept.words)) this.press();
    else if (!this.plan.accept && isCollect(this.heard)) {
      this.refused = "refused";
      this.play({ event: "clear" });
      this.finish("collect");
    }
  }
  press() {
    this.collect = "pressing"; // before any waiting, so the words heard again can't press again
    const { key, perDay, perMonth } = this.plan.accept;
    this.ctx.waitUntil((async () => {
      const room = await within(3000, (async () => line(this.env, "accept", (await this.record()).id, perDay, perMonth))())
        .catch((e) => void console.error("collect", e.message));
      if (this.over) return; // they hung up, or pressed 0
      if (!room?.ok) { this.refused = "limit"; return this.finish("limit"); }
      this.play({ event: "dtmf", dtmf: { digits: key } });
      this.play({ event: "mark", mark: { name: "pressed" } });
      this.keep({ outcome: "assistant", collect: "accepted" });
      this.timers.push(setTimeout(() => this.greet(), 5000)); // if Twilio never says the tone finished
    })());
  }
  play(o) {
    if (!this.stream) return void this.outbox.push(o);
    try { this.twilio.send(o.sound ?? JSON.stringify({ streamSid: this.stream, ...o })); } catch {}
  }
  note(who, text) {
    const last = this.lines.at(-1);
    if (this.web) this.play({ event: "words", who, text });
    if (last?.who === who) last.text += text; else this.lines.push({ who, text, at: Date.now() });
  }
  keep(more) { this.ctx.waitUntil(this.save({ lines: this.lines, messages: this.messages, ...(this.plan && { version: this.plan.version, rule: this.plan.rule, ...(this.plan.topic && { ruleTopic: this.plan.topic }) }), ...(this.topics?.length && { topics: this.topics }), ...(this.refused && { collect: this.refused }), ...more }).catch((e) => console.error("call not saved", e.message))); }

  // Money for one call is set aside before it starts. Short turns or long instructions can use it up before the
  // time limit. Each turn costs more than the last, so it wraps up while there is room for a few, and is off
  // before one more could go past.
  spend(cost) {
    this.voiceCost = (this.voiceCost || 0) + cost;
    this.dearest = Math.max(this.dearest || 0, cost);
    if (this.over || !this.room) return;
    const left = this.room - this.voiceCost;
    if (left < this.dearest * 1.5) return this.finish("spent");
    if (left < this.dearest * 5 && !this.wrapping && this.answered && !this.listening) {
      this.wrapping = true;
      this.tell("The call has reached its limit. Say so kindly in one sentence, offer that Matthew will call back, say goodbye, then call end_call.");
    }
  }
  fromGemini(m) {
    if (m.usageMetadata) this.spend(reportedCost(m.usageMetadata));
    if (this.over) return;
    if (m.setupComplete) {
      this.ready = true;
      this.readyAt = Date.now();
      // Kept from the first try if the voice has to be reconnected.
      if (this.plan.accept) this.collect ??= "listening";
      if (!this.listening) this.tell(`A caller just connected. Greet them with exactly: "${this.plan.greeting}"`);
    }
    const c = m.serverContent;
    if (c && (this.listening || this.muted)) {
      // Heard and written down, but none of its answer reaches the line, and nothing clears the key press.
      if (c.modelTurn || c.outputTranscription) this.busy = true;
      if (c.interrupted || c.turnComplete) this.busy = this.muted = false;
      if (c.inputTranscription?.text) { this.note("Caller", c.inputTranscription.text); this.hearRecording(c.inputTranscription.text); }
    } else if (c) {
      if (c.modelTurn || c.outputTranscription) this.busy = true;
      if (c.interrupted || c.turnComplete) this.busy = false;
      if (c.interrupted || c.turnComplete) this.talking = false;
      // A finished turn owes nothing. One that was cut off doesn't count: the caller is still waiting.
      if (c.interrupted) this.cut = true;
      if (c.turnComplete) {
        if (!this.cut) this.owed = this.nudged = undefined;
        this.cut = false;
        if (this.joining?.said) this.play({ event: "mark", mark: { name: "joining" } }); // once it has been heard, he's on
        if (this.answered) this.keep(); // so a crash loses one turn at most
      }
      if (c.interrupted) { this.play({ event: "clear" }); this.down.reset(); this.playingUntil = 0; this.owe(); }
      if (c.inputTranscription?.text) {
        this.note("Caller", c.inputTranscription.text);
        this.heardAt = Date.now();
        this.nudged = undefined;
        // Text can trail the audio. Words that arrive while we're still talking aren't a new question.
        if (Date.now() >= this.playingUntil) this.owe();
        // Only calls from numbers nobody listed for accepting. Listed ones had their chance before the greeting.
        if (!this.plan.accept && !this.prior && !this.web) this.hearRecording(c.inputTranscription.text);
        if (this.over) return;
      }
      if (c.outputTranscription?.text) this.note("Assistant", c.outputTranscription.text);
      for (const part of c.modelTurn?.parts || []) {
        if (!part.inlineData?.data) continue;
        if (!this.talking && this.spoke && this.lastVoice) { this.gaps.push(Date.now() - this.lastVoice); this.lastVoice = 0; }
        if (!this.spoke && this.answered) this.keep({ outcome: "assistant" });
        this.spoke = this.talking = true;
        if (this.joining) this.joining.said = true;
        this.owed = this.nudged = undefined;
        this.heardAt = Date.now();
        const sound = fromB64(part.inlineData.data), out = this.web ? sound : this.down.run(bytesPcm(sound));
        if (out.length) this.play(this.web ? { sound } : { event: "media", media: { payload: toB64(out) } });
        this.playingUntil = Math.max(this.playingUntil, Date.now()) + out.length / (this.web ? 48 : 8); // bytes a millisecond
      }
    }
    if (m.toolCall) {
      const functionResponses = m.toolCall.functionCalls.flatMap((f) => {
        let result = "ok";
        // Kept, not lost: it may be a person asking, or only a recording that names Matthew.
        if (this.collect === "listening" && f.name === "transfer_to_owner") { this.wantsPerson = true; result = "Noted. Stay quiet."; }
        else if (this.listening || this.muted) result = "Not yet. Stay quiet until you're told to greet.";
        else if (f.name === "save_message") { this.messages.push({ ...f.args, answers: answered(f.args?.answers, this.plan?.questions), ...(this.plan?.urgent && { urgent: true }), at: Date.now() }); this.keep(); result = "Saved. Tell the caller Matthew will get it."; }
        else if (f.name === "transfer_to_owner" && this.web) { this.ctx.waitUntil(this.askForOwner(f)); return []; } // answered there
        else if (f.name === "transfer_to_owner") this.leave("transfer");
        else if (f.name === "end_call") this.leave("done");
        else if (f.name === "set_topic") result = this.setTopic(f.args?.topic);
        else result = "unknown tool";
        return { id: f.id, name: f.name, response: { result } };
      });
      // Tagging is silent bookkeeping, so it never counts as something the caller is waiting to hear about.
      if (!this.listening && m.toolCall.functionCalls.some((f) => f.name !== "set_topic")) this.owe();
      if (functionResponses.length) this.send({ toolResponse: { functionResponses } });
    }
    if (m.goAway) this.tell("The line is about to drop. Wrap up in one sentence, then call end_call.");
  }

  setTopic(said) {
    const name = String(said ?? "").trim().toLowerCase(), found = this.plan?.topics?.find((t) => t.name.toLowerCase() === name);
    if (!found) return "That isn't one of the topics. Carry on without mentioning it.";
    if (!this.topics.includes(found.id)) { this.topics.push(found.id); this.keep(); }
    return "Noted. Don't mention it.";
  }

  // Twilio echoes the mark once everything already queued has been heard, so goodbyes aren't cut off.
  leave(how) {
    if (this.leaving || this.joining) return; // Matthew is on his way
    this.leaving = how;
    this.play({ event: "mark", mark: { name: "leave" } });
    this.timers.push(setTimeout(() => this.finish(how), 8000));
  }

  finish(how) {
    if (this.over) return;
    this.over = true;
    (this.timers || []).forEach(clearTimeout);
    this.ctx.waitUntil((async () => {
      await this.ctx.storage.put("outcome", how); // saved before the line closes, because /after reads it
      await this.ctx.storage.setAlarm(Date.now() + KEEP); // then forgotten
      if (this.web) {
        await within(2000, line(this.env, "webOver", (await this.record()).id)).catch((e) => console.error("settings", e.message));
      }
      else try { this.twilio?.close(1000, "done"); } catch {}
      try { this.gemini?.close(1000, "done"); } catch {}
      const now = Date.now(), since = (t) => Math.round((now - t) / 1000);
      const paidSeconds = Math.ceil((now - this.began) / 1000), before = this.prior || {}; // what an earlier turn on this call used
      this.keep({ endedAt: now, paidSeconds: (before.paidSeconds || 0) + paidSeconds, voiceCost: (before.voiceCost || 0) + (this.ready ? Math.round(this.voiceCost || guessedCost(paidSeconds)) : 0), ...(this.answered && { assistantEnded: this.taken ? "transfer" : ["collect", "limit", "dropped", "spent"].includes(how) ? "done" : how, assistantSeconds: (before.assistantSeconds || 0) + since(this.answered), ...(this.refused && { outcome: "assistant" }) }) });
      if (this.web) await afterAssistant(this, this.left ? "done" : how === "spent" ? "failed" : how).catch((e) => console.error("after the assistant", e.message));
      if (this.answered) await this.report(how);
    })());
  }

  async report(how) {
    const gaps = this.gaps.filter((g) => g < 10e3).sort((a, b) => a - b), sec = (ms) => (ms / 1000).toFixed(1) + "s";
    const secs = Math.round((Date.now() - this.answered) / 1000), urgent = this.messages.some((m) => m.urgent);
    const body = [
      ...written(this.messages),
      `Caller ID: ${this.web ? "none, called from your website" : this.from || "unknown"}\nLength: ${Math.floor(secs / 60)}m ${secs % 60}s\nEnded: ${this.taken ? "you took over the call" : { done: "normally", transfer: `asked for you, so it rang your ${this.web ? "open Front Desk screens" : "cell"}`, failed: `assistant had a problem${this.web ? "" : ", so it rang your cell"}`, dropped: "the audio connection dropped. If they were still there, it rang your cell", spent: `the money set aside for one call was used up${this.web ? "" : ", so it rang your cell"}`, collect: "collect call, not accepted", limit: "collect call, not accepted: your limit is used up, or couldn't be checked" }[how]}${gaps.length ? `\nReply delay: ${sec(gaps[gaps.length >> 1])} typical, ${sec(gaps.at(-1))} slowest (add about half a second for the phone network)` : ""}`,
      "TRANSCRIPT\n" + (spoken(this.lines) || "(nothing said)"),
    ].join("\n\n");
    const who = this.messages[0]?.name || (this.web ? "a website visitor" : this.from) || "unknown caller";
    if (this.refused) return void (await email(this.env, `Collect call, not accepted, from ${who}`, body));
    await email(this.env, `${urgent ? "URGENT: " : ""}${this.messages.length ? "Message" : how === "failed" ? "Problem on a call" : "Call"} from ${who}`, body);
  }
}
