// Who answers (PLAN 4.5): Matthew's usual choice, his work hours and his favorites. A caller rule that
// picks who answers wins over all of it (index.js).
import { during } from "./rules.js";

export const HOURS = { on: false, days: [1, 2, 3, 4, 5], from: "06:00", to: "14:00" }; // Central time

// Where it starts, from the upload's own setting, and what applies if his can't be read.
export const usual = (env) => ({ answer: +env.RING_ME_SECONDS ? "ring" : "assistant", ringSeconds: +env.RING_ME_SECONDS || 18 });

const clock = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export const validHours = (w) => !!w && typeof w.on === "boolean" && clock(w.from) && clock(w.to) && w.from !== w.to
  && Array.isArray(w.days) && w.days.length >= 1 && new Set(w.days).size === w.days.length && w.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);

// "ring" is him first, then the assistant. "assistant" answers right away. "only" is him, then voicemail.
// A favorite always rings his phone. `number` is null for a withheld one.
export function route({ answer, work, favoritesRing, favorites }, number, now = Date.now()) {
  const favorite = favoritesRing && !!number && favorites.includes(number);
  if (favorite) return answer === "assistant" ? "ring" : answer;
  return work.on && during(work, now) ? "assistant" : answer;
}
