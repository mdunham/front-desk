// The Business line screen: limits, costs, blocked callers, transcripts kept and the download. Run by run.mjs.
import { reportedCost, guessedCost, longestCall, phoneCost } from "../src/prices.js";
import { route, HOURS } from "../src/route.js";

export async function lineTests({ BASE, ok, emails, sql, post, mk, call, usage }) {
  const jar = {}, x = JSON.stringify, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const go = async (method, path, body, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, "cf-connecting-ip": "203.0.113.202", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && x(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const set = (name, value, confirm) => go("PUT", "/api/line", { name, value, confirm });
  const until = async (f) => { for (let i = 0; i < 25; i++, await wait(200)) if (await f()) return true; return false; };

  // Prices, worked out by hand from the published list.
  ok("cost: a 90-second call, 45 seconds with the assistant, 61 on your cell", phoneCost({ startedAt: 0, updatedAt: 90e3, assistantSeconds: 45, cellFirst: 0, cellLast: 61 }) === 2 * 8500 + 4400 + 2 * 14000);
  ok("cost: hanging up while it rings is one minute", phoneCost({ startedAt: 5, updatedAt: 5 }) === 8500);
  ok("cost: a usage report, with repeats discounted", Math.abs(reportedCost({ promptTokenCount: 1100, promptTokensDetails: [{ modality: "TEXT", tokenCount: 100 }, { modality: "AUDIO", tokenCount: 1000 }], cachedContentTokenCount: 400, cacheTokensDetails: [{ modality: "AUDIO", tokenCount: 400 }], responseTokenCount: 50, responseTokensDetails: [{ modality: "AUDIO", tokenCount: 50 }] }) - (75 + 3000 - 1140 + 600)) < 0.01);
  ok("cost: a guess grows faster than the clock, since every turn pays for the whole conversation", guessedCost(360) > 5 * guessedCost(120) / 1.5 && guessedCost(360) > 4e5 && guessedCost(360) < 1e6, guessedCost(360));

  sql("DELETE FROM sign_in_codes; DELETE FROM reminders");
  const closed = await Promise.all([go("GET", "/api/line"), set("minutes", 3), go("PUT", "/api/line/blocked", { number: "620-555-0111" }), go("GET", "/api/download/calls")]);
  ok("business line and download: closed without signing in", closed.every((r) => r.status === 401 && !r.rows && !r.settings), x(closed));
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });

  let r = await go("GET", "/api/line");
  ok("starts from the uploaded settings, with today's calls counted", r.settings.callsPerDay === 19 && r.settings.minutes === 6 && r.settings.monthlyLimit === 20 && r.settings.transcriptDays === 365 && r.costs.today === 19 && r.costs.paused === "day", x(r));
  ok("the total is its parts", r.costs.total === r.costs.assistant + r.costs.calls + r.costs.number && r.costs.assistant > 0 && r.costs.calls > 0, x(r.costs));
  ok("another website can't change settings", (await go("PUT", "/api/line", { name: "minutes", value: 3 }, "https://evil.example")).status === 403);
  ok("only the listed choices are taken", (await set("minutes", 600)).status === 400 && (await set("told day", 1)).status === 400 && (await set("__proto__", 1)).status === 400);

  // At the daily limit: ring Matthew once, then voicemail.
  let before = emails.length, q = mk(), v = await post("/voice", q);
  ok("at the limit: rings your cell, never the assistant, and voicemail is next", /One moment.*<Dial[^>]*action="\/dialed"/.test(v.text) && !/Stream/.test(v.text), v.text);
  ok("at the limit: your cell is told 2 means voicemail", /2 to send it to voicemail/.test((await post(v.text.match(/url="([^"]+)"/)[1].replace(/&#38;/g, "&"), mk())).text), v.text);
  ok("at the limit: nobody picks up, so voicemail", /<Record/.test((await post("/dialed", { ...q, DialCallStatus: "no-answer" })).text));
  await post("/voice", mk()); await wait(300);
  ok("at the limit: one email a day says so, however many calls", emails.filter((e) => e.subject === "The assistant is paused").length === 1, emails.length - before);
  r = await set("callsPerDay", 100);
  ok("a higher limit works on the next call", r.costs.paused === null && /<Stream/.test((await post("/ai", mk())).text), x(r.costs));

  // What the voice reports replaces what was set aside.
  await until(async () => (await go("GET", "/api/line")).costs.assistant < 1e6); // the last call's audio never opens, so it's let go after 20 seconds
  const was = (await go("GET", "/api/line")).costs;
  usage({ promptTokenCount: 100_000, promptTokensDetails: [{ modality: "AUDIO", tokenCount: 100_000 }], responseTokenCount: 0 });
  const c = await call("ok"); usage(null);
  ok("cost: what the voice reports is what's counted", await until(async () => { const n = (await go("GET", "/api/line")).costs; r = n; return Math.abs((n.assistant - was.assistant) / 3e5 - 1) < 0.01 || Math.abs((n.assistant - was.assistant) / 3e5 - 2) < 0.01; }), x([was, r]));
  q = mk(); await post("/ai", q); const once = (await go("GET", "/api/line")).costs; await post("/ai", q);
  ok("Twilio asking twice counts once", (await go("GET", "/api/line")).costs.today === once.today);

  // The money limit, with calls arriving together.
  await set("minutes", 10); await set("monthlyLimit", 10);
  const now = (await go("GET", "/api/line")).costs, room = Math.floor((10e6 - now.total) / longestCall(10));
  const together = await Promise.all(Array.from({ length: room + 3 }, () => post("/ai", mk()))), started = together.filter((t) => /<Stream/.test(t.text)).length;
  // Each new call also adds a minute of phone time, so the last one may no longer fit.
  ok("money limit: calls arriving together can't pass it", room > 1 && started <= room && started >= room - 1 && together.every((t) => /<Stream|<Record/.test(t.text)), `${started} of room for ${room}`);
  r = await go("GET", "/api/line");
  ok("money limit: the estimate stays under it, and says why it's paused", r.costs.total <= 10e6 && r.costs.paused === "month", x(r.costs));
  await wait(300); ok("money limit: gets its own email", /This month's estimate/.test(emails.at(-1).text) && emails.at(-1).subject === "The assistant is paused", x(emails.at(-1)));
  await set("monthlyLimit", 100); await set("minutes", 6);

  // Blocked and hidden callers.
  ok("block: half a number is refused", (await go("PUT", "/api/line/blocked", { number: "555-0111" })).status === 400);
  r = await go("PUT", "/api/line/blocked", { number: "(620) 555-0111" });
  ok("block: saved the way Twilio sends it", r.blocked.length === 1 && r.blocked[0].number === "+16205550111", x(r.blocked));
  before = emails.length; q = mk(); v = await post("/voice", q);
  ok("blocked: straight to voicemail, no ringing, no assistant", /<Record/.test(v.text) && !/<Dial|<Stream/.test(v.text), v.text);
  await post(v.text.match(/action="([^"]+)"/)[1], { ...q, RecordingUrl: "https://api.twilio.com/y", RecordingDuration: "4" }); await wait(500);
  const saved = sql(`SELECT blocked, outcome, done_at FROM calls JOIN messages ON call_id = calls.id WHERE calls.id = '${q.CallSid}'`)[0];
  ok("blocked: the voicemail is kept, with no email and nothing to do", emails.length === before && saved?.blocked === 1 && saved.done_at, x([emails.length - before, saved]));
  const seen = await go("GET", "/api/inbox"), missed = await go("GET", "/api/inbox?filter=missed");
  ok("blocked: marked in the inbox, and not a missed call", seen.conversations.some((t) => t.number === "+16205550111" && t.blocked) && !missed.conversations.some((t) => t.number === "+16205550111"), x(seen.conversations));
  ok("other callers still ring you", /<Dial/.test((await post("/voice", { ...mk(), From: "+16205550112" })).text));
  const hidden = { From: "+266696687" };
  ok("hidden numbers ring you like anyone else", /<Dial/.test((await post("/voice", { ...mk(), ...hidden })).text));
  await set("hidden", "voicemail");
  ok("unless you send them to voicemail", /<Record/.test((await post("/voice", { ...mk(), ...hidden })).text) && /<Dial/.test((await post("/voice", { ...mk(), From: "+16205550112" })).text));
  await go("DELETE", "/api/line/blocked", { number: "+16205550111" });
  ok("unblocked: rings you again", /<Dial/.test((await post("/voice", mk())).text));

  // The off switch.
  ok("off switch: only yes or no, and only from this site", (await set("off", "true")).status === 400 && (await go("PUT", "/api/line", { name: "off", value: true }, "https://evil.example")).status === 403);
  r = await set("off", true);
  ok("off: saved, and the inbox says so", r.settings?.off === true && (await go("GET", "/api/inbox")).lineOff === true, x(r.settings));
  before = emails.length; q = mk(); v = await post("/voice", q);
  ok("off: a message and voicemail, no ringing, no assistant", /<Say>.*<Record/.test(v.text) && !/<Dial|<Stream/.test(v.text), v.text);
  await post("/recorded", { ...q, RecordingUrl: "https://api.twilio.com/z", RecordingDuration: "4" }); await wait(300);
  ok("off: you still hear about a voicemail, and no limit notice", emails.length === before + 1 && /^Voicemail/.test(emails.at(-1).subject), x(emails.slice(before)));
  v = await post("/ai", mk());
  ok("off: a call that was still ringing your cell gets voicemail, not the assistant", /<Record/.test(v.text) && !/<Dial|<Stream/.test(v.text), v.text);
  ok("off: a call already with the assistant can still reach you", /<Dial/.test((await post("/after", mk())).text));
  ok("on again: rings you as before", (await set("off", false)).settings?.off === false && /<Dial/.test((await post("/voice", { ...mk(), From: "+16205550112" })).text) && (await go("GET", "/api/inbox")).lineOff === false);

  // Who answers. 2026-12-22 16:00 UTC is a Tuesday, 10 AM Central.
  const tue = Date.UTC(2026, 11, 22, 16), pick = { answer: "only", work: { ...HOURS, on: true }, favoritesRing: true, favorites: ["+16205550114"] };
  ok("who answers: the assistant during work hours, the usual choice outside them", route(pick, "+16205550112", tue) === "assistant" && route(pick, "+16205550112", tue + 12 * 3600e3) === "only" && route(pick, null, tue) === "assistant");
  ok("who answers: a favorite always rings you, unless that's switched off", route(pick, "+16205550114", tue) === "only" && route({ ...pick, answer: "assistant" }, "+16205550114", tue) === "ring" && route({ ...pick, favoritesRing: false }, "+16205550114", tue) === "assistant");
  const from = (n) => post("/voice", { ...mk(), From: n }), other = "+16205550112", fav = "+16205550114";
  r = await go("GET", "/api/line");
  ok("who answers: starts as before, you first for 18 seconds", r.settings.answer === "ring" && r.settings.ringSeconds === 18 && r.settings.work.on === false && r.settings.favorites.length === 0, x(r.settings));
  await set("answer", "assistant");
  ok("assistant answers: your cell stays quiet", /<Stream/.test((v = await from(other)).text) && !/<Dial/.test(v.text), v.text);
  r = await go("PUT", "/api/line/favorites", { number: "(620) 555-0114" });
  ok("a favorite rings you first anyway", r.settings?.favorites[0] === fav && /<Dial[^>]*action="\/ai"/.test((await from(fav)).text), x(r));
  await set("answer", "only"); await set("ringSeconds", 24);
  v = await from(other);
  ok("only ring me: your cell for the time set, never the assistant", /<Dial timeout="19"[^>]*action="\/dialed"/.test(v.text) && !/<Stream/.test(v.text), v.text);
  q = { ...mk(), From: other }; await post("/voice", q);
  ok("only ring me: not picked up, so voicemail", /<Record/.test((await post("/dialed", { ...q, DialCallStatus: "no-answer" })).text));
  const all = { on: true, days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "23:59" };
  await set("answer", "ring"); r = await set("work", all);
  // (The one minute a day outside those hours would ring instead.)
  ok("at work: the assistant answers right away", r.settings?.work.on === true && /<Stream/.test((v = await from(other)).text) && !/<Dial/.test(v.text), v.text);
  ok("at work: favorites still ring you", /<Dial/.test((await from(fav)).text));
  ok("hours need a day and two different times", (await set("work", { ...all, days: [] })).status === 400 && (await set("work", { ...all, to: "00:00" })).status === 400 && (await set("answer", "nobody")).status === 400 && (await set("ringSeconds", 600)).status === 400);
  ok("another website can't add a favorite", (await go("PUT", "/api/line/favorites", { number: other }, "https://evil.example")).status === 403);
  r = await go("DELETE", "/api/line/favorites", { number: fav });
  await set("work", { ...all, on: false }); await set("ringSeconds", 18);
  ok("put back: rings you first, then the assistant", r.settings?.favorites.length === 0 && /<Dial[^>]*action="\/ai"/.test((await from(fav)).text));

  // Transcripts and the download.
  const old = Date.now() - 100 * 86400e3, id = "CA" + "9".repeat(32), theirs = "CA" + "8".repeat(32);
  sql(`INSERT INTO calls (id, business_id, from_number, to_number, started_at, outcome, updated_at) VALUES ('${id}', 'consult-matt', '+16205550163', '+16205550999', ${old}, 'assistant', 1), ('${theirs}', 'other', '+16205550177', '+16205550999', ${old}, 'assistant', 1);
    WITH RECURSIVE n (n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM n WHERE n < 1100) INSERT INTO transcript_lines (business_id, call_id, n, who, text, at) SELECT 'consult-matt', '${id}', n, 'Caller', 'zeppelin ' || n, ${old} FROM n;
    INSERT INTO transcript_lines (business_id, call_id, n, who, text, at) VALUES ('other', '${theirs}', 0, 'Caller', 'Private', ${old})`);
  const p1 = await go("GET", "/api/download/transcript_lines"), p2 = await go("GET", `/api/download/transcript_lines?after=${p1.next}`);
  const lines = [...p1.rows, ...p2.rows], mine = sql("SELECT count(*) AS n FROM transcript_lines WHERE business_id = 'consult-matt'")[0].n;
  ok("download: every line once, in pieces, and nobody else's", p1.rows.length === 1000 && p2.next === null && lines.length === mine && new Set(lines.map((l) => l.call_id + l.n)).size === mine && !lines.some((l) => l.text === "Private"), `${lines.length} of ${mine}`);
  ok("download: sign-in secrets can't be asked for", (await go("GET", "/api/download/sessions")).status === 404 && (await go("GET", "/api/download/sign_in_codes")).status === 404);
  const left = () => sql("SELECT (SELECT count(*) FROM transcript_lines WHERE text LIKE 'zeppelin%') AS lines, (SELECT count(*) FROM search_docs WHERE body LIKE 'zeppelin%') AS found")[0];
  r = await set("transcriptDays", 90);
  ok("keeping transcripts for less time asks first, with how many calls", r.status === 409 && r.deletes === 1 && left().lines === 1101, x(r));
  ok("a wrong count deletes nothing", (await set("transcriptDays", 90, 0)).status === 409 && left().lines === 1101 && (await go("GET", "/api/line")).settings.transcriptDays === 365);
  r = await set("transcriptDays", 90, 1);
  const gone = left();
  ok("confirmed: old transcripts go at once, from search too", r.settings?.transcriptDays === 90 && !gone.lines && !gone.found && !(await go("POST", "/api/search", { q: "zeppelin" })).results.length, x([r, gone]));
  ok("the call itself stays, and so does another business's transcript", sql(`SELECT count(*) AS n FROM calls WHERE id = '${id}'`)[0].n === 1 && sql(`SELECT count(*) AS n FROM transcript_lines WHERE call_id = '${theirs}'`)[0].n === 1);
  ok("keeping them longer needs no question", (await set("transcriptDays", 730)).settings?.transcriptDays === 730);
  sql(`INSERT INTO transcript_lines (business_id, call_id, n, who, text, at) VALUES ('consult-matt', '${id}', 0, 'Caller', 'zeppelin', ${Date.now() - 500 * 86400e3})`);
  await fetch(BASE + "/cdn-cgi/handler/scheduled"); await wait(700);
  ok("the every-minute tidy-up follows the setting, not the uploaded one", left().lines === 1, x(left()));
  return { jar, c };
}
