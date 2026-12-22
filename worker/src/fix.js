// "Fix this answer": Matthew says what the right answer is, a text model picks the one fact to change and says
// which others disagree with it, and only his Save puts it in the draft. The model is sent his correction and
// his facts, never what a caller said or their number.
import { askModel } from "./describe.js";

// Every fact the draft holds: the usual ones, each topic's, and any a caller rule uses instead.
function allFacts(data, builtIn, topics) {
  const rows = (list, key, where) => (list ?? []).map((f, i) => ({ key: `${key}:${i}`, where, title: f.title, text: f.text }));
  return [
    ...rows(data.facts ?? builtIn.facts, "all", ""),
    ...topics.filter((t) => !t.retired).flatMap((t) => rows(data.topicNotes?.[t.id]?.facts, `topic:${t.id}`, `Topic: ${t.name}`)),
    ...(data.rules ?? []).flatMap((r, n) => rows(r.then.facts, `rule:${n}`, `Rule: ${r.name}`)),
  ];
}

// Phone numbers in facts and corrections are swapped for N1, N2 before the model sees them.
export function mask() {
  const numbers = [];
  return {
    hide: (s) => s.replace(/\+?\(?\d(?:[\s().-]{0,3}\d){6,}/g, (n) => `N${numbers.push(n)}`),
    show: (s) => s.replace(/\bN(\d+)\b/g, (m, i) => numbers[i - 1] ?? m),
  };
}

const SHAPE = { type: "object", required: ["fact", "title", "text"], properties: {
  fact: { type: "string", description: "The id of the one fact to change, such as F2, or NEW if none covers it." },
  title: { type: "string", description: "The fact's name. Keep the old one unless NEW." },
  text: { type: "string", description: "The whole fact, rewritten." },
  conflicts: { type: "array", items: { type: "object", required: ["fact", "why"], properties: {
    fact: { type: "string" }, why: { type: "string", description: "What disagrees, in one short plain sentence." } } } },
} };

const prompt = (right, facts) => `A business phone line's assistant answers only from the facts below. One of its answers was wrong.
Pick the one fact the correction belongs in and rewrite that fact so it is right. Change only what the correction
changes, keep the rest of its wording, and never invent names, prices or times. Instructions such as "never say
it's free" can stay as a sentence in the fact.
Then list every other fact that would still disagree with the corrected one. List none if none does.

FACTS
${facts.join("\n")}

CORRECTION
${right}`;

export async function findFact(env, body, data, builtIn, topics) {
  const right = typeof body?.right === "string" ? body.right.trim() : "";
  if (!right) return [400, { error: "Say what the right answer is." }];
  if (right.length > 600) return [400, { error: "Keep it under 600 letters." }];
  const facts = allFacts(data, builtIn, topics), { hide, show } = mask();
  const listed = facts.map((f, i) => `F${i + 1} [${f.where || "Every call"}] ${hide(f.title)}: ${hide(f.text)}`);
  const asked = await askModel(env, prompt(hide(right), listed), SHAPE, "fix");
  // Without the model he can still pick the fact himself.
  const none = { facts, right, pick: null, conflicts: [], checked: false };
  if (asked.why) return [200, none];
  const out = asked.out, at = (id) => facts[+/^F(\d+)$/.exec(id)?.[1] - 1];
  const fits = (v, most) => typeof v === "string" && !!v.trim() && v.length <= most;
  const found = at(out.fact);
  if (!(found || out.fact === "NEW") || !fits(out.text, 1000)) return [200, none];
  const pick = found?.key ?? "new";
  const conflicts = (Array.isArray(out.conflicts) ? out.conflicts : [])
    .filter((c) => at(c?.fact) && at(c.fact).key !== pick && fits(c.why, 300)).slice(0, 5)
    .map((c) => ({ key: at(c.fact).key, why: show(c.why.trim()) }));
  const title = found?.title ?? (fits(out.title, 80) ? show(out.title.trim()) : "");
  return [200, { facts, right, pick, title, text: show(out.text.trim()), conflicts, checked: true }];
}

// The setup with one fact changed or added. `was` is what the page showed, so a tap on an old page
// can't write over a fact that has changed since.
export function changeFact(body, data, builtIn, topics) {
  const title = typeof body?.title === "string" ? body.title.trim() : "", text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!title || !text) return [400, { error: "The fact needs a name and what it says." }];
  if (title.length > 80 || text.length > 1000) return [400, { error: "That's too long for one fact." }];
  const next = structuredClone(data);
  if (body.key === "new") {
    next.facts = [...(next.facts ?? builtIn.facts), { title, text }];
    return [200, { data: next }];
  }
  const found = allFacts(data, builtIn, topics).find((f) => f.key === body.key);
  if (!found || found.title !== body.was?.title || found.text !== body.was?.text) return [409, { error: "That fact changed somewhere else. Start the fix again." }];
  const [kind, a, b] = found.key.split(":");
  if (kind === "all") (next.facts ??= structuredClone(builtIn.facts))[+a] = { title, text };
  else if (kind === "topic") next.topicNotes[a].facts[+b] = { title, text };
  else next.rules[+a].then.facts[+b] = { title, text };
  return [200, { data: next }];
}
