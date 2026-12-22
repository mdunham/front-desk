// Sign-in for the web app. Only Matthew: a code goes to OWNER_EMAIL, and each device gets its own session.
import page from "./page.html";
import callPage from "./call.html";
import { BUSINESS } from "./store.js";
import { inbox, conversation, transcript, CONVERSATION, CALL_BACK, SEND_TEXT } from "./inbox.js";
import { search } from "./search.js";
import { screenRequest, closeScreens } from "./webring.js";
import { lineApi, downloadPart, line } from "./line.js";
import { usageApi } from "./usage.js";
import { setupApi, voiceSample } from "./setup.js";
import { topicsApi, allTopics } from "./topics.js";
import { talkRequest } from "./talk.js";
import { hello } from "./chat.js";
import { setTextDone } from "./texts.js";
import { liveCalls, ownerCalls } from "./live.js";
import { noteApi, endedCalls } from "./notes.js";
import { sendText, sentTexts, canText, LONGEST } from "./send.js";
import { callBackState, startCallBack } from "./callback.js";
import { ringApi } from "./referee.js";
import { takeOverApi } from "./takeover.js";
import { handOffApi } from "./handoff.js";
import { nextThree, setReminder, cancelReminder, setDone } from "./reminders.js";

const MINUTE = 60e3, DAY = 86400e3;
const CODE_LIFE = 10 * MINUTE, TRIES = 5;
// Anyone can ask for a code. These keep strangers from filling the inbox or using up the day's free
// emails (Resend allows 100), which call messages need too.
const CODES_PER_VISITOR = 8, CODES_PER_DAY = 20;
const SESSION_LIFE = 90 * DAY; // since the device was last used

const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const secret = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

// __Host- cookies can't be set or read by any other site under consult-matt.com.
const cookie = (name, value, ms) => `__Host-${name}=${value}; Path=/; Max-Age=${ms / 1000}; Secure; HttpOnly; SameSite=Lax`;
const readCookie = (request, name) => (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)__Host-${name}=([0-9a-f]{64})(?:;|$)`))?.[1];

function reply(status, body, cookies = []) {
  const r = Response.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  for (const c of cookies) r.headers.append("set-cookie", c);
  return r;
}

// One home connection owns a whole IPv6 /64, so count that as one visitor.
export function visitor(request) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::"), left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

function deviceName(request) {
  const ua = request.headers.get("user-agent") || "";
  const pick = (list) => list.find(([, find]) => find.test(ua))?.[0];
  const browser = pick([["Front Desk app", /FrontDeskApp/], ["Edge", /Edg/], ["Firefox", /Firefox|FxiOS/], ["Chrome", /Chrome|CriOS/], ["Safari", /Safari/]]) || "Browser";
  const system = pick([["Android", /Android/], ["iPhone", /iPhone/], ["iPad", /iPad/], ["Windows", /Windows/], ["Chromebook", /CrOS/], ["Mac", /Mac OS/], ["Linux", /Linux/]]);
  return system ? `${browser} on ${system}` : browser;
}

async function sendCode(request, env, email) {
  const now = Date.now(), ticket = secret(), who = visitor(request);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, "0");
  // Counting and saving in one statement, so requests arriving together can't slip past the limits.
  const saved = await env.DB.prepare(`INSERT INTO sign_in_codes (id, business_id, code_hash, visitor, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5
    WHERE (SELECT count(*) FROM sign_in_codes WHERE business_id = ?2 AND created_at > ?6) < ?7
      AND (SELECT count(*) FROM sign_in_codes WHERE business_id = ?2 AND created_at > ?6 AND visitor = ?4) < ?8`)
    .bind(await hash(ticket), BUSINESS, await hash(`${ticket}:${code}`), who, now, now - DAY, CODES_PER_DAY, CODES_PER_VISITOR).run();
  if (!saved.meta.changes) return reply(429, { error: "Too many codes today. Try again tomorrow. Devices already signed in still work." });
  const sent = await email(env, "Your Front Desk sign-in code",
    `${code.slice(0, 4)} ${code.slice(4)}\n\nIt works for 10 minutes, only in the browser where you asked for it.\n\nIf you didn't ask, ignore this. Never give the code to anyone.`);
  if (!sent) return reply(502, { error: "The email couldn't be sent. Try again in a minute." });
  return reply(200, { sent: true }, [cookie("code", ticket, CODE_LIFE)]);
}

