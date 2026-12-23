// Search across names, numbers, messages, transcripts, texts, notes and topic names. Every word typed has to
// turn up somewhere in the same call or text. The index is kept by migrations/0003_search.sql. Topic names are read as they
// are today, so a rename needs nothing re-indexed.
import { BUSINESS } from "./store.js";
import { allTopics } from "./topics.js";

const SHOWN = 30, WORDS = 8;
// Calls and texts together.
const ITEMS = `(SELECT id, business_id, person_id, from_number, started_at FROM calls
  UNION ALL SELECT id, business_id, person_id, from_number, at FROM texts
  UNION ALL SELECT id, business_id, person_id, to_number, at FROM sent_texts)`;
const UNITS = Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").map((w, i) => [w, String(i)]));
UNITS.oh = UNITS.o = "0";
const TENS = Object.fromEntries("twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((w, i) => [w, String(i + 2)]));
const REPEAT = { double: 2, triple: 3 };

// The long numbers in a sentence, as digits, however they came out: "620-555-0163" or
// "six two oh, triple five, oh one sixty-three". Returns nothing if there are none.
export function digitsSaid(text) {
  const runs = [];
  let run = "", tens = "", times = 1;
  const add = (d) => { run += d.repeat(times); times = 1; };
  const flushTens = () => { if (tens) { add(tens + "0"); tens = ""; } };
  const end = () => { flushTens(); if (run.length >= 4) runs.push(run); run = ""; times = 1; };
  // Spaces and phone punctuation don't break a number up. Any other word does.
  for (const [t] of text.toLowerCase().matchAll(/\d+|\p{L}+|[^\p{L}\d\s,.()+-]+/gu)) {
    if (tens && UNITS[t] >= 1 && UNITS[t].length === 1) { add(tens + UNITS[t]); tens = ""; continue; }
    flushTens();
    if (/^\d/.test(t)) add(t);
    else if (Object.hasOwn(UNITS, t)) add(UNITS[t]);
    else if (Object.hasOwn(TENS, t)) tens = TENS[t];
    else if (Object.hasOwn(REPEAT, t)) times = REPEAT[t];
    else end();
  }
  end();
  return runs.join(" ") || null;
}

// What to look for: words (matched from their start, so "roof" finds "roofing") and runs of digits.
export function terms(query) {
  const q = String(query).trim().slice(0, 100);
  const asNumber = (s) => {
    if (!/^[\d().+-]+(\s+[\d().+-]+)*$/.test(s)) return null;
    const d = s.replace(/\D/g, "");
    return d.length < 3 || d.length > 40 ? null : // D1 allows 50 bytes in a LIKE
      d.length === 11 && d[0] === "1" ? d.slice(1) : d;
  };
  const whole = asNumber(q);
  if (whole) return [{ digits: whole, words: [...new Set([q.replace(/"/g, ""), whole])] }];
  return q.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).slice(0, WORDS).map((w) => {
    const word = w.replace(/"/g, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    // "prices" should also find "price".
    return { digits: asNumber(word), words: word.length > 3 && /[^s]s$/i.test(word) ? [word, word.slice(0, -1)] : [word] };
  });
}
const match = (t) => t.words.map((w) => `"${w}"*`).join(" OR ");

// Where the words are in a piece of text, as [start, end] pairs. Accents don't count, as in the index.
function found(body, term) {
  const plain = [...body].map((c) => c.normalize("NFD")[0].toLowerCase()).join("");
  const fold = (s) => [...s].map((c) => c.normalize("NFD")[0].toLowerCase()).join("");
  const spots = [];
  for (const w of term.words) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${fold(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "gu");
    for (const m of plain.matchAll(re)) spots.push([m.index, m.index + m[0].length]);
    if (spots.length) break;
  }
  return spots;
}

// A short piece of the text around the first match, with where to highlight.
function snippet(body, wanted) {
  const spots = wanted.flatMap((t) => found(body, t)).sort((a, b) => a[0] - b[0]);
  const from = spots.length && spots[0][0] > 60 ? body.lastIndexOf(" ", spots[0][0] - 40) + 1 : 0;
  const text = (from ? "…" : "") + body.slice(from, from + 160) + (body.length > from + 160 ? "…" : "");
  const shift = (from ? 1 : 0) - from, marks = [];
  for (const [a, b] of spots) {
    if (a + shift >= text.length || (marks.length && a + shift < marks.at(-1)[1])) continue;
    marks.push([a + shift, Math.min(b + shift, text.length)]);
  }
  return { text, marks };
}

export async function search(env, query) {
  const wanted = terms(query);
  if (!wanted.length || String(query).trim().length < 2) return { results: [] };

  // ?1 is the business. Each term adds its words, and its digits if it has any.
  const binds = [BUSINESS];
  const topics = await allTopics(env);
  const places = wanted.map((t) => {
    const named = topics.filter((x) => found(x.name, t).length).map((x) => x.id);
    return { words: `?${binds.push(match(t))}`, digits: t.digits && `?${binds.push(`%${t.digits}%`)}`, topics: named.length && `?${binds.push(JSON.stringify(named))}` };
  });
  const docs = (p, columns) => `SELECT ${columns} FROM search_fts f JOIN search_docs d ON d.id = f.rowid WHERE search_fts MATCH ${p.words} AND d.business_id = ?1`;
  const byDigits = (p, columns) => `SELECT ${columns} FROM search_docs d WHERE d.business_id = ?1 AND d.digits IS NOT NULL AND d.digits LIKE ${p.digits}`;
  const calls = (p) => [
    `${docs(p, "d.call_id")} AND d.call_id IS NOT NULL`,
    `SELECT c.id FROM ${ITEMS} c WHERE c.business_id = ?1 AND c.person_id IN (${docs(p, "d.person_id")} AND d.source = 'person')`,
    ...(p.digits ? [`${byDigits(p, "d.call_id")} AND d.call_id IS NOT NULL`] : []),
    ...(p.topics ? [`SELECT call_id FROM call_topics WHERE business_id = ?1 AND topic_id IN (SELECT value FROM json_each(${p.topics}))`] : []),
  ].join(" UNION ");
  const { results: hits } = await env.DB.prepare(`SELECT k.id, k.person_id, k.from_number, k.started_at,
      coalesce((SELECT name FROM people WHERE id = k.person_id),
        (SELECT m.name FROM messages m JOIN calls o ON o.id = m.call_id WHERE o.business_id = ?1 AND (o.person_id = k.person_id OR o.id = k.id) AND m.name IS NOT NULL ORDER BY m.created_at DESC LIMIT 1)) AS name,
      (SELECT json_group_array(t.name) FROM call_topics ct JOIN topics t ON t.id = ct.topic_id WHERE ct.business_id = ?1 AND ct.call_id = k.id) AS topics
    FROM ${ITEMS} k WHERE k.business_id = ?1 ${places.map((p) => `AND k.id IN (${calls(p)})`).join(" ")}
    ORDER BY k.started_at DESC, k.id DESC LIMIT ${SHOWN + 1}`).bind(...binds).all();
  if (!hits.length) return { results: [] };

  // What to show under each call: the piece of it that holds the most of what was typed.
  const n = binds.push(JSON.stringify(hits.map((h) => h.id)));
  const inCalls = `d.call_id IN (SELECT value FROM json_each(?${n}))`;
  const columns = "d.id, d.call_id, d.source, d.who, d.body";
  const { results: pieces } = await env.DB.prepare(places.flatMap((p) => [`${docs(p, columns)} AND ${inCalls}`, ...(p.digits ? [`${byDigits(p, columns)} AND ${inCalls}`] : [])]).join(" UNION ")).bind(...binds).all();
  // What was said beats a message about it, and both beat the bare phone number.
  const rank = { line: 3, text: 3, note: 2, message: 1, number: 0 };
  const score = (d) => wanted.filter((t) => found(d.body, t).length).length * 10 + rank[d.source];

  return {
    more: hits.length > SHOWN,
    results: hits.slice(0, SHOWN).map((h) => {
      const best = pieces.filter((d) => d.call_id === h.id).sort((a, b) => score(b) - score(a) || a.id - b.id)[0];
      const tags = JSON.parse(h.topics);
      // When none of the words are in what was saved, the topic is why the call is here.
      const named = !(best && score(best) >= 10) && tags.filter((name) => wanted.some((t) => found(name, t).length));
      const shown = named?.length ? { source: "topic", who: null, ...snippet(named.join(" · "), wanted) }
        : { source: best?.source ?? "person", who: best?.who ?? null, ...(best ? snippet(best.body, wanted) : { text: "", marks: [] }) };
      return { id: h.id, conversation: h.person_id ? `p${h.person_id}` : h.id, number: h.from_number, name: h.name, at: h.started_at, topics: tags, ...shown };
    }),
  };
}
