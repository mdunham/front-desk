// The assistant's setup in versions: one draft, one live, all past ones kept (docs/ASSISTANT.md).
// A call reads the live one once, as it starts, and keeps it to the end.
import { BUSINESS } from "./store.js";
import { validRules, validGroups, matchRule, needsHistory, explain } from "./rules.js";
import { line, typedNumber } from "./line.js";
import { route, usual } from "./route.js";
import { describeRule } from "./describe.js";
import { findFact, changeFact } from "./fix.js";
import { typedTest, typedQuestion } from "./typed.js";
import { allTopics } from "./topics.js";
import { profile, greeting, automated, instructions, TONES, TALK } from "./profile.js";

// The parts of the setup a version holds. Owner, business name and the demo stay in code.
const { greetingOpen, greetingClose, facts, questions } = profile;
export const builtIn = { greetingOpen, greetingClose, facts, questions };

// The voices the screen offers, all tried on the live model. Each has a saved sample in worker/voices.
export const VOICES = [
  { id: "en-us-varo", name: "Laid back", about: "36, Northwest, encouraging" },
  { id: "en-us-csagent-3", name: "Relaxed", about: "36, Northwest, customer service" },
  { id: "en-us-tutor-3", name: "Clear", about: "37, Northwest, friendly" },
  { id: "en-us-concierge-4", name: "Lively", about: "35, Midwest" },
  { id: "achird", name: "Warm", about: "General American" },
];