// A code only works with the secret from the browser that asked for it. So a stranger can't guess at
// Matthew's code, or use up his tries.
async function useCode(request, env) {
  if (+(request.headers.get("content-length") || 0) > 1000) return reply(413, { error: "Too long." });
  const typed = String((await request.json().catch(() => null))?.code ?? "").replace(/[\s-]/g, "");
  if (!/^\d{8}$/.test(typed)) return reply(400, { error: "The code is 8 digits." });
  const old = reply(401, { error: "That code no longer works. Get a new one.", expired: true });
  const ticket = readCookie(request, "code");
  if (!ticket) return old;
  const now = Date.now(), id = await hash(ticket), token = secret();
  // One transaction: a right code signs in once, however many times it arrives.
  const [tried] = await env.DB.batch([
    env.DB.prepare(`UPDATE sign_in_codes SET tries = tries + 1, used_at = CASE WHEN code_hash = ?2 THEN ?3 END
      WHERE id = ?1 AND used_at IS NULL AND tries < ?4 AND created_at > ?5 RETURNING used_at, tries`).bind(id, await hash(`${ticket}:${typed}`), now, TRIES, now - CODE_LIFE),
    env.DB.prepare(`INSERT INTO sessions (business_id, token_hash, device, created_at, last_seen_at)
      SELECT ?1, ?2, ?3, ?4, ?4 WHERE changes() = 1 AND EXISTS (SELECT 1 FROM sign_in_codes WHERE id = ?5 AND used_at IS NOT NULL)`).bind(BUSINESS, await hash(token), deviceName(request), now, id),
  ]);
  const row = tried.results[0];
  if (!row) return old;
  if (!row.used_at) return row.tries < TRIES ? reply(401, { error: "That's not the code. Check the newest email." }) : old;
  return reply(200, { signedIn: true }, [cookie("session", token, SESSION_LIFE), cookie("code", "", 0)]);
}

// Who is asking? Returns nothing unless this device is signed in.
async function session(request, env) {
  const token = readCookie(request, "session");
  if (!token) return null;
  const now = Date.now();
  const row = await env.DB.prepare("SELECT id, last_seen_at FROM sessions WHERE token_hash = ?1 AND business_id = ?2 AND last_seen_at > ?3").bind(await hash(token), BUSINESS, now - SESSION_LIFE).first();
  if (!row) return null;
  if (row.last_seen_at > now - DAY) return { id: row.id };
  await env.DB.prepare("UPDATE sessions SET last_seen_at = ?1 WHERE id = ?2").bind(now, row.id).run();
  return { id: row.id, renew: cookie("session", token, SESSION_LIFE) };
}

