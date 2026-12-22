// Calls from the button on Matthew's website (PLAN phase 8). The visitor's browser talks straight to the
// call's own Durable Object, so no phone company is involved. Anyone on the internet can press the button,
// so every start is counted before anything that costs money.
//
// A web call gets an id shaped like Twilio's, so the inbox, transcripts, notes and reminders treat it like any
// other. What marks it is where it's from: "web:" and a scrambled form of the visitor's address, which
// lets limits and blocking work without keeping the address itself.
import { livePlan } from "./setup.js";
import { line } from "./line.js";
import { visitor } from "./signin.js";
import { hello, LONGEST } from "./chat.js";

const reply = (status, body) => Response.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const said = (v, most) => (typeof v === "string" ? v.trim().slice(0, most) : "");
const ID = /^CA[0-9a-f]{32}$/;

// `tools` are index.js's own: ticket, same, hmac, within and email.
export async function webCallApi(request, env, ctx, tools) {
  const { pathname: path, origin } = new URL(request.url);
  if (request.method !== "POST") return reply(404, { error: "Not found." });
  // The call page is served from here, so a page on any other site can't start a call.
  if (request.headers.get("origin") !== origin) return reply(403, { error: "Not allowed." });
  if (+(request.headers.get("content-length") || 0) > 8000) return reply(413, { error: "Too long." });
  try {
    if (path === "/web/call") return await start(request, env, ctx, tools);
    if (path === "/web/chat") return await chat(request, env, tools);
    if (path === "/web/message") return await message(request, env, ctx, tools);
  } catch (e) { console.error("web call", e.message); return reply(503, { error: "Something went wrong. Try again in a minute." }); }
  return reply(404, { error: "Not found." });
}

// What marks this visitor, made from their address without keeping it.
const markOf = async (request, env, hmac) => `web:${hex(await hmac("SHA-256", env.TWILIO_AUTH_TOKEN, `web:${visitor(request)}`)).slice(0, 12)}`;
const newId = () => `CA${hex(crypto.getRandomValues(new Uint8Array(16)))}`;
const object = (env, id) => env.CALL.get(env.CALL.idFromName(id));

// Answers with the way in, or `why` nobody can talk now. Either way the visitor can leave a written message.
async function start(request, env, ctx, { ticket, same, hmac, within }) {
  const from = await markOf(request, env, hmac), id = newId(), call = object(env, id);
  // If the settings can't be read, nothing that costs money starts.
  const ask = (method) => within(2000, line(env, method, id, from)).catch((e) => (console.error("settings", e.message), { why: "trouble" }));
  const arrived = await ask("webArrive");
  if (arrived.why === "many") return reply(429, { error: "That's the most calls from here for one day. Please try again tomorrow." });
  await within(3000, call.save({ id, from, to: "", ...(arrived.why === "blocked" && { blocked: true }) }));
  const way = { id, key: await ticket(env, id) };
  // A blocked visitor is told what everyone hears when the line is off.
  const body = await request.json().catch(() => null), chatId = String(body?.chat?.id ?? "");
  if (body?.write) return reply(200, way); // only wants to leave a message
  if (arrived.why) return reply(200, { ...way, why: arrived.why === "trouble" ? "trouble" : "away" });

  const plan = await livePlan(env, { from, to: "", id });
  // They were just chatting, so the assistant on the call knows what about. Without it, the call goes on.
  if (ID.test(chatId) && same(await ticket(env, chatId), String(body.chat.key ?? ""))) {
    plan.instructions += await within(2000, object(env, chatId).chatSoFar()).catch((e) => (console.error("chat", e.message), ""));
    ctx.waitUntil(object(env, chatId).chatLeft().catch((e) => console.error("chat", e.message)));
  }
  await within(2000, call.keepPlan(plan));
  await call.save({ ...(plan.version && { version: plan.version }), rule: plan.rule });
  // Always the assistant, whatever "Who answers" says for phone calls. Asking it for Matthew rings his screens.
  const up = await within(5000, call.assistWeb()).catch((e) => {
    console.error("assistant not started", e.message);
    ctx.waitUntil(call.giveUp().catch((e) => console.error("give up", e.message)));
    return "trouble";
  });
  return reply(200, up === "ready" ? way : { ...way, why: up });
}

// One thing the visitor typed in the chat, and the assistant's reply. The first one starts the chat, so opening the
// page counts for nothing. Without a reply, `why` says what the page should do instead.
async function chat(request, env, { ticket, same, hmac, within }) {
  const body = (await request.json().catch(() => null)) || {}, words = said(body.text, LONGEST);
  let id = String(body.id ?? "");
  if (id && (!ID.test(id) || !same(await ticket(env, id), String(body.key ?? "")))) return reply(403, { error: "Not allowed." });
  if (id && body.leaving) { await object(env, id).chatLeft(); return reply(200, {}); }
  if (!words) return reply(400, { error: "Type something first." });
  if (!id) {
    const from = await markOf(request, env, hmac);
    id = newId();
    const { why } = await within(2000, line(env, "chatArrive", id, from)).catch((e) => (console.error("settings", e.message), { why: "trouble" }));
    if (why) return reply(200, { why });
    const plan = await livePlan(env, { from, to: "", id, chat: true });
    await within(2000, object(env, id).keepPlan(plan));
    await within(3000, object(env, id).save({ id, from, to: "", chat: true, outcome: "assistant", lines: [{ who: "Assistant", text: hello, at: Date.now() }], ...(plan.version && { version: plan.version }) }));
  }
  return reply(200, { id, key: await ticket(env, id), ...(await object(env, id).chatTurn(words)) });
}

// A written message, from someone who couldn't or didn't want to talk. One for each call.
async function message(request, env, ctx, { ticket, same, within, email }) {
  const body = (await request.json().catch(() => null)) || {}, id = String(body.id ?? "");
  if (!ID.test(id) || !same(await ticket(env, id), String(body.key ?? ""))) return reply(403, { error: "Not allowed." });
  const name = said(body.name, 80), callback = said(body.contact, 120), reason = said(body.message, 1500);
  if (!name || !callback || !reason) return reply(400, { error: "Add your name, a phone number or email, and your message." });
  const left = await within(3000, object(env, id).leaveWord({ name, callback, reason }));
  if (!left.ok) return reply(409, { error: left.why });
  if (left.send) ctx.waitUntil(email(env, `Website message from ${name}`, `${name} left a message on your website.\n\nReach them: ${callback}\n\n${reason}`).catch((e) => console.error("email", e.message)));
  return reply(200, { sent: true });
}