const short = (v, most) => typeof v === "string" && !!v.trim() && v.length <= most;
const FIELDS = {
  greetingOpen: (v) => short(v, 300),
  greetingClose: (v) => short(v, 300),
  facts: (v) => Array.isArray(v) && v.length <= 60 && v.every((f) => f && short(f.title, 80) && short(f.text, 1000)) && JSON.stringify(v).length <= 12000,
  questions: (v) => Array.isArray(v) && v.length <= 10 && v.every((q) => short(q, 200)),
  // All the rest are optional. Empty means the built-in way, and the Worker's own VOICE and PAUSE_MS.
  tone: (v) => Object.hasOwn(TONES, v),
  talk: (v) => Object.hasOwn(TALK, v),
  manner: (v) => short(v, 600),
  own: (v) => short(v, 2000),
  voice: (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(v),
  pauseMs: (v) => Number.isInteger(v) && v >= 200 && v <= 2000,
  // Caller rules and the named groups of numbers they can point at. See rules.js.
  rules: (v) => validRules(v, OVERRIDES),
  groups: validGroups,
  // Each topic's own facts and questions, by the topic's number. The list of topics is in topics.js.
  topicNotes: (v) => !!v && typeof v === "object" && !Array.isArray(v) && JSON.stringify(v).length <= 12000 && Object.entries(v).every(([id, n]) =>
    /^\d{1,15}$/.test(id) && !!n && Object.keys(n).every((k) => k === "facts" || k === "questions")
    && (n.facts === undefined || FIELDS.facts(n.facts)) && (n.questions === undefined || FIELDS.questions(n.questions))),
};
// A rule can replace any of these. The rest belong to the whole setup.
const OVERRIDES = Object.fromEntries(Object.entries(FIELDS).filter(([k]) => !["rules", "groups", "topicNotes"].includes(k)));

// Only known fields with sensible values. Anything else, stored or sent, is dropped for the built-in one.
const clean = (data) => Object.fromEntries(Object.entries(data || {}).filter(([k, v]) => Object.hasOwn(FIELDS, k) && FIELDS[k](v)));

// Numbers in rules and groups may be typed any usual way. One that isn't a phone number is named.
function tidyNumbers(data) {
  let bad = null;
  const fix = (list, where) => Array.isArray(list) ? list.map((n) => typedNumber(n) ?? ((bad ??= `"${String(n).slice(0, 30)}" in ${where} isn't a full phone number.`), n)) : list;
  if (Array.isArray(data?.rules)) for (const r of data.rules) if (r?.who?.numbers) r.who.numbers = fix(r.who.numbers, `the rule "${r.name}"`);
  if (Array.isArray(data?.groups)) for (const g of data.groups) if (g) g.numbers = fix(g.numbers, `the group "${g.name}"`);
  return bad;
}

// The number and time picked on a screen for trying the rules out.
function typedCaller(body) {
  const typed = String(body?.number ?? "").trim(), number = typed ? typedNumber(typed) : null;
  if (typed && !number) return { error: "That isn't a full phone number. Leave it empty to try a withheld one." };
  const when = body?.when;
  if (when && !(Number.isInteger(when.day) && when.day >= 0 && when.day <= 6 && /^([01]\d|2[0-3]):[0-5]\d$/.test(when.time))) return { error: "Pick both a day and a time." };
  return { number, when };
}
// What is settled for this number before any rule is looked at, on the Business line screen.
async function settledFirst(env, number) {
  const now = await line(env, "show").catch(() => null);
  if (!now) return {};
  if (number && now.blocked.some((b) => b.number === number)) return { stops: true, note: "This number is blocked, so it goes to voicemail and no rule applies." };
  if (!number && now.settings.hidden === "voicemail") return { stops: true, note: "Withheld numbers go straight to voicemail on the Business line screen, so no rule applies." };
  return { settings: now.settings, ...(now.settings.off && { note: "Your line is off right now, so every call goes to voicemail." }) };
}

// "Try a number": which rule on the screen would take this call, and why. Nothing is saved.
async function tryNumber(env, body) {
  const { number, when, error } = typedCaller(body);
  if (error) return [400, { error }];
  const data = { rules: body.rules, groups: body.groups };
  const problem = tidyNumbers(data);
  if (problem) return [400, { error: problem }];
  const { rules = [], groups = [] } = clean(data);
  if (body.rules?.length && !rules.length) return [400, { error: "Check the rules and try again." }];
  const [before, first] = await Promise.all([number ? calledBefore(env, { from: number }) : undefined, settledFirst(env, number)]);
  return [200, { number, first: first.note ?? null, ...explain({ rules, groups }, number, when, before) }];
}

// What a test starts from, typed or talked: the draft, or what's live when there's no draft, as it would
// be for this caller. `plan` is missing when there is nothing to test, and `out` says why.
async function planToTest(env, body) {
  const { number, when, error } = typedCaller(body);
  if (error) return { status: 400, out: { error } };
  const draft = await one(env, "draft");
  if ((draft?.id ?? null) !== (body?.draft ?? null)) return { status: stale[0], out: stale[1] };
  const version = draft || (await one(env, "live"));
  const [before, topics, first] = await Promise.all([number ? calledBefore(env, { from: number }) : undefined, allTopics(env), settledFirst(env, number)]);
  const time = when ? { today: when.day, at: +when.time.slice(0, 2) * 60 + +when.time.slice(3) } : Date.now();
  const plan = planFor(env, version, { from: number ?? "", to: "" }, time, before, topics);
  const notes = [first.note].filter(Boolean), seen = { rule: plan.rule, greeting: plan.greeting, notes, runs: [] };
  // The assistant never answers these callers, so there's nothing to ask it.
  if (first.stops) return { status: 200, out: { ...seen, rule: null, greeting: null } };
  if (plan.answer === "voicemail") return { status: 200, out: { ...seen, greeting: null, notes: [...notes, "This rule sends the caller straight to voicemail, so the assistant doesn't answer."] } };
  if (plan.accept) notes.push("On a real call it first listens to the recording and presses the key. The test skips that.");
  // A rule's choice, or else what "Who answers" says for this caller at this time.
  const how = plan.answer ?? (first.settings ? route(first.settings, number, time) : usual(env).answer);
  if (how === "ring" && env.OWNER_CELL) notes.push("Your cell rings first. This is what happens if you don't take it.");
  if (how === "only") notes.push("Only your cell rings for this caller, so the assistant doesn't answer. This is what it would say.");
  return { status: 200, out: seen, plan };
}

// "Test by typing": the draft answers a typed question.
async function testDraft(env, body) {
  const { question, error } = typedQuestion(body);
  if (error) return [400, { error }];
  const { status, out, plan } = await planToTest(env, body);
  if (!plan) return [status, out];
  const [asked, typed] = await typedTest(env, question, plan);
  return asked === 200 ? [200, { ...out, runs: typed.runs }] : [asked, typed];
}

// "Talk to the draft" (talk.js). The plan, and what to say about it on the screen, or why not.
export async function talkPlan(env, body) {
  const { out, plan } = await planToTest(env, body);
  const about = [out.rule ? `Uses the rule "${out.rule}".` : "No rule applies.", ...(out.notes ?? [])].join(" ");
  return plan ? { plan, about } : { error: out.error ?? out.notes.join(" ") };
}

// The finished plan for one call: the version, with the first matching caller rule laid over it.
// `call` is { from, to }. The assistant only ever sees the result, never the rules or their names.
export function planFor(env, version, call, now = Date.now(), before, topics = []) {
  const data = clean(version?.data), rule = matchRule(data, call, now, before);
  const { answer = null, urgent = false, minutes = null, topic = null, accept = null, ...changes } = rule?.then ?? {};
  const p = { ...profile, ...data, ...changes };
  const on = topics.filter((t) => !t.retired).map((t) => ({ ...t, facts: data.topicNotes?.[t.id]?.facts ?? [], questions: data.topicNotes?.[t.id]?.questions ?? [] }));
  // A topic's questions are numbered after the usual ones, and only asked on calls about it.
  const asks = [...p.questions, ...on.flatMap((t) => t.questions.map((q) => `(Only if the call is about ${t.name}) ${q}`))];
  return {
    version: version?.id ?? null,
    rule: rule?.name ?? null,
    // A recording can't be left ringing Matthew's cell, so the assistant takes these first.
    answer: accept ? "assistant" : answer, accept, urgent, minutes,
    topic: on.some((t) => t.id === topic) ? topic : null,
    topics: on.map(({ id, name }) => ({ id, name })),
    greeting: greeting(p),
    instructions: instructions({ ...p, questions: asks }, call.from, on, call.chat),
    questions: [...p.questions, ...on.flatMap((t) => t.questions)],
    voice: p.voice || env.VOICE,
    pauseMs: p.pauseMs || +env.PAUSE_MS || 500,
  };
}

// Whether this number has called before now. Nothing if the database can't say.
const calledBefore = async (env, { from, id = "" }) =>
  !!(await env.DB.prepare("SELECT 1 FROM calls c JOIN people p ON p.id = c.person_id WHERE p.business_id = ?1 AND p.number = ?2 AND c.id <> ?3 AND NOT c.outgoing LIMIT 1").bind(BUSINESS, from, id).first());

const read = (row) => row && { id: row.id, state: row.state, createdAt: row.created_at, publishedAt: row.published_at, data: JSON.parse(row.data) };
const one = async (env, state) =>
  read(await env.DB.prepare("SELECT * FROM versions WHERE business_id = ?1 AND state = ?2").bind(BUSINESS, state).first());

// Never fails and never takes long: a database that's down or slow means the built-in setup.
export async function livePlan(env, call, wait = 1500) {
  let timer;
  const read = async () => {
    // Trouble with the topics costs the tags, never the published setup.
    const [version, topics] = await Promise.all([one(env, "live"), allTopics(env).catch((e) => (console.error("topics", e.message), []))]);
    const before = needsHistory(clean(version?.data).rules) ? await calledBefore(env, call).catch((e) => void console.error("history", e.message)) : undefined;
    return planFor(env, version, call, Date.now(), before, topics);
  };
  try {
    return await Promise.race([read(), new Promise((_, no) => (timer = setTimeout(() => no(new Error("too slow")), wait)))]);
  } catch (e) {
    console.error("setup", e.message);
    return planFor(env, null, call);
  } finally { clearTimeout(timer); }
}

const insert = (env, state, data, now, published = null) =>
  env.DB.prepare("INSERT INTO versions (business_id, state, data, created_at, published_at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(BUSINESS, state, data, now, published);
// Puts a version live, and moves the live one to past, together or not at all. The draft becomes the live one. A
// past one is copied, so its own row still says when it was live before.
const goLive = (env, id, from, now) => [
  env.DB.prepare("UPDATE versions SET state = 'past' WHERE business_id = ?1 AND state = 'live' AND EXISTS (SELECT 1 FROM versions WHERE business_id = ?1 AND id = ?2 AND state = ?3)").bind(BUSINESS, id, from),
  env.DB.prepare(from === "past"
    ? "INSERT INTO versions (business_id, state, data, created_at, published_at) SELECT ?1, 'live', data, ?4, ?4 FROM versions WHERE business_id = ?1 AND id = ?2 AND state = ?3"
    : "UPDATE versions SET state = 'live', published_at = ?4 WHERE business_id = ?1 AND id = ?2 AND state = ?3").bind(BUSINESS, id, from, now),
];

async function show(env) {
  const { results } = await env.DB.prepare("SELECT id, state, created_at, published_at FROM versions WHERE business_id = ?1 AND state = 'past' ORDER BY published_at DESC, id DESC LIMIT 100").bind(BUSINESS).all();
  const screen = { voices: VOICES, voice: env.VOICE, pauseMs: +env.PAUSE_MS || 500, automated: automated(profile) };
  return { builtIn, screen, topics: await allTopics(env), draft: (await one(env, "draft")) || null, live: (await one(env, "live")) || null, past: results.map((r) => ({ id: r.id, createdAt: r.created_at, publishedAt: r.published_at })) };
}

// A saved sample of one voice, so listening never costs a call to Google. The files are in the public
// repository, which saves putting audio into every upload.
const SAMPLES = "https://raw.githubusercontent.com/mdunham/front-desk/main/worker/voices";
export async function voiceSample(request, env, id) {
  if (!VOICES.some((v) => v.id === id)) return null;
  const r = await fetch(`${env.VOICES_URL || SAMPLES}/${id}.mp3`, { signal: AbortSignal.timeout(8000), cf: { cacheTtl: 86400, cacheEverything: true } });
  if (!r.ok) return null;
  const all = await r.arrayBuffer();
  const headers = { "content-type": "audio/mpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "accept-ranges": "bytes" };
  // Safari only plays audio from a server that can send part of a file.
  const [, from, to] = request.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/) || [];
  if (from === undefined || +from >= all.byteLength) return new Response(all, { headers });
  const end = Math.min(to ? +to : all.byteLength - 1, all.byteLength - 1);
  return new Response(all.slice(+from, end + 1), { status: 206, headers: { ...headers, "content-range": `bytes ${from}-${end}/${all.byteLength}` } });
}

const stale = [409, { error: "The draft changed somewhere else. Reload to see it." }];
// Each save is a new row, so its number says which draft the page has. Gives the new number, or false if another
// save got there first.
async function replaceDraft(env, draft, data, now) {
  try {
    const done = await env.DB.batch([
      env.DB.prepare("DELETE FROM versions WHERE business_id = ?1 AND state = 'draft' AND id = ?2").bind(BUSINESS, draft?.id ?? 0),
      insert(env, "draft", JSON.stringify(data), now),
    ]);
    return done.at(-1).meta.last_row_id;
  } catch (e) {
    if (/UNIQUE/.test(e.message)) return false; // two first saves at once
    throw e;
  }
}

// What the setup screens ask for. Only reached with a signed-in session.
export async function setupApi(request, env, path) {
  const method = request.method, old = path.match(/^\/api\/setup\/versions\/(\d{1,15})\/live$/), now = Date.now();
  if (path === "/api/setup" && method === "GET") return [200, await show(env)];

  if (path === "/api/setup/try" && method === "POST") {
    if (+(request.headers.get("content-length") || 0) > 60000) return [413, { error: "Too long." }];
    return tryNumber(env, await request.json().catch(() => null));
  }

  if (path === "/api/setup/test" && method === "POST") {
    if (+(request.headers.get("content-length") || 0) > 3000) return [413, { error: "Too long." }];
    return testDraft(env, await request.json().catch(() => null));
  }

  if (path === "/api/setup/describe" && method === "POST") {
    if (+(request.headers.get("content-length") || 0) > 5000) return [413, { error: "Too long." }];
    return describeRule(env, await request.json().catch(() => null), VOICES);
  }

  if (path === "/api/setup/draft" && method === "PUT") {
    if (+(request.headers.get("content-length") || 0) > 60000) return [413, { error: "Too long." }];
    const body = await request.json().catch(() => null), problem = tidyNumbers(body?.data);
    if (problem) return [400, { error: problem }];
    const data = clean(body?.data);
    const bad = Object.keys(body?.data || {}).filter((k) => !Object.hasOwn(data, k));
    if (!body?.data || bad.length) return [400, { error: `Check this and try again: ${bad.join(", ") || "nothing was sent"}.` }];
    const lost = data.rules?.find((r) => r.who.group && !data.groups?.some((g) => g.name === r.who.group));
    if (lost) return [400, { error: `The rule "${lost.name}" uses a group that isn't there.` }];
    // `base` is the draft the page was showing, so an old tab can't save over newer work.
    const draft = await one(env, "draft");
    if ((draft?.id ?? null) !== (body.base ?? null)) return stale;
    const saved = await replaceDraft(env, draft, data, now), all = saved && (await show(env));
    // Another device may have saved since. This page publishes the draft it is given, so it is never given that one.
    return all && all.draft?.id === saved ? [200, all] : stale;
  }

  // "Fix this answer": find the one fact to change, then change it in the draft. See fix.js.
  if ((path === "/api/setup/fix" || path === "/api/setup/fix/save") && method === "POST") {
    if (+(request.headers.get("content-length") || 0) > 6000) return [413, { error: "Too long." }];
    const body = await request.json().catch(() => null);
    const draft = await one(env, "draft"), live = draft ? null : await one(env, "live");
    const data = clean((draft || live)?.data), topics = await allTopics(env);
    if (path === "/api/setup/fix") return findFact(env, body, data, builtIn, topics);
    const [status, changed] = changeFact(body, data, builtIn, topics);
    if (status !== 200) return [status, changed];
    // The same checks as any other save, so a fix can't grow the setup past its limits.
    if (Object.keys(changed.data).length !== Object.keys(clean(changed.data)).length) return [400, { error: "There are too many facts, or they're too long. Shorten one on the Assistant screen." }];
    return (await replaceDraft(env, draft, changed.data, now)) ? [200, { saved: true }] : stale;
  }

  if (path === "/api/setup/publish" && method === "POST") {
    const { draft } = (await request.json().catch(() => null)) || {};
    const found = await one(env, "draft");
    if (!found || found.id !== draft) return [409, { error: "That draft changed or was already published. Reload to see it." }];
    // The first publish keeps the built-in setup as a past version, so there is something to go back to.
    const done = await env.DB.batch([
      env.DB.prepare("INSERT INTO versions (business_id, state, data, created_at, published_at) SELECT ?1, 'past', ?2, ?3, 0 WHERE NOT EXISTS (SELECT 1 FROM versions WHERE business_id = ?1 AND state <> 'draft')").bind(BUSINESS, JSON.stringify(builtIn), now),
      ...goLive(env, found.id, "draft", now),
    ]);
    return done.at(-1).meta.changes ? [200, await show(env)] : [409, { error: "That draft changed or was already published. Reload to see it." }];
  }

  if (old && method === "POST") {
    const [, moved] = await env.DB.batch(goLive(env, +old[1], "past", now));
    return moved.meta.changes ? [200, await show(env)] : [409, { error: "That version isn't a past one. Reload to see it." }];
  }
  return null;
}
