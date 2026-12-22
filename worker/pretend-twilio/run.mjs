// npm run call: call the assistant from this laptop, with no Twilio account. See README.md in this folder.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { Call } from "./call.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const PORT = +process.env.PRETEND_PORT || 8020, WORKER = PORT + 1, HOME = `http://127.0.0.1:${PORT}`;
const KEYS = here("../.env.pretend"); // git ignores .env*
const live = process.argv[2] && new URL(process.argv[2]).origin;
let page, call, token;

function askHidden(question) {
  if (!process.stdin.isTTY) { console.error("Run this in a normal terminal window, so it can ask for a key."); process.exit(1); }
  return new Promise((done) => {
    let typed = "";
    process.stdout.write(question);
    process.stdin.setRawMode(true).setEncoding("utf8").resume();
    process.stdin.on("data", function on(s) {
      for (const c of s) {
        if (c === "\u0003") process.exit(1);
        if (c === "\r" || c === "\n") { process.stdin.off("data", on).setRawMode(false).pause(); console.log(); return done(typed.trim()); }
        typed = c === "\b" || c === "\u007f" ? typed.slice(0, -1) : typed + c;
      }
    });
  });
}

const box = `/emails/${randomBytes(12).toString("hex")}`; // only our own Worker knows this address
if (live) token = await askHidden(`Your Twilio auth token, to call ${live} (hidden, never saved): `);
else {
  token = randomBytes(16).toString("hex"); // made up fresh each time. The local Worker gets the same one.
  const vars = { TWILIO_AUTH_TOKEN: token, OWNER_CELL: "+16205550123", OWNER_EMAIL: "you@example.com", RESEND_API_KEY: "pretend", RESEND_URL: HOME + box };
  for (const k of ["GEMINI_API_KEY", "GEMINI_URL", "RING_ME_SECONDS"]) if (process.env[k]) vars[k] = process.env[k];
  if (!vars.GEMINI_API_KEY && !existsSync(KEYS)) {
    const key = await askHidden("Your Gemini key (hidden, saved only in worker/.env.pretend on this laptop): ");
    writeFileSync(KEYS, `GEMINI_API_KEY="${key}"\n`, { mode: 0o600 });
  }
  const wrangler = here("../node_modules/wrangler/bin/wrangler.js");
  if (existsSync(here("../migrations"))) { // the Worker's database, as a local copy just for pretend calls
    const r = spawnSync(process.execPath, [wrangler, "d1", "migrations", "apply", "DB", "--local", "--persist-to", ".wrangler/pretend"], { cwd: here(".."), encoding: "utf8", env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
    if (r.status) { console.error("Couldn't prepare the local database.\n" + r.stdout + r.stderr); process.exit(1); }
  }
  const worker = spawn(process.execPath, [wrangler, "dev", "--ip", "127.0.0.1", "--port", WORKER, "--inspector-port", PORT + 2, "--persist-to", ".wrangler/pretend", "--show-interactive-dev-session=false",
    ...(vars.GEMINI_API_KEY ? [] : ["--env-file", KEYS]), ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])],
    { cwd: here(".."), stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  worker.on("exit", () => { console.error("The Worker stopped, so this is stopping too."); process.exit(1); });
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { worker.removeAllListeners("exit"); worker.kill(); process.exit(0); });
  while (!(await fetch(`http://127.0.0.1:${WORKER}`).catch(() => 0))) await new Promise((r) => setTimeout(r, 300));
}

const tell = (m) => page?.readyState === 1 && page.send(Buffer.isBuffer(m) ? m : JSON.stringify(m));
const server = createServer((q, r) => {
  if (q.headers.host !== `127.0.0.1:${PORT}`) return r.writeHead(403).end();
  if (q.method === "POST" && q.url === box) {
    let body = "";
    q.on("data", (d) => (body += d)).on("end", () => { const { subject, text } = JSON.parse(body); tell({ do: "email", subject, text }); r.end("{}"); });
  } else if (q.method === "GET" && q.url === "/") r.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(here("page.html")));
  else r.writeHead(404).end();
});
// Any website open in the browser can try this address, so only our own page may place calls.
new WebSocketServer({ server, verifyClient: ({ origin, req }) => origin === HOME && req.headers.host === `127.0.0.1:${PORT}` }).on("connection", (ws) => {
  call?.hangUp(); // one page and one call at a time
  page?.close();
  page = ws;
  tell({ do: "hello", live: live || "" });
  ws.on("close", () => { if (page === ws) call?.hangUp(); });
  ws.on("message", (data, binary) => {
    if (ws !== page) return;
    if (binary) return call?.hear(new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + (data.length & ~1))));
    const m = JSON.parse(data);
    if (m.do === "call" && !call) {
      call = new Call({ webhook: (live || `http://127.0.0.1:${WORKER}`) + "/voice", token, from: m.from, to: "+16205550999", send: tell });
      call.start().finally(() => (call = null));
    } else if (m.do === "hangup") call?.hangUp();
    else if (m.do === "key") call?.key(m.side === "cell" ? "cell" : "caller", String(m.digit));
    else if (m.do === "cell") call?.cellDoes(m.what);
    else if (m.do === "said") call?.finishedSaying(m.n);
  });
});
server.listen(PORT, "127.0.0.1", () => console.log(`\nReady. Open ${HOME} in Chrome or Edge. Ctrl+C here stops it.\n`));
