// The business line's settings, blocked numbers and running costs. They live in one Durable Object, not in
// wrangler.jsonc, so an upload never undoes them, and not in D1, so calls don't depend on the database.
// It handles one request at a time, so calls arriving together can't slip past a limit.
import { BUSINESS, personNumber, forgetOldTranscripts, oldTranscripts } from "./store.js";
import { NUMBER, CHECKED, longestCall, CALLBACK_MINUTES, callbackCost, takeoverMost, TEXT_MOST } from "./prices.js";
import { inCentral } from "./reminders.js";
import { googleDay, KINDS } from "./usage.js";
import { route, usual, validHours, HOURS } from "./route.js";

export const line = (env, method, ...args) => env.CALL.get(env.CALL.idFromName(`line:${BUSINESS}`)).line(method, ...args);

const CHOICES = {
  monthlyLimit: [5, 10, 20, 30, 50, 100], // dollars
  callsPerDay: [5, 10, 20, 40, 60, 100],
  minutes: [3, 4, 5, 6, 8, 10],
  transcriptDays: [30, 90, 182, 365, 730],
  hidden: ["answer", "voicemail"], // callers who hide their number
  web: [false, true], // calls from the website's button
  off: [false, true], // the whole line: a message and voicemail only
  answer: ["ring", "assistant", "only"], // who answers (route.js)
  ringSeconds: [12, 15, 18, 21, 24, 27, 30],
  favoritesRing: [true, false],
};
const MOST_BLOCKED = 500;
const MOST_FAVORITES = 50;
const DESCRIPTIONS_A_DAY = 20; // rules filled in from a description
const TEXTS_A_DAY = 30; // ones Matthew sends
const TALKS_A_DAY = 5; // each uses one of the voice connections that calls need too
// Calls from the website (webcall.js). Anyone can start one, so these come on top of the limits for every call.
const WEB_STARTS = 5, WEB_STARTS_ALL = 40; // a day: for one visitor, and for everyone
const WEB_CALLS = 10; // a day with the assistant, so strangers can't use up what phone callers need
const WEB_AT_ONCE = 2;
const WEB_MINUTES = 5;
// Website chats (chat.js). Google allows a project only so many text requests a day (reported as 500 on the free plan,
// Dec 22, 2026), and Matthew's own tools need some of them.
const CHATS = 5, CHATS_ALL = 40; // a day: for one visitor, and for everyone
const CHAT_REPLIES = 30, VISITOR_REPLIES = 60, ALL_REPLIES = 200; // in one chat, then a day
const RINGING = 90e3; // long enough to ring the cell and press 1

const days = (now) => { const { year, month, day } = inCentral(now), two = (n) => String(n).padStart(2, "0"); return { month: `${year}-${two(month)}`, day: `${year}-${two(month)}-${two(day)}` }; };

function settings(sql, env) {
  const or = (value, other) => (+value >= 1 ? +value : other);
  const s = { monthlyLimit: or(env.MONTHLY_LIMIT, 20), callsPerDay: or(env.MAX_CALLS_PER_DAY, 60), minutes: or(env.MAX_MINUTES, 6), transcriptDays: or(env.TRANSCRIPT_DAYS, 365), hidden: "answer", web: false, off: false, ...usual(env), work: HOURS, favoritesRing: true, favorites: [] };
  for (const { name, value } of sql.exec("SELECT name, value FROM settings")) if (name in s) s[name] = JSON.parse(value);
  return s;
}
const put = (sql, name, value) => sql.exec("INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value", name, JSON.stringify(value));

