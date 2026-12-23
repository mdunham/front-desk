// Caller rules (docs/ASSISTANT.md): who, when, and what changes. The first rule that matches is the only one used.
// Caller ID can be faked, so a rule changes how a call goes, never what a caller is trusted with.
import { personNumber, isWeb } from "./store.js";
import { inCentral } from "./reminders.js";
import { validAccept } from "./collect.js";

export const ANSWERS = ["ring", "assistant", "voicemail"]; // who answers first. Asking for a person still works.
export const KINDS = ["returning", "first", "withheld"];

const object = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => object(v) && Object.keys(v).every((k) => keys.includes(k));
const name = (v) => typeof v === "string" && !!v.trim() && v.length <= 60;
const numbers = (v) => Array.isArray(v) && v.length >= 1 && v.length <= 100 && v.every((n) => typeof n === "string" && /^\+[1-9]\d{6,14}$/.test(n));
const time = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

const who = (w) => only(w, ["numbers", "group", "kind"]) && Object.keys(w).length === 1 && (numbers(w.numbers) || name(w.group) || KINDS.includes(w.kind));
// days are 0 (Sunday) to 6. from and to are Central time, and go together.
const when = (t) => only(t, ["days", "from", "to"]) && (t.days !== undefined || t.from !== undefined)
  && (t.days === undefined || (Array.isArray(t.days) && t.days.length >= 1 && t.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)))
  && (t.from === undefined ? t.to === undefined : time(t.from) && time(t.to) && t.from !== t.to);

export const validGroups = (v) => Array.isArray(v) && v.length <= 20 && v.every((g) => only(g, ["name", "numbers"]) && name(g.name) && numbers(g.numbers));

// `fields` checks the parts of the setup a rule may replace.
export const validRules = (v, fields) => Array.isArray(v) && v.length <= 50 && JSON.stringify(v).length <= 30000 && v.every((r) =>
  only(r, ["name", "off", "who", "when", "then"]) && name(r.name) && (r.off === undefined || typeof r.off === "boolean") && who(r.who)
  && (r.when === undefined || when(r.when)) && object(r.then)
  // Accepting is only for exact numbers, never a group or a kind of caller, and the assistant has to answer.
  && (r.then.accept === undefined || (!!r.who.numbers && [undefined, "assistant"].includes(r.then.answer)))
  && Object.entries(r.then).every(([k, x]) =>
    k === "answer" ? ANSWERS.includes(x)
    : k === "accept" ? validAccept(x)
    : k === "urgent" ? typeof x === "boolean"
    : k === "topic" ? Number.isInteger(x) && x > 0
    : k === "minutes" ? Number.isInteger(x) && x >= 1 && x <= 10
    : Object.hasOwn(fields, k) && fields[k](x)));

const minutes = (s) => +s.slice(0, 2) * 60 + +s.slice(3);

// Wall-clock time in Central, so a clock change needs nothing special. A window that crosses midnight
// belongs to the day it starts on. `today` is 0 (Sunday) to 6, `at` is minutes after midnight.
function covers(t, today, at) {
  if (!t) return true;
  const on = (day) => !t.days || t.days.includes(day);
  if (t.from === undefined) return on(today);
  const from = minutes(t.from), to = minutes(t.to);
  if (from < to) return on(today) && at >= from && at < to;
  return (on(today) && at >= from) || (on((today + 6) % 7) && at < to);
}
// `now` is a time, or already a weekday and minute in Central, as "Test by typing" picks them.
function wall(now) {
  if (typeof now === "object") return now;
  const c = inCentral(now);
  return { today: new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay(), at: c.hour * 60 + c.minute };
}
export const during = (t, now) => !t || covers(t, wall(now).today, wall(now).at);

export const needsHistory = (rules) => !!rules?.some((r) => !r.off && (r.who.kind === "first" || r.who.kind === "returning"));

// `before` is whether this number has called before. Unknown (the database didn't say) matches neither.
const is = (w, number, groups, before) =>
  w.kind === "withheld" ? !number
  : !number ? false
  : w.kind ? before === (w.kind === "returning")
  : (w.numbers ?? groups.find((g) => g.name === w.group)?.numbers ?? []).includes(number);

export function matchRule({ rules = [], groups = [] }, { from = "", to = "" }, now, before) {
  if (isWeb(from)) return null; // no number to go by, and it isn't hiding one either
  const number = personNumber(from, to);
  return rules.find((r) => !r.off && is(r.who, number, groups, before) && during(r.when, now)) ?? null;
}

const notFor = (w, number, before) =>
  w.kind === "withheld" ? "Only for callers who hide their number"
  : !number ? "The number is withheld"
  : w.kind && before === undefined ? "Call history couldn't be read"
  : w.kind === "first" ? "Only for first-time callers, and this number has called before"
  : w.kind ? "Only for people who've called before, and this number hasn't"
  : w.group ? `This number isn't in the group "${w.group}"`
  : "This number isn't on its list";

// The same choice for "Try a number", with the reason every rule was or wasn't used. `time` is
// { day, time: "HH:MM" } in Central, or nothing for right now.
export function explain({ rules = [], groups = [] }, number, time, before, now = Date.now()) {
  const { today, at } = time ? { today: time.day, at: minutes(time.time) } : wall(now);
  let used = null;
  const checks = rules.map((r) => {
    if (used !== null) return { name: r.name, why: "Not looked at, since a rule above it matched" };
    const why = r.off ? "Turned off" : !is(r.who, number, groups, before) ? notFor(r.who, number, before) : !covers(r.when, today, at) ? "Not on this day or at this time" : null;
    if (why === null) used = r.name;
    return { name: r.name, why: why ?? "Matches, so it's used" };
  });
  return { rule: used, checks };
}
