// The web page on a poor connection: its own functions, with a pretend screen.
import { readFileSync } from "node:fs";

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
process.exit(fails ? 1 : 0);
