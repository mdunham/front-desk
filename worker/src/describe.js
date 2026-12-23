// "Describe a rule": a text model turns Matthew's words into the caller rules form. Nothing is saved here.
// He reads the filled-in form, changes what's wrong and saves it with the rest of the draft.
import { line, typedNumber } from "./line.js";
import { validRules, ANSWERS, KINDS } from "./rules.js";
import { countGoogle } from "./usage.js";
import { textCost } from "./prices.js";
import { TONES, TALK } from "./profile.js";

export const TEXT_MODEL = "gemini-3.5-flash-lite";
const MOST_TOKENS = 2000, LONGEST = 600, PAUSES = [350, 500, 800, 1200];
// The only parts of a rule the model can fill in. Anything else it sends is dropped, so it can't set up
// accepting collect calls or anything added later.
const CHANGES = ["answer", "urgent", "minutes", "greetingOpen", "greetingClose", "tone", "talk", "pauseMs", "voice", "manner", "own", "questions"];

// Phone numbers stay here. The model sees "N1", "N2", and so on.
function hide(text) {
  const numbers = [], notes = [];
  const hidden = text.replace(/\+?\(?\d(?:[\s().-]{0,3}\d){6,}/g, (found) => {
    const number = typedNumber(found);
    if (!number) { notes.push(`"${found.trim()}" isn't a full phone number, so it was left out.`); return "a number"; }
    if (!numbers.includes(number)) numbers.push(number);
    return `N${numbers.indexOf(number) + 1}`;
  });
  return { hidden, numbers, notes };
}

function schema(voices) {
  const text = (description) => ({ type: "string", description }), one = (values) => ({ type: "string", enum: values });
  return { type: "object", required: ["name"], properties: {
    name: text("A short name for the rule, such as Mom or After hours."),
    numbers: { type: "array", items: { type: "string" }, description: "Which of N1, N2, ... the rule is for." },
    group: text("One of the named groups, only if the rule is for that group."),
    kind: one(KINDS),
    days: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, description: "0 is Sunday, 6 is Saturday." },
    from: text("Start time, 24-hour HH:MM."), to: text("End time, 24-hour HH:MM."),
    answer: one(ANSWERS), urgent: { type: "boolean" }, minutes: { type: "integer", minimum: 1, maximum: 10 },
    greetingOpen: text("Opening words of the greeting."), greetingClose: text("Closing words of the greeting."),
    tone: one(Object.keys(TONES)), talk: one(Object.keys(TALK)), pauseMs: { type: "integer", enum: PAUSES },
    voice: one(voices.map((v) => v.id)),
    manner: text("How the assistant should come across to these callers."),
    own: text("Other instructions for the assistant, and anything it may tell these callers."),
    questions: { type: "array", items: { type: "string" }, description: "Questions to ask instead of the usual ones." },
    cannot: text("Anything asked for that these fields can't do, in one short plain sentence."),
  } };
}

const prompt = (text, groups, voices) => `Turn the description below into one rule for a business phone line's automated assistant.
A rule says who it's for, when it applies, and what changes for those callers.
Fill in only what the description asks for, and leave everything else out. Never invent facts, names, prices or times.
Who: exactly one of numbers, group or kind. N1, N2 stand for phone numbers. kind "first" is first-time callers, "returning" is people who've called before, "withheld" is callers who hide their number.
When: leave days, from and to out unless the description limits them. Times are Central. from and to go together and may cross midnight.
answer: "ring" rings Matthew first, "assistant" lets the assistant answer first, "voicemail" goes straight to voicemail.
pauseMs: how long it waits when a caller pauses, shortest ${PAUSES[0]}, usual 500.
Voices: ${voices.map((v) => `${v.id} is ${v.name} (${v.about})`).join("; ")}.
Named groups: ${groups.length ? groups.map((g) => JSON.stringify(g)).join(", ") : "none"}.
The rule can't block a number, send a text, transfer to someone else or accept charges. Say so in "cannot".

DESCRIPTION
${text}`;