async function signedInApi(request, env, path, me) {
  if (path === "/api/inbox" && request.method === "GET") {
    // The inbox says when the line is off, so it isn't forgotten. If that can't be read, the page keeps what it showed.
    const [list, settings] = await Promise.all([inbox(env, ...["filter", "topic"].map((k) => new URL(request.url).searchParams.get(k))), line(env, "settings").catch(() => null)]);
    return reply(200, { ...list, ...(settings && { lineOff: settings.off }) });
  }
  if (path === "/api/live" && request.method === "GET") {
    // "ended" is extra: if it can't be read it is left out, and the live words still come.
    const [calls, yours, ended] = await Promise.all([liveCalls(env), ownerCalls(env), endedCalls(env).catch((e) => console.error("ended calls", e.message))]);
    return reply(200, { calls, yours, ended, nextThree: nextThree() });
  }
  // Sent in the body, not the address, so names and numbers typed here stay out of request logs.
  if (path === "/api/search" && request.method === "POST") {
    if (+(request.headers.get("content-length") || 0) > 1000) return reply(413, { error: "Too long." });
    return reply(200, await search(env, (await request.json().catch(() => null))?.q ?? ""));
  }
  if (path === "/api/line" || path === "/api/line/blocked" || path === "/api/line/favorites") {
    const done = await lineApi(request, env, path);
    if (done) return reply(...done);
  }
  if (path === "/api/usage") {
    const done = await usageApi(request, env);
    if (done) return reply(...done);
  }
  // A browser opens a WebSocket with a GET, and sends cookies from any site under consult-matt.com, so the
  // page's own Origin is checked here.
  if (path === "/api/setup/talk" && request.method === "GET" && request.headers.get("upgrade") === "websocket")
    return request.headers.get("origin") === new URL(request.url).origin ? talkRequest(env, request) : reply(403, { error: "Not allowed." });
  // The same goes for a screen waiting for website calls, and for answering one (webring.js).
  const answering = path.match(/^\/api\/calls\/(CA[0-9a-f]{32})\/talk$/);
  if ((path === "/api/screen" || answering) && request.method === "GET" && request.headers.get("upgrade") === "websocket") {
    const { origin, searchParams } = new URL(request.url);
    if (request.headers.get("origin") !== origin) return reply(403, { error: "Not allowed." });
    if (!answering) return screenRequest(env, request, me.id);
    return env.CALL.get(env.CALL.idFromName(answering[1])).fetch(new Request(`${origin}${path}?by=screen:${me.id}&round=${+searchParams.get("round") || 0}${searchParams.has("take") ? "&take=1" : ""}`, request));
  }
  if (path === "/api/setup" || path.startsWith("/api/setup/")) {
    const done = await setupApi(request, env, path);
    if (done) return reply(...done);
  }
  if (path.startsWith("/api/topics") || path.includes("/topics/")) {
    const done = await topicsApi(request, env, path);
    if (done) return reply(...done);
  }
  if (path.startsWith("/api/voices/") && request.method === "GET")
    return (await voiceSample(request, env, path.slice(12))) || reply(404, { error: "No sample for that voice." });
  if (path.startsWith("/api/download/") && request.method === "GET") {
    const part = await downloadPart(env, path.slice(14), +new URL(request.url).searchParams.get("after") || 0);
    if (part) return reply(200, part);
  }
  const thread = path.match(CONVERSATION);
  if (thread && request.method === "GET") {
    const found = await conversation(env, thread[1]);
    if (!found) return reply(404, { error: "Not found." });
    // Listed apart from the calls, so an older app doesn't take his own texts for the caller's.
    const person = thread[1].startsWith("p");
    return reply(200, { ...found, sent: person ? await sentTexts(env, +thread[1].slice(1)) : [], canText: await canText(env, thread[1]), topics: await allTopics(env), callBack: await callBackState(env, thread[1]) });
  }
  const texting = path.match(SEND_TEXT);
  if (texting && request.method === "POST") {
    if (+(request.headers.get("content-length") || 0) > LONGEST * 8) return reply(413, { error: "Too long." });
    return reply(...(await sendText(env, texting[1], (await request.json().catch(() => null)) || {}, new URL(request.url).origin)));
  }
  const back = path.match(CALL_BACK);
  if (back && request.method === "POST") return reply(...(await startCallBack(env, back[1], new URL(request.url).origin)));
  const take = path.match(/^\/api\/calls\/(CA[0-9a-f]{32})\/takeover$/);
  if (take && request.method === "POST") return reply(...(await takeOverApi(env, take[1], new URL(request.url).origin)));
  const hand = path.match(/^\/api\/calls\/(CA[0-9a-f]{32})\/handoff$/);
  if (hand && request.method === "POST") return reply(...(await handOffApi(env, hand[1], new URL(request.url).origin)));
  const ringing = path.match(/^\/api\/calls\/(CA[0-9a-f]{32})\/ring$/);
  if (ringing) return reply(...(await ringApi(request, env, ringing[1], me.id)));
  const noted = path.match(/^\/api\/calls\/(CA[0-9a-f]{32})\/note$/);
  if (noted && request.method === "PUT") return reply(...(await noteApi(request, env, noted[1])));
  const call = path.match(/^\/api\/calls\/(CA[0-9a-f]{32})(\/reminder)?$/);
  if (call && !call[2] && request.method === "GET") {
    const found = await transcript(env, call[1]);
    return found ? reply(200, { ...found, topics: await allTopics(env), callBack: await callBackState(env, found.conversation) }) : reply(404, { error: "Not found." });
  }
  if (call?.[2] && request.method === "PUT") {
    // The page sends the time on the button, so a tap on an old page can't set a different day.
    const { at } = (await request.json().catch(() => null)) || {};
    if (at !== nextThree()) return reply(409, { error: "That time has passed. Try again." });
    const remindAt = await setReminder(env, call[1], at);
    return remindAt ? reply(200, { remindAt }) : reply(409, { error: "Nothing is open on that call." });
  }
  if (call?.[2] && request.method === "DELETE") {
    await cancelReminder(env, call[1]);
    return reply(200, { remindAt: null });
  }
  const message = path.match(/^\/api\/messages\/(CA[0-9a-f]{32}:(?:\d{1,4}|voicemail))\/done$/);
  if (message && (request.method === "PUT" || request.method === "DELETE")) {
    const done = request.method === "PUT";
    return (await setDone(env, message[1], done)) ? reply(200, { done }) : reply(404, { error: "Not found." });
  }
  const text = path.match(/^\/api\/messages\/((?:SM|MM)[0-9a-f]{32})\/done$/);
  if (text && (request.method === "PUT" || request.method === "DELETE")) {
    const done = request.method === "PUT";
    return (await setTextDone(env, text[1], done)) ? reply(200, { done }) : reply(404, { error: "Not found." });
  }
  const one = path.match(/^\/api\/devices\/(\d{1,15})$/);
  if (path === "/api/devices" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT id, device, created_at, last_seen_at FROM sessions WHERE business_id = ?1 AND last_seen_at > ?2 ORDER BY last_seen_at DESC, id DESC").bind(BUSINESS, Date.now() - SESSION_LIFE).all();
    return reply(200, { devices: results.map((d) => ({ id: d.id, name: d.device, signedInAt: d.created_at, lastSeenAt: d.last_seen_at, thisOne: d.id === me.id })) });
  }
  if (path === "/api/devices" && request.method === "DELETE") { // everywhere, and codes still waiting to be typed
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE business_id = ?1").bind(BUSINESS),
      env.DB.prepare("UPDATE sign_in_codes SET used_at = ?2 WHERE business_id = ?1 AND used_at IS NULL").bind(BUSINESS, Date.now()),
    ]);
    await closeScreens(env);
    return reply(200, { signedOut: true }, [cookie("session", "", 0)]);
  }
  if (one && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM sessions WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, +one[1]).run();
    await closeScreens(env, +one[1]);
    return reply(200, { signedOut: true }, +one[1] === me.id ? [cookie("session", "", 0)] : []);
  }
  return reply(404, { error: "Not found." });
}