function costs(sql, env, now) {
  const s = settings(sql, env), { month, day } = days(now);
  // A call back nobody answered and Twilio never reported on (still waiting on its first ring) cost nothing.
  sql.exec("UPDATE costs SET phone = 0 WHERE phone > 0 AND call_id IN (SELECT 'back:' || id FROM callback WHERE until = at + ? AND until <= ?)", RINGING, now);
  sql.exec("UPDATE costs SET phone = 0 WHERE phone > 0 AND call_id IN (SELECT 'take:' || id FROM takeover WHERE until = at + ? AND until <= ?)", RINGING, now);
  const { assistant, calls } = sql.exec("SELECT coalesce(sum(assistant), 0) AS assistant, coalesce(sum(phone), 0) AS calls FROM costs WHERE month = ?", month).one();
  const { today } = sql.exec("SELECT count(*) AS today FROM costs WHERE day = ? AND started = 1", day).one();
  const { texts } = sql.exec("SELECT coalesce(sum(phone), 0) AS texts FROM costs WHERE month = ? AND call_id LIKE 'text:%'", month).one();
  const total = NUMBER + assistant + calls;
  // There has to be room for one more call at its longest, so the estimate never passes the limit.
  const paused = total + longestCall(s.minutes) > s.monthlyLimit * 1e6 ? "month" : today >= s.callsPerDay ? "day" : null;
  return { total, assistant, calls: calls - texts, texts, number: NUMBER, today, paused };
}
// Why the assistant is paused, and whether Matthew still has to be told.
function refusal(sql, why, now) {
  const when = days(now)[why], [told] = sql.exec("SELECT value FROM settings WHERE name = ?", `told ${why}`);
  if (told?.value === JSON.stringify(when)) return { why };
  put(sql, `told ${why}`, when);
  return { why, tell: true };
}

// Runs inside the Durable Object. None of these wait for anything, so each one happens all at once.
// The one call back under way, if any.
const current = (sql, id, now) => sql.exec("SELECT * FROM callback WHERE id = ? AND until > ?", id, now).toArray()[0];
const takingOver = (sql, id, now) => sql.exec("SELECT * FROM takeover WHERE id = ? AND until > ?", id, now).toArray()[0];
// Matthew has one cell, so one call back or take-over rings it at a time.
const cellBusy = (sql, now) => ["callback", "takeover"].some((t) => sql.exec(`SELECT 1 FROM ${t} WHERE until > ?`, now).toArray().length);
const isBlocked = (sql, number) => !!sql.exec("SELECT 1 FROM blocked WHERE number = ?", number).toArray().length;

