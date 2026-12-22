// Collect-style calls (docs/ASSISTANT.md, "Collect calls"). The server listens to the recording and presses
// the key. The assistant has no tool for it, so nobody can talk it into accepting.
export const LISTEN_MS = 45e3, QUIET_MS = 4e3;

// What a rule needs to accept: the key, words the recording says, and the most accepted calls a day and a month.
export const validAccept = (a) => !!a && typeof a === "object" && Object.keys(a).every((k) => ["key", "words", "perDay", "perMonth"].includes(k))
  && typeof a.key === "string" && /^[0-9*#]$/.test(a.key)
  && typeof a.words === "string" && a.words.length <= 80 && plain(a.words).length >= 4
  && Number.isInteger(a.perDay) && a.perDay >= 1 && a.perDay <= 5
  && Number.isInteger(a.perMonth) && a.perMonth >= 1 && a.perMonth <= 31;

// Transcripts write "press 1" or "press one", with any punctuation.
const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").map((w) => (DIGITS.includes(w) ? String(DIGITS.indexOf(w)) : w)).join(" ");
export const says = (heard, words) => ` ${plain(heard)} `.includes(` ${plain(words)} `);
// A collect call from a number nobody listed.
export const isCollect = (heard) => says(heard, "collect call") && /\b(accept|press)\b/.test(plain(heard));