// Everything under /api/. Only the two sign-in steps work without a session, so new routes are private by default.
export async function api(request, env, email) {
  const { pathname: path, origin } = new URL(request.url);
  try {
    // Another website can't press buttons here on Matthew's behalf.
    if (request.method !== "GET" && request.headers.get("origin") !== origin) return reply(403, { error: "Not allowed." });
    if (request.method === "POST" && path === "/api/code") return await sendCode(request, env, email);
    if (request.method === "POST" && path === "/api/session") return await useCode(request, env);
    const me = await session(request, env);
    if (!me) return reply(401, { error: "Sign in first." });
    const r = await signedInApi(request, env, path, me);
    if (me.renew && r.status !== 101 && !r.headers.has("set-cookie")) r.headers.append("set-cookie", me.renew);
    return r;
  } catch (e) {
    console.error("web app", e.message);
    return reply(503, { error: "Something went wrong. Try again in a minute." });
  }
}

export const webPage = () => serve(page);
export const visitorPage = () => serve(callPage.replace("HELLO", hello)); // the only page anyone can open (webcall.js)
function serve(html) {
  const nonce = secret();
  return new Response(html.replaceAll("NONCE", nonce), { headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; media-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
  } });
}

export async function forgetOldSignIns(env, now = Date.now()) {
  if (!env.DB) return;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sign_in_codes WHERE created_at < ?1").bind(now - DAY),
    env.DB.prepare("DELETE FROM sessions WHERE last_seen_at < ?1").bind(now - SESSION_LIFE),
  ]);
}