const methods = {
  settings,
  blocked: (sql, env, number) => isBlocked(sql, number),
  // A call came in: is the caller blocked, and could the assistant take it?
  arrive(sql, env, from, to, now = Date.now()) {
    const number = personNumber(from, to);
    const s = settings(sql, env), { hidden, off } = s;
    const blocked = number ? isBlocked(sql, number) : hidden === "voicemail";
    if (off) return { blocked, off }; // no notice about limits: nothing is going to ring
    const { paused } = costs(sql, env, now);
    return { blocked, route: route(s, number, now), ringSeconds: s.ringSeconds, ...(!blocked && paused && refusal(sql, paused, now)) };
  },
  // Asks for assistant time. The longest it could cost is set aside until the call reports what it really cost.
  claim(sql, env, id, now = Date.now()) {
    const { minutes, off } = settings(sql, env), [known] = sql.exec("SELECT started FROM costs WHERE call_id = ?", id);
    if (known?.started) return { minutes }; // Twilio may ask twice
    if (off) return { off }; // switched off while this call was ringing your cell
    const { paused } = costs(sql, env, now), { month, day } = days(now);
    if (paused) return refusal(sql, paused, now);
    sql.exec(`INSERT INTO costs (call_id, month, day, started, assistant) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT DO UPDATE SET month = excluded.month, day = excluded.day, started = 1, assistant = excluded.assistant`, id, month, day, longestCall(minutes));
    return { minutes };
  },
  // Someone pressed the button on the website. Counted first, whatever happens next.
  webArrive(sql, env, id, from, now = Date.now()) {
    const { day } = days(now), s = settings(sql, env);
    sql.exec("DELETE FROM web WHERE day <> ? AND until < ?", day, now);
    const { all, mine } = sql.exec("SELECT count(*) AS 'all', coalesce(sum(visitor = ?), 0) AS mine FROM web WHERE day = ?", from, day).one();
    if (mine >= WEB_STARTS || all >= WEB_STARTS_ALL) return { why: "many" };
    sql.exec("INSERT INTO web (id, visitor, day) VALUES (?, ?, ?)", id, from, day);
    if (isBlocked(sql, from)) return { why: "blocked" };
    if (s.off || !s.web) return { why: "off" };
    return {};
  },
  // Assistant time for a website call: its own limits, then the ones every call has.
  webClaim(sql, env, id, from, now = Date.now()) {
    const { day } = days(now);
    if (!settings(sql, env).web) return { why: "off" };
    const { busy, today } = sql.exec("SELECT coalesce(sum(until > ?), 0) AS busy, coalesce(sum(day = ? AND until > 0), 0) AS today FROM web WHERE id <> ?", now, day, id).one();
    if (busy >= WEB_AT_ONCE) return { why: "busy" };
    if (today >= (+env.WEB_CALLS_PER_DAY || WEB_CALLS)) return { why: "web" };
    const room = methods.claim(sql, env, id, now);
    if (!room.minutes) return room;
    const minutes = Math.min(room.minutes, WEB_MINUTES);
    sql.exec("UPDATE web SET until = ? WHERE id = ?", now + (minutes + 1) * 60e3, id); // in case its end is never reported
    return { minutes };
  },
  // A visitor wrote their first words in the chat.
  chatArrive(sql, env, id, from, now = Date.now()) {
    const { day } = days(now), s = settings(sql, env);
    // Yesterday's stay: a chat can go on past midnight, and its own limit goes with it. Later ones are forgotten (chat.js).
    sql.exec("DELETE FROM chats WHERE day < ?", days(now - 86400e3).day);
    if (s.off || !s.web || isBlocked(sql, from)) return { why: "away" };
    const { all, mine } = sql.exec("SELECT count(*) AS 'all', coalesce(sum(visitor = ?), 0) AS mine FROM chats WHERE day = ?", from, day).one();
    if (mine >= CHATS || all >= CHATS_ALL) return { why: "many" };
    sql.exec("INSERT INTO chats (id, visitor, day) VALUES (?, ?, ?)", id, from, day);
    return {};
  },
  // Room for one reply. Set aside like a call, and settled with spent().
  chatReply(sql, env, id, size, chat, from, now = Date.now()) {
    const { month, day } = days(now), s = settings(sql, env), most = Math.max(TEXT_MOST, size);
    if (s.off || !s.web || isBlocked(sql, from)) return { why: "away" };
    const { all, mine, here } = sql.exec("SELECT coalesce(sum(replies), 0) AS 'all', coalesce(sum(replies * (visitor = ?)), 0) AS mine, coalesce(sum(replies * (id = ?)), 0) AS here FROM chats WHERE day = ? OR id = ?", from, chat, day, chat).one();
    if (here >= CHAT_REPLIES) return { why: "long" };
    if (mine >= VISITOR_REPLIES || all >= ALL_REPLIES) return { why: "many" };
    if (costs(sql, env, now).total + most > s.monthlyLimit * 1e6) return { why: "away" };
    sql.exec("INSERT INTO chats (id, visitor, day, replies) VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET replies = replies + 1, day = excluded.day", chat, from, day);
    sql.exec("INSERT INTO costs (call_id, month, day, assistant) VALUES (?, ?, ?, ?)", id, month, day, most);
    return {};
  },
  // Matthew can be on one website call at a time, whichever screens he has open. Two would both hear him. Renewed
  // while he's on, so a call that vanished holds him for a minute at most.
  webTalk(sql, env, id, now = Date.now()) {
    sql.exec("DELETE FROM talking WHERE until < ?", now);
    if (sql.exec("SELECT 1 FROM talking WHERE id <> ?", id).toArray().length) return { other: true, why: "You're already on another website call. Hang up there first." };
    sql.exec("INSERT INTO talking (id, until) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET until = ?2", id, now + 60e3);
    return { ok: true };
  },
  webTalking(sql, env, now = Date.now()) { return sql.exec("SELECT id FROM talking WHERE until >= ?", now).toArray().map((t) => t.id); },
  webTalkOver(sql, env, id) { sql.exec("DELETE FROM talking WHERE id = ?", id); },
  webOver(sql, env, id, now = Date.now()) { sql.exec("UPDATE web SET until = min(until, ?) WHERE id = ?", now, id); },
  // Room for the assistant to take a call Matthew hands to it (handoff.js), on top of any time the call has had.
  handoff(sql, env, id, most, now = Date.now()) {
    const { off, callsPerDay, monthlyLimit } = settings(sql, env), [known] = sql.exec("SELECT started FROM costs WHERE call_id = ?", id);
    if (off) return { why: "off" };
    const { total, today } = costs(sql, env, now), { month, day } = days(now);
    if (total + most > monthlyLimit * 1e6) return { why: "month" };
    if (!known?.started && today >= callsPerDay) return { why: "day" };
    sql.exec(`INSERT INTO costs (call_id, month, day, started, assistant) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT DO UPDATE SET started = 1, assistant = assistant + excluded.assistant`, id, month, day, most);
    return { was: known?.started ?? 0 };
  },
  unhandoff(sql, env, id, most, was) { sql.exec("UPDATE costs SET assistant = max(0, assistant - ?), started = ? WHERE call_id = ?", most, was, id); },
  // Room to accept one more collect call. Counted before the key is pressed, so two calls at once can't pass
  // the limit, and one call can never be counted, or pressed, twice. Every accepted call counts, under any rule.
  accept(sql, env, id, perDay, perMonth, now = Date.now()) {
    const { month, day } = days(now);
    if (settings(sql, env).off || sql.exec("SELECT 1 FROM accepted WHERE call_id = ?", id).toArray().length) return { ok: false };
    const { m, d } = sql.exec("SELECT count(*) AS m, coalesce(sum(day = ?), 0) AS d FROM accepted WHERE month = ?", day, month).one();
    if (d >= perDay || m >= perMonth) return { ok: false };
    sql.exec("INSERT INTO accepted VALUES (?, ?, ?)", id, month, day);
    return { ok: true };
  },
  // Room to fill in a rule from a description. Set aside like a call, and settled with spent().
  describe(sql, env, id, size = 0, now = Date.now()) {
    const most = Math.max(TEXT_MOST, size);
    const { month, day } = days(now);
    if (sql.exec("SELECT count(*) AS n FROM costs WHERE day = ? AND call_id LIKE 'rule:%'", day).one().n >= DESCRIPTIONS_A_DAY) return { why: "day" };
    if (costs(sql, env, now).total + most > settings(sql, env).monthlyLimit * 1e6) return { why: "month" };
    sql.exec("INSERT INTO costs (call_id, month, day, assistant) VALUES (?, ?, ?, ?)", id, month, day, most);
    return {};
  },
  // Room for one talk test (talk.js). The most it could cost is set aside, and settled with spent(). It
  // counts toward the money, not the day's assistant calls.
  talk(sql, env, id, most, now = Date.now()) {
    const { month, day } = days(now);
    if (sql.exec("SELECT count(*) AS n FROM costs WHERE day = ? AND call_id LIKE 'talk:%'", day).one().n >= TALKS_A_DAY) return { why: "day" };
    if (costs(sql, env, now).total + most > settings(sql, env).monthlyLimit * 1e6) return { why: "month" };
    sql.exec("INSERT INTO costs (call_id, month, day, assistant) VALUES (?, ?, ?, ?)", id, month, day, most);
    return {};
  },
  // Room to send one text. Counted before Twilio is asked, so taps together can't pass a limit.
  text(sql, env, id, most, now = Date.now()) {
    const { month, day } = days(now);
    if (sql.exec("SELECT count(*) AS n FROM costs WHERE day = ? AND call_id LIKE 'text:%'", day).one().n >= TEXTS_A_DAY) return { why: "day" };
    if (costs(sql, env, now).total + most > settings(sql, env).monthlyLimit * 1e6) return { why: "month" };
    sql.exec("INSERT INTO costs (call_id, month, day, phone) VALUES (?, ?, ?, ?)", `text:${id}`, month, day, most);
    return {};
  },
  unsent(sql, env, id) { sql.exec("UPDATE costs SET phone = 0 WHERE call_id = ?", `text:${id}`); },
  // What a call has cost so far. Safe to repeat. With no assistant cost yet, what was set aside stays.
  spent(sql, env, id, startedAt, phone, assistant) {
    const { month, day } = days(startedAt);
    sql.exec(`INSERT INTO costs (call_id, month, day, phone, assistant) VALUES (?1, ?2, ?3, ?4, coalesce(?5, 0))
      ON CONFLICT DO UPDATE SET phone = excluded.phone, assistant = coalesce(?5, assistant)`, id, month, day, phone, assistant ?? null);
  },
  // Call backs. One at a time, so two taps or two devices can't start two. The most it could cost is set aside
  // until Twilio says how long it really was.
  startCallback(sql, env, number, business, name, now = Date.now()) {
    if (isBlocked(sql, number)) return { why: "blocked" };
    if (cellBusy(sql, now)) return { why: "busy" };
    const most = callbackCost(CALLBACK_MINUTES * 60, CALLBACK_MINUTES * 60);
    if (costs(sql, env, now).total + most > settings(sql, env).monthlyLimit * 1e6) return { why: "month" };
    sql.exec("DELETE FROM callback WHERE at < ?", now - 86400e3); // after costs(), which releases lost ones
    const id = crypto.randomUUID(), { month, day } = days(now);
    sql.exec("INSERT INTO callback (id, number, business, name, at, until) VALUES (?, ?, ?, ?, ?, ?)", id, number, business, name ?? null, now, now + RINGING);
    sql.exec("INSERT INTO costs (call_id, month, day, phone) VALUES (?, ?, ?, ?)", `back:${id}`, month, day, most);
    return { id };
  },
  calling(sql, env, now = Date.now()) { return sql.exec("SELECT number FROM callback WHERE until > ?", now).toArray()[0]?.number ?? null; },
  // Matthew's cell answered. A request for a call back that's over, or too late, gets nothing.
  answerCallback(sql, env, id, now = Date.now()) {
    const c = current(sql, id, now);
    if (!c) return null;
    sql.exec("UPDATE callback SET until = ? WHERE id = ?", now + CALLBACK_MINUTES * 60e3 + RINGING, id);
    return { number: c.number, name: c.name };
  },
  // Matthew pressed 1.
  connectCallback(sql, env, id, now = Date.now()) {
    const c = current(sql, id, now);
    if (!c || isBlocked(sql, c.number)) return null;
    sql.exec("UPDATE callback SET connected = 1 WHERE id = ?", id);
    return { number: c.number, business: c.business };
  },
  dialedCallback(sql, env, id, seconds) { sql.exec("UPDATE callback SET seconds = ? WHERE id = ?", seconds, id); },
  // For the call's place in history. Nothing if he never pressed 1, because then nobody was called.
  calledBack(sql, env, id) { return sql.exec("SELECT number, business, at FROM callback WHERE id = ? AND connected = 1", id).toArray()[0] ?? null; },
  // Matthew's side of the call ended. With no word on how long the other side lasted, count it as just as long.
  endCallback(sql, env, id, cellSeconds) {
    const c = sql.exec("SELECT connected, seconds FROM callback WHERE id = ?", id).toArray()[0];
    if (!c) return;
    sql.exec("UPDATE callback SET until = 0 WHERE id = ?", id);
    sql.exec("UPDATE costs SET phone = ? WHERE call_id = ?", callbackCost(cellSeconds, c.seconds ?? (c.connected ? cellSeconds : 0)), `back:${id}`);
  },
  // Taking over from the assistant (takeover.js). Both sides are set aside at their longest until Twilio says
  // how long it was. Then the caller's own minutes are counted with the call, as always.
  startTakeover(sql, env, call, now = Date.now()) {
    if (cellBusy(sql, now)) return { why: "busy" };
    const most = takeoverMost();
    if (costs(sql, env, now).total + most > settings(sql, env).monthlyLimit * 1e6) return { why: "month" };
    sql.exec("DELETE FROM takeover WHERE at < ?", now - 86400e3);
    const id = crypto.randomUUID(), { month, day } = days(now);
    const { n } = sql.exec("INSERT INTO takeover (id, call, at, until) VALUES (?, ?, ?, ?) RETURNING rowid % 10 AS n", id, call, now, now + RINGING).one();
    sql.exec("INSERT INTO costs (call_id, month, day, phone) VALUES (?, ?, ?, ?)", `take:${id}`, month, day, most);
    return { id, n, until: now + RINGING };
  },
  takeover(sql, env, id, now = Date.now()) { const t = takingOver(sql, id, now); return t ? { call: t.call, moved: !!t.moved } : null; },
  // Matthew pressed 1. True once only, so the caller can't be moved twice.
  moveTakeover(sql, env, id, now = Date.now()) {
    const t = takingOver(sql, id, now);
    if (!t || t.moved) return false;
    sql.exec("UPDATE takeover SET moved = 1, until = ? WHERE id = ?", now + CALLBACK_MINUTES * 60e3 + RINGING, id);
    return true;
  },
  endTakeover(sql, env, id, seconds) {
    sql.exec("UPDATE takeover SET until = 0 WHERE id = ?", id);
    sql.exec("UPDATE costs SET phone = ? WHERE call_id = ?", callbackCost(seconds, 0), `take:${id}`);
  },
  // Requests to Google today, and when it last turned one down for being over a limit (usage.js).
  google(sql, env, kind, over, now = Date.now()) {
    const day = googleDay(now);
    sql.exec("DELETE FROM google WHERE day < ?", day);
    sql.exec(`INSERT INTO google VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET used = used + excluded.used, over_at = coalesce(excluded.over_at, over_at)`, day, kind, over ? 0 : 1, over ? now : null);
  },
  googleUse(sql, env, now = Date.now()) {
    const today = sql.exec("SELECT kind, used, over_at FROM google WHERE day = ?", googleDay(now)).toArray();
    const limits = Object.fromEntries(sql.exec("SELECT name, value FROM settings WHERE name LIKE 'google %'").toArray().map((r) => [r.name, JSON.parse(r.value)]));
    return Object.fromEntries(KINDS.map((k) => { const t = today.find((r) => r.kind === k); return [k, { used: t?.used ?? 0, overAt: t?.over_at ?? null, limit: limits[`google ${k}`] ?? null }]; }));
  },
  googleLimit(sql, env, kind, limit) { put(sql, `google ${kind}`, limit); },
  show(sql, env, now = Date.now()) {
    return { settings: settings(sql, env), costs: costs(sql, env, now), blocked: sql.exec("SELECT number, at FROM blocked ORDER BY at DESC, number").toArray() };
  },
  set(sql, env, name, value) {
    put(sql, name, value);
    if (["monthlyLimit", "callsPerDay", "minutes"].includes(name)) sql.exec("DELETE FROM settings WHERE name LIKE 'told %'"); // a new limit gets its own notice
  },
  // Adds a favorite, or takes one away. Done here so two screens can't undo each other.
  favorite(sql, env, number, add) {
    const list = settings(sql, env).favorites.filter((n) => n !== number);
    if (add && list.length >= MOST_FAVORITES) return false;
    put(sql, "favorites", add ? [...list, number] : list);
    return true;
  },
  block(sql, env, number, now = Date.now()) {
    if (sql.exec("SELECT count(*) AS n FROM blocked").one().n >= MOST_BLOCKED) return false;
    sql.exec("INSERT INTO blocked VALUES (?, ?) ON CONFLICT DO NOTHING", number, now);
    return true;
  },
  unblock(sql, env, number) { sql.exec("DELETE FROM blocked WHERE number = ?", number); },
};
export function runLine(sql, env, method, args) {
  sql.exec(`CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS callback (id TEXT PRIMARY KEY, number TEXT NOT NULL, business TEXT NOT NULL, name TEXT, at INTEGER NOT NULL, until INTEGER NOT NULL, connected INTEGER NOT NULL DEFAULT 0, seconds INTEGER);
    CREATE TABLE IF NOT EXISTS takeover (id TEXT PRIMARY KEY, call TEXT NOT NULL, at INTEGER NOT NULL, until INTEGER NOT NULL, moved INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS accepted (call_id TEXT PRIMARY KEY, month TEXT NOT NULL, day TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS google (day TEXT NOT NULL, kind TEXT NOT NULL, used INTEGER NOT NULL, over_at INTEGER, PRIMARY KEY (day, kind));
    CREATE TABLE IF NOT EXISTS web (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, day TEXT NOT NULL, until INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS talking (id TEXT PRIMARY KEY, until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, day TEXT NOT NULL, replies INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS blocked (number TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS costs (call_id TEXT PRIMARY KEY, month TEXT NOT NULL, day TEXT NOT NULL, started INTEGER NOT NULL DEFAULT 0, phone INTEGER NOT NULL DEFAULT 0, assistant INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS costs_by_month ON costs (month);
    CREATE INDEX IF NOT EXISTS costs_by_day ON costs (day)`);
  return methods[method](sql, env, ...args);
}

