// The web page on a poor connection: its own functions, with a pretend screen.
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { TABLES } from "../src/line.js";

const page = readFileSync(new URL("../src/page.html", import.meta.url), "utf8");
const code = page.slice(page.indexOf("async function ask("), page.indexOf("// One tap, one request"));
let fails = 0, shown = "", sent;
const ok = (n, c) => { console.log(c ? "PASS" : "FAIL", n, c ? "" : shown); if (!c) fails++; };
const screen = { inbox: { hidden: false }, line: { hidden: true } };
const { ask, lost, heard } = new Function("$", "error", "day", "clock", "fetch", `${code}; return { ask, lost, heard };`)(
  (id) => screen[id], (text) => (shown = text), (t) => (t < 100 ? "Yesterday" : "Today"), () => "2:14 PM",
  async (path, options) => { sent = options; throw new TypeError("offline"); });

const r = await ask("GET", "/api/inbox");
ok("page: a read gives up after a while and says why", sent.signal instanceof AbortSignal && r.status === 0 && /Can't reach/.test(r.error));
await ask("PUT", "/api/line", {});
ok("page: a change is never cut off", !sent.signal);
lost(r);
ok("page: nothing loaded yet, no time", shown === r.error);
heard.inbox = 200; lost(r);
ok("page: old information says when it's from", shown === `${r.error} Last updated 2:14 PM.`);
heard.inbox = 1; lost(r);
ok("page: and which day", shown === `${r.error} Last updated Yesterday, 2:14 PM.`);
screen.inbox.hidden = true; screen.line.hidden = false; lost(r);
ok("page: another screen's time isn't borrowed", shown === r.error);
// Sending a text on a connection that drops: the same words must keep the same id.
const texting = page.slice(page.indexOf("async function sendText("), page.indexOf("\n}\n", page.indexOf("async function sendText(")) + 2);
const box = { value: "See you at 2", dataset: { for: "p1" } }, posted = [], drafts = {}, typed = page.match(/\$\("say"\)\.oninput = (.*);\n/)[1];
let n = 0, answer = { status: 0, ok: false, error: "offline" };
const { sendText, oninput } = new Function("$", "drafts", "keepDrafts", "ask", "load", "error", "crypto", `${texting}; return { sendText, oninput: ${typed} };`)(
  () => box, drafts, () => {}, async (m, p, body) => (posted.push(body), answer), async () => {}, () => {}, { randomUUID: () => `id${++n}` });
await sendText();
box.value += " "; oninput();
await sendText();
ok("page: a space added after a dropped send doesn't text twice", posted.length === 2 && posted[0].id === posted[1].id);
box.value = "See you at 3"; oninput();
await sendText();
ok("page: different words are a new text", posted[2].id !== posted[0].id);
answer = { status: 200, ok: true, state: "failed" };
await sendText(); await sendText();
ok("page: after one that didn't go, the next press is a new try", posted[4].id !== posted[3].id);
answer = { status: 200, ok: true, state: "sent" };
await sendText();
ok("page: sent words leave the box", box.value === "" && !drafts.p1);
// Live words: what stays on screen when a call ends, or an answer can't be trusted.
const merging = page.slice(page.indexOf("function heardLive("), page.indexOf("async function watchLive("));
const hidden = new Set();
const heardLive = new Function("hiddenCalls", `${merging}; return heardLive;`)(hidden);
let on = heardLive([], [{ id: "a", seconds: 5, lines: [1] }]);
ok("page: a live call shows", on.length === 1 && !on[0].ended);
on = heardLive(on, [{ id: "a", unsure: true }]);
ok("page: no word from the call keeps what was there", on[0].lines.length === 1 && !on[0].ended);
on = heardLive(on, []);
ok("page: a call that ended stays, marked over", on.length === 1 && on[0].ended > 0);
hidden.add("a");
ok("page: unless it was hidden", heardLive(on, []).length === 0);
// What a call back is called. Never "You talked", because their voicemail may have picked up.
const label = new Function(`${page.match(/const long = .*/)[0]}; ${page.slice(page.indexOf("function label("), page.indexOf("function row("))}; return label;`)();
const named = (c) => label({ outgoing: true, ...c }).join("|");
ok("page: a call back that was answered", named({ outcome: "owner", ownerSeconds: 240 }) === "You called, 4 min|black");
ok("page: one that wasn't, and one we can't tell", named({ outcome: "missed", ownerSeconds: 0 }) === "You called, no answer|" && named({ outcome: "missed", ownerSeconds: null }) === "You called|");
// After your call: a note he has started isn't taken off the screen.
const after = new Function(`${page.slice(page.indexOf("function heardEnded("), page.indexOf("function closeEnded("))}; return heardEnded;`)();
ok("page: a finished call goes when the server drops it", after([{ id: "a" }], [], {}).length === 0);
ok("page: unless a note on it was started", after([{ id: "a" }], [{ id: "b" }], { a: { text: "Demo" } }).map((c) => c.id).join() === "b,a");
ok("page: no answer about finished calls changes nothing", after([{ id: "a" }], undefined, {}).length === 1);
// Saving a note: nothing typed is lost to a dropped connection, another device, or words typed meanwhile.
const noting = page.slice(page.indexOf("async function saveNote("), page.indexOf("// A call's tags, each"));
const notes = {}, words = { value: "Demo" }, call = { id: "a", note: null };
let said = { status: 0, ok: false, error: "offline" }, meanwhile;
const saveNote = new Function("ask", "noteDrafts", "keepNotes", "error", "load", `${noting}; return saveNote;`)(async (m, p, body) => { posted.push(body); if (meanwhile) words.value = meanwhile; return said; }, notes, () => {}, (t) => (shown = t), () => {});
notes.a = { was: null, text: "Demo" };
ok("page: a note that didn't go stays", !(await saveNote(call, words)) && notes.a.text === "Demo");
said = { status: 409, ok: false, error: "Changed.", note: "Theirs" };
ok("page: a note changed elsewhere is shown, and mine is kept", !(await saveNote(call, words)) && /Theirs/.test(shown) && notes.a.text === "Demo" && notes.a.was === "Theirs");
said = { status: 200, ok: true, note: "Demo" }; meanwhile = "Demo at 8";
ok("page: words typed while saving are a new draft", !(await saveNote(call, words)) && posted.at(-1).was === "Theirs" && notes.a.text === "Demo at 8" && notes.a.was === "Demo");
said.note = "Demo at 8";
ok("page: then a saved note leaves no draft", (await saveNote(call, words)) && !notes.a && call.note === "Demo at 8");
// The data download: the page's own code, and the file it saves.
const kept = Object.fromEntries(TABLES.map((t) => [t, [{ from: t, n: 1 }, { from: t, n: 2 }]])), saving = page.slice(page.indexOf("const download = "), page.indexOf("function showDevices("));
let file, broken = null;
const download = new Function("$", "busy", "ask", "load", "error", "make", "URL", `${saving}; return download;`)(
  () => ({}), (job) => job(), async (m, path) => {
    if (path === "/api/line") return { ok: true, settings: { minutes: 5 }, blocked: [] };
    const [, table, from] = path.match(/^\/api\/download\/(\w+)\?after=(\d+)$/);
    return table === broken ? { ok: false, status: 500 } : { ok: true, rows: [kept[table][+from]], next: +from ? null : 1 };
  }, () => {}, (t) => (shown = t), () => ({ click() {} }), { createObjectURL: (blob) => ((file = blob), "blob:1"), revokeObjectURL() {} });
await download();
const saved = JSON.parse(await file.text());
ok("page: the downloaded file has the texts he sent", saved.sent_texts?.length === 2);
ok("page: and every row of everything else the server offers", TABLES.every((t) => JSON.stringify(saved[t]) === JSON.stringify(kept[t])) && saved.settings.minutes === 5);
file = null; broken = "sent_texts";
await download();
ok("page: a piece that fails means no file", file === null && /didn't finish/.test(shown));

// Signed out from another device while Search or the Assistant is open, which don't redraw by themselves.
let went = "", screenSocket;
class Socket { constructor() { screenSocket = this; this.readyState = 1; } close() {} send() {} }
const standBy = new Function("$", "show", "waiting", "location", "WebSocket", `let standing = null, tries = 0, rings = []; ${page.slice(page.indexOf("function standBy()"), page.indexOf("function standDown()"))}; return standBy;`)(
  () => ({ hidden: false }), (id) => (went = id), { get: () => false }, { origin: "https://desk.test" }, Socket);
standBy();
screenSocket.onmessage({ data: '{"event":"signedOut"}' });
ok("page: a device signed out from another one leaves every section", went === "start");

// The visitor's page. After the first sound, only the server's own word shows the connection is still there.
const visitor = readFileSync(new URL("../src/call.html", import.meta.url), "utf8");
const talking = async (says) => {
  let how = null, line;
  class Line { constructor() { line = this; } }
  const start = new Function("$", "window", "navigator", "location", "WebSocket", "post", "error", "listen", "show", "stop", "said", "play", "over", `let now = null, way, chat = null; const WHY = {}; ${visitor.slice(visitor.indexOf("async function call()"), visitor.indexOf("// The sound of a phone ringing"))}; return { call, heard: () => clearTimeout(now.quiet) };`)(
    () => ({ replaceChildren() {}, setAttribute() {}, focus() {} }), { AudioContext: class { resume() {} } }, { mediaDevices: { getUserMedia: async () => ({}) } }, { origin: "https://desk.test" }, Line,
    async () => ({ ok: true, id: "1", key: "k" }), () => {}, () => {}, () => {}, () => {}, () => {}, () => {}, (h) => (how ??= h));
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1e12 });
  await start.call();
  line.onmessage({ data: new ArrayBuffer(2) }); start.heard(); // the assistant speaks
  for (let s = 1; s <= 60; s++) { mock.timers.tick(1000); if (says && s % 4 === 0) line.onmessage({ data: '{"event":"here"}' }); }
  mock.timers.reset();
  return how;
};
ok("page: a visitor whose connection dies quietly gets the message form", (await talking(false)) === "failed");
ok("page: a quiet moment on a good connection doesn't end the call", (await talking(true)) === null);
process.exit(fails ? 1 : 0);