// Only what the form understands and would save. Each part is checked the same way a saved rule is.
function form(out, numbers, groups, voices, notes) {
  const fits = (more) => validRules([{ name: "x", who: { kind: "first" }, then: {}, ...more }], FIELDS(voices));
  const picked = (Array.isArray(out.numbers) ? out.numbers : []).map((n) => numbers[+String(n).replace(/^N/, "") - 1]).filter(Boolean);
  let who;
  if (picked.length) who = { numbers: [...new Set(picked)] };
  else if (groups.includes(out.group)) who = { group: out.group };
  else if (KINDS.includes(out.kind)) who = { kind: out.kind };
  else {
    who = { numbers };
    if (out.group) notes.push(`There's no group called "${String(out.group).slice(0, 60)}".`);
    if (!numbers.length) notes.push("Say who it's for: fill in the numbers, or pick under Who.");
  }
  const when = { ...(out.days?.length && out.days.length < 7 && { days: [...new Set(out.days)] }), ...((out.from || out.to) && { from: out.from, to: out.to }) };
  const limited = Object.keys(when).length > 0;
  if (limited && !fits({ when })) notes.push("The days or times didn't make sense, so check When.");
  const then = {};
  for (const key of CHANGES) {
    let value = out[key];
    if (typeof value === "string") value = value.trim();
    if (value === undefined || value === null || value === "" || value === false || (Array.isArray(value) && !value.length)) continue;
    if (fits({ then: { [key]: value } })) then[key] = value;
    else notes.push(`Part of it didn't fit the form (${key}), so it was left out.`);
  }
  const name = typeof out.name === "string" ? out.name.trim().slice(0, 60) : "";
  return { name, who, ...(limited && fits({ when }) && { when }), then };
}
const words = (most) => (v) => typeof v === "string" && v.length <= most;
const FIELDS = (voices) => ({
  greetingOpen: words(300), greetingClose: words(300), manner: words(600), own: words(2000),
  tone: (v) => Object.hasOwn(TONES, v), talk: (v) => Object.hasOwn(TALK, v),
  pauseMs: (v) => PAUSES.includes(v), voice: (v) => voices.some((x) => x.id === v),
  questions: (v) => Array.isArray(v) && v.length <= 10 && v.every((q) => words(200)(q) && q.trim()),
});

// One question to the text model, answered as a form. It costs a little, so room is set aside under the monthly
// limit first, and at most 20 are asked a day. Gives { out }, or { why: "day" | "month" | "failed" }.
// A website chat (chat.js) sends the whole conversation instead of `text`, and has limits of its own.
export async function askModel(env, text, shape, label, chat) {
  const asks = chat ? { systemInstruction: { parts: [{ text: chat.system }] }, contents: chat.contents } : { contents: [{ role: "user", parts: [{ text }] }] };
  // Set aside by size: a token is never less than a byte, and the answer is capped.
  const bytes = new TextEncoder().encode(JSON.stringify([asks, shape])).length;
  const id = `${chat ? "chat" : "rule"}:${crypto.randomUUID()}`, most = textCost({ promptTokenCount: bytes, candidatesTokenCount: MOST_TOKENS });
  const room = await (chat ? line(env, "chatReply", id, most, chat.id, chat.from) : line(env, "describe", id, most));
  if (room.why) return { why: room.why };
  await countGoogle(env, "text");
  try {
    const base = env.GEMINI_TEXT_URL || "https://generativelanguage.googleapis.com/v1beta/models";
    const r = await fetch(`${base}/${env.TEXT_MODEL || TEXT_MODEL}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        ...asks,
        generationConfig: { maxOutputTokens: MOST_TOKENS, responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: shape } } },
      }),
    });
    if (!r.ok) {
      if (r.status === 429) await countGoogle(env, "text", true);
      await line(env, "spent", id, Date.now(), 0, 0); // a refused request isn't billed
      console.error(label, r.status);
      return { why: "failed" };
    }
    const answer = await r.json();
    if (answer.usageMetadata) await line(env, "spent", id, Date.now(), 0, textCost(answer.usageMetadata));
    const out = JSON.parse(answer.candidates[0].content.parts.filter((p) => !p.thought).map((p) => p.text || "").join(""));
    if (!out || typeof out !== "object") throw new Error("not a form");
    return { out };
  } catch (e) {
    console.error(label, e.name); // not the message, which could quote what was typed
    return { why: "failed" };
  }
}

// "Describe a rule" itself.
export async function describeRule(env, body, voices) {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return [400, { error: "Say what the rule should do." }];
  if (text.length > LONGEST) return [400, { error: `Keep it under ${LONGEST} letters.` }];
  const groups = (Array.isArray(body.groups) ? body.groups : []).filter((g) => typeof g === "string" && g.trim() && g.length <= 60).slice(0, 20);
  const { hidden, numbers, notes } = hide(text);
  const asked = await askModel(env, prompt(hidden, groups, voices), schema(voices), "describe");
  if (asked.why) {
    if (asked.why === "failed") return [502, { error: "Couldn't fill in the form. Try again, or fill it in by hand." }];
    return [409, { error: asked.why === "month" ? "This month's limit has no room left for this. Fill the form in by hand." : "That's enough descriptions for today. Fill the form in by hand." }];
  }
  const out = asked.out;
  if (typeof out.cannot === "string" && out.cannot.trim()) notes.push(out.cannot.trim().slice(0, 200));
  if (/\bcollect\b|accept (the )?(charges|call)/i.test(text)) notes.push("Accepting a collect call can't be set up from a description.");
  return [200, { rule: form(out, numbers, groups, voices, notes), notes }];
}