export function pausedEmail(env, why) {
  const what = why === "month" ? "This month's estimate has no room left for another assistant call. It starts again on the 1st, or when you raise the limit." : "Today's assistant calls are used up. It starts again at midnight Central, or when you raise the limit.";
  return ["The assistant is paused", `${what}\n\nUntil then, calls ring your cell, then go to voicemail.${env.PUBLIC_URL ? `\n\n${env.PUBLIC_URL}/#line` : ""}`];
}

// A number as Matthew might type it, in the form Twilio sends.
export function typedNumber(s) {
  const d = String(s ?? "").replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{6,14}$/.test(d) ? d : /^1?[2-9]\d{9}$/.test(d) ? `+1${d.slice(-10)}` : null;
}

// What the Business line screen asks for. Only reached with a signed-in session.
export async function lineApi(request, env, path) {
  const show = async () => {
    const [now, last] = await Promise.all([line(env, "show"), env.DB.prepare("SELECT to_number FROM calls WHERE business_id = ?1 AND to_number <> '' ORDER BY started_at DESC LIMIT 1").bind(BUSINESS).first()]);
    return [200, { ...now, choices: CHOICES, number: last?.to_number ?? null, pricesChecked: CHECKED }];
  };
  if (request.method === "GET") return path === "/api/line" ? show() : null;
  if (+(request.headers.get("content-length") || 0) > 1000) return [413, { error: "Too long." }];
  const body = (await request.json().catch(() => null)) || {};
  if (path === "/api/line/blocked" && (request.method === "PUT" || request.method === "DELETE")) {
    const number = /^web:[0-9a-f]{12}$/.test(body.number) ? body.number : typedNumber(body.number); // or a website visitor
    if (!number) return [400, { error: "That isn't a full phone number." }];
    if (request.method === "DELETE") await line(env, "unblock", number);
    else if (!(await line(env, "block", number))) return [409, { error: `You can block up to ${MOST_BLOCKED} numbers.` }];
    return show();
  }
  if (path === "/api/line/favorites" && (request.method === "PUT" || request.method === "DELETE")) {
    const number = typedNumber(body.number);
    if (!number) return [400, { error: "That isn't a full phone number." }];
    if (!(await line(env, "favorite", number, request.method === "PUT"))) return [409, { error: `You can have up to ${MOST_FAVORITES} favorites.` }];
    return show();
  }
  if (path !== "/api/line" || request.method !== "PUT") return null;
  const { name, value, confirm } = body;
  if (name === "work") {
    if (!validHours(value)) return [400, { error: "Pick at least one day, and two different times." }];
    await line(env, "set", name, { on: value.on, days: value.days, from: value.from, to: value.to });
    return show();
  }
  if (!Object.hasOwn(CHOICES, name) || !CHOICES[name].includes(value)) return [400, { error: "That isn't one of the choices." }];
  if (name !== "transcriptDays") { await line(env, "set", name, value); return show(); }
  // Keeping transcripts for less time deletes some now. The page has to send back how many, so nothing goes that wasn't shown.
  if (value < (await line(env, "settings")).transcriptDays) {
    const deletes = await oldTranscripts(env, value);
    if (confirm !== deletes) return [409, { deletes, error: "Confirm how many transcripts this deletes." }];
  }
  await line(env, "set", name, value);
  await forgetOldTranscripts(env, value);
  return show();
}

// Everything kept about callers, one table and 1,000 rows at a time. The page puts the file together, because
// the free plan limits how much one request can do.
export const TABLES = ["people", "calls", "messages", "transcript_lines", "reminders", "usage", "topics", "call_topics", "texts", "sent_texts"];
export async function downloadPart(env, table, after) {
  if (!TABLES.includes(table)) return null;
  const { results } = await env.DB.prepare(`SELECT rowid AS part_row, * FROM ${table} WHERE business_id = ?1 AND rowid > ?2 ORDER BY rowid LIMIT 1000`).bind(BUSINESS, after).all();
  const next = results.length === 1000 ? results.at(-1).part_row : null;
  for (const r of results) delete r.part_row;
  return { rows: results, next };
}
