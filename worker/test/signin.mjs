// Signing in to the web app, as a browser would. Run by run.mjs, which owns the pretend Worker and email.
export async function signInTests({ BASE, ok, emails, sql, mail, logs }) {
  // A pretend browser: keeps cookies, sends the page's origin.
  let net = 0;
  const browser = (ip = `203.0.113.${++net}`, ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36") => {
    const jar = {};
    const go = async (method, path, body, more = {}) => {
      const r = await fetch(BASE + path, { method, headers: { origin: BASE, "user-agent": ua, "cf-connecting-ip": ip, cookie: Object.entries(jar).map((c) => c.join("=")).join("; "), ...more }, body: body && JSON.stringify(body) });
      const set = r.headers.getSetCookie();
      for (const c of set) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); if (v) jar[k] = v; else delete jar[k]; }
      return { status: r.status, set, ...(await r.json()) };
    };
    return { jar, go, ask: () => go("POST", "/api/code"), enter: (code) => go("POST", "/api/session", { code }), devices: () => go("GET", "/api/devices") };
  };
  const newest = () => emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1];
  const wrong = (code) => (code.startsWith("0000") ? "1111" : "0000") + code.slice(4);
  const signIn = async (b) => { await b.ask(); return b.enter(newest()); };
  const x = JSON.stringify;

  const page = await fetch(BASE), html = await page.text();
  ok("sign-in page: loads, and other sites can't frame it", /Email me a code/.test(html) && !html.includes("NONCE") && /frame-ancestors 'none'/.test(page.headers.get("content-security-policy")));

  const a = browser(), stranger = browser(), from = emails.length;
  ok("nothing opens without signing in", (await a.devices()).status === 401 && (await a.go("DELETE", "/api/devices")).status === 401 && (await a.go("GET", "/api/anything")).status === 401);
  let r = await a.go("POST", "/api/code", null, { origin: "https://evil.example" });
  ok("another website can't ask for a code", r.status === 403 && emails.length === from, x(r));
  r = await a.ask();
  ok("code goes to the owner's email, and nowhere else", r.status === 200 && emails.length === from + 1 && x(emails.at(-1).to) === '["me@example.com"]' && !x(r).includes(newest().slice(0, 4) + newest().slice(5)), x(r));
  ok("the code's cookie is locked down", /^__Host-code=[0-9a-f]{64}; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/.test(r.set[0]), r.set[0]);
  const code = newest();
  await stranger.ask();
  ok("the right code fails in another browser", (await stranger.enter(code)).status === 401 && (await browser().enter(code)).status === 401);
  ok("a half-typed code doesn't use up a try", (await a.enter("1234")).status === 400);
  r = await a.enter(wrong(code));
  ok("wrong code refused", r.status === 401 && !r.expired && !a.jar["__Host-session"], x(r));
  const both = { ...a.jar }, tries = await Promise.all([a.enter(code), a.enter(code), a.enter(code)]);
  ok("right code signs in once, even if sent three times together", x(tries.map((t) => t.status).sort()) === "[200,401,401]" && sql("SELECT count(*) AS n FROM sessions")[0].n === 1, x(tries));
  Object.assign(a.jar, both);
  ok("a used code is dead", (await a.enter(code)).expired === true);
  r = await a.devices();
  ok("the device is listed by name", r.status === 200 && r.devices.length === 1 && r.devices[0].name === "Chrome on Windows" && r.devices[0].thisOne, x(r));
  const raw = x([sql("SELECT * FROM sessions"), sql("SELECT * FROM sign_in_codes")]);
  ok("the database and logs hold no usable code or session", !raw.includes(a.jar["__Host-session"]) && !raw.includes(both["__Host-code"]) && !raw.includes(code.replace(" ", "")) && !logs().includes(code) && !logs().includes(a.jar["__Host-session"]));

  const g = browser(); await g.ask();
  const right = newest(), guesses = [];
  for (let i = 0; i < 5; i++) guesses.push(await g.enter(wrong(right)));
  ok("five wrong codes kill the code", guesses[3].expired === undefined && guesses[4].expired === true && (await g.enter(right)).status === 401, x(guesses));
  const late = browser(); await late.ask();
  sql("UPDATE sign_in_codes SET created_at = created_at - 601000 WHERE used_at IS NULL");
  ok("a code dies after 10 minutes", (await late.enter(newest())).expired === true);

  const b = browser(undefined, "Mozilla/5.0 (Linux; Android 16) Chrome/140.0 Mobile Safari/537.36"), c = browser();
  await signIn(b); await signIn(c);
  const app = browser(undefined, "FrontDeskApp (Android)");
  await signIn(app);
  ok("the Android app is listed as the app", (await app.devices()).devices.find((d) => d.thisOne).name === "Front Desk app on Android");
  await app.go("DELETE", `/api/devices/${(await app.devices()).devices.find((d) => d.thisOne).id}`);
  const phone = (await a.devices()).devices.find((d) => d.name === "Chrome on Android");
  ok("another website can't sign a device out", (await a.go("DELETE", `/api/devices/${phone.id}`, null, { origin: "https://evil.example" })).status === 403 && (await b.devices()).status === 200);
  await a.go("DELETE", `/api/devices/${phone.id}`);
  ok("cancelling one device leaves the others", (await b.devices()).status === 401 && (await a.devices()).status === 200 && (await c.devices()).status === 200);
  await late.ask(); const pending = newest();
  r = await c.go("DELETE", "/api/devices");
  ok("sign out everywhere: every device, and any code not yet used", r.status === 200 && (await a.devices()).status === 401 && (await c.devices()).status === 401 && (await late.enter(pending)).status === 401);

  const d = browser(); await signIn(d);
  sql("UPDATE sessions SET last_seen_at = last_seen_at - 2 * 86400000");
  r = await d.devices();
  ok("using a device keeps it signed in", r.status === 200 && /^__Host-session=[0-9a-f]{64}; .*Max-Age=7776000;/.test(r.set[0]) && r.devices[0].lastSeenAt > Date.now() - 60e3, x(r));
  sql("UPDATE sessions SET last_seen_at = last_seen_at - 91 * 86400000");
  ok("90 days unused signs it out", (await d.devices()).status === 401);

  mail(false); r = await browser().ask(); mail(true);
  ok("email down: says so", r.status === 502 && !r.set.length, x(r));

  sql("DELETE FROM sign_in_codes");
  let n = emails.length;
  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => browser(`2001:db8::${i + 1}`).ask()));
  ok("one visitor gets 8 codes a day, even all at once", many.filter((m) => m.status === 200).length === 8 && emails.length === n + 8, x(many.map((m) => m.status)));
  n = emails.length;
  for (let i = 0; i < 15; i++) r = await browser().ask();
  ok("20 codes a day in all, so call emails still get through", emails.length === n + 12 && r.status === 429, `${emails.length - n} ${r.status}`);

  sql("UPDATE sign_in_codes SET created_at = created_at - 86401000");
  const e = browser(); await signIn(e);
  ok("the next day, codes work again", (await e.devices()).status === 200);
  sql("UPDATE sign_in_codes SET created_at = created_at - 86401000"); // so the nightly tidy-up has something to delete
}
