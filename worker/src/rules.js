// Caller rules (docs/ASSISTANT.md): who, when, and what changes. The first rule that matches is the only one used.
// Caller ID can be faked, so a rule changes how a call goes, never what a caller is trusted with.
import { personNumber } from "./store.js";
import { inCentral } from "./reminders.js";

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
  && (r.when === undefined || when(r.when)) && object(r.then) && Object.entries(r.then).every(([k, x]) =>
    k === "answer" ? ANSWERS.includes(x)
    : k === "urgent" ? typeof x === "boolean"
    : k === "minutes" ? Number.isInteger(x) && x >= 1 && x <= 10
    : Object.hasOwn(fields, k) && fields[k](x)));

const minutes = (s) => +s.slice(0, 2) * 60 + +s.slice(3);

// Wall-clock time in Central, so a clock change needs nothing special. A window that crosses midnight
// belongs to the day it starts on.
export function during(t, now) {
  if (!t) return true;
  const c = inCentral(now), at = c.hour * 60 + c.minute, today = new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay();
  const on = (day) => !t.days || t.days.includes(day);
  if (t.from === undefined) return on(today);
  const from = minutes(t.from), to = minutes(t.to);
  if (from < to) return on(today) && at >= from && at < to;
  return (on(today) && at >= from) || (on((today + 6) % 7) && at < to);
}

export const needsHistory = (rules) => !!rules?.some((r) => !r.off && (r.who.kind === "first" || r.who.kind === "returning"));

// `before` is whether this number has called before. Unknown (the database didn't say) matches neither.
export function matchRule({ rules = [], groups = [] }, { from = "", to = "" }, now, before) {
  const number = personNumber(from, to);
  const is = (w) =>
    w.kind === "withheld" ? !number
    : !number ? false
    : w.kind ? before === (w.kind === "returning")
    : (w.numbers ?? groups.find((g) => g.name === w.group)?.numbers ?? []).includes(number);
  return rules.find((r) => !r.off && is(r.who) && during(r.when, now)) ?? null;
}
