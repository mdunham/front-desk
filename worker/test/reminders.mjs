// The transcript, done and "Remind me at 3", on made-up calls. Run by run.mjs.
import { nextThree } from "../src/reminders.js";

export async function reminderTests({ BASE, ok, emails, sql, mail }) {
  const jar = {};
  const go = async (method, path, body, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, "cf-connecting-ip": "203.0.113.201", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const x = JSON.stringify, now = Date.now(), id = (n) => "CA" + String(n).padStart(32, "0"), one = id(901), other = id(902);
  const at = (s) => Date.parse(s), three = (s) => new Date(nextThree(at(s))).toISOString();
  ok("3 PM Central: today before 3, tomorrow from 3 on", three("2026-12-22T20:59:00Z") === "2026-12-22T21:00:00.000Z" && three("2026-12-22T21:00:00Z") === "2026-12-23T21:00:00.000Z");
  ok("3 PM Central: across daylight saving, both ways", three("2027-03-13T22:00:00Z") === "2027-03-14T20:00:00.000Z" && three("2027-11-06T22:00:00Z") === "2027-11-07T21:00:00.000Z" && three("2026-12-31T23:00:00Z") === "2027-01-01T21:00:00.000Z");

  sql("DELETE FROM sign_in_codes; DELETE FROM calls; DELETE FROM people");
  sql(`INSERT INTO calls (id, business_id, from_number, to_number, started_at, ended_at, outcome, updated_at) VALUES
      ('${one}', 'consult-matt', '+16205550163', '+16205550999', ${now - 9000}, ${now}, 'assistant', 1), ('${other}', 'other', '+16205550177', '+16205550999', ${now}, ${now}, 'assistant', 1);
    INSERT INTO messages (id, business_id, call_id, kind, name, callback, reason, created_at) VALUES
      ('${one}:0', 'consult-matt', '${one}', 'message', 'Denise Harlan', '620-555-0163', 'Wants to see it work.', 1),
      ('${one}:1', 'consult-matt', '${one}', 'message', NULL, NULL, 'Also asked the price.', 2), ('${other}:0', 'other', '${other}', 'message', 'Somebody', NULL, 'Private', 3);
    INSERT INTO transcript_lines (business_id, call_id, n, who, text, at) VALUES ('consult-matt', '${one}', 1, 'Caller', 'Is there a setup fee?', ${now}),
      ('consult-matt', '${one}', 0, 'Assistant', 'Hi.', ${now}), ('other', '${other}', 0, 'Caller', 'Private', ${now})`);
  const call = `/api/calls/${one}`, remind = `${call}/reminder`, done = (n) => `/api/messages/${one}:${n}/done`;
  const waiting = () => sql("SELECT call_id, due_at, done_at FROM reminders WHERE done_at IS NULL");

  const closed = await Promise.all([go("GET", call), go("PUT", done(0)), go("PUT", remind, { at: nextThree() }), go("DELETE", remind)]);
  ok("transcript, done and reminders: closed without signing in", closed.every((r) => r.status === 401) && !waiting().length, x(closed));
  await go("POST", "/api/code");
  await go("POST", "/api/session", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });

  let r = await go("GET", call);
  ok("transcript: the message, then the lines in order", r.name === "Denise Harlan" && r.call.messages.length === 2 && x(r.lines.map((l) => l.text)) === x(["Hi.", "Is there a setup fee?"]) && r.conversation === one, x(r));
  const hidden = await Promise.all([go("GET", `/api/calls/${other}`), go("PUT", `/api/messages/${other}:0/done`), go("PUT", `/api/calls/${other}/reminder`, { at: nextThree() })]);
  ok("transcript: nothing of another business can be read or changed", x(hidden.map((h) => h.status)) === "[404,404,409]" && !waiting().length, x(hidden));
  ok("another website can't press these buttons", (await go("PUT", done(0), undefined, "https://evil.example")).status === 403 && (await go("PUT", remind, { at: nextThree() }, "https://evil.example")).status === 403);

  ok("reminder: a button showing an old time is refused", (await go("PUT", remind, { at: nextThree() - 86400e3 })).status === 409 && !waiting().length);
  const twice = await Promise.all([go("PUT", remind, { at: nextThree() }), go("PUT", remind, { at: nextThree() })]);
  ok("reminder: two taps make one", twice.every((t) => t.remindAt === nextThree()) && waiting().length === 1 && (await go("GET", call)).call.remindAt === nextThree(), x(twice));
  await go("DELETE", remind);
  ok("reminder: can be cancelled", !waiting().length);

  await go("PUT", remind, { at: nextThree() });
  const run = async () => { await fetch(BASE + "/cdn-cgi/handler/scheduled"); await new Promise((s) => setTimeout(s, 700)); };
  let before = emails.length;
  await run();
  ok("reminder: nothing is sent early", emails.length === before);
  sql(`UPDATE reminders SET due_at = ${Date.now() - 1000}`);
  mail(false); await run(); mail(true);
  ok("reminder: a failed email is tried again", emails.length === before && waiting().length === 1);
  await Promise.all([run(), run()]);
  const sent = emails.at(-1);
  ok("reminder: emailed once, to the owner", emails.length === before + 1 && x(sent.to) === '["me@example.com"]' && sent.subject === "Reminder: call Denise Harlan" && /620-555-0163/.test(sent.text) && /Wants to see it work/.test(sent.text) && !waiting().length, x([emails.length - before, sent]));

  await go("PUT", remind, { at: nextThree() });
  await go("PUT", done(0));
  ok("done: one request at a time, and the reminder stays for the other", x((await go("GET", call)).call.messages.map((m) => m.done)) === "[true,false]" && waiting().length === 1);
  await go("PUT", done(1));
  ok("done: the last one drops the reminder", !waiting().length && (await go("GET", "/api/inbox")).counts.needs === 0);
  ok("done: no reminder for a finished request", (await go("PUT", remind, { at: nextThree() })).status === 409);
  await go("DELETE", done(1));
  ok("done: can be reopened", (await go("GET", "/api/inbox")).counts.needs === 1);

  await go("PUT", remind, { at: nextThree() });
  sql(`UPDATE reminders SET due_at = ${Date.now() - 2 * 86400e3} WHERE done_at IS NULL`);
  before = emails.length; mail(false); await run(); mail(true);
  ok("reminder: given up after a day of failures", !waiting().length && emails.length === before);
}
