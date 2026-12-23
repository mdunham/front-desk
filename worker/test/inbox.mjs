// The inbox routes, on made-up calls put straight into the database. Run by run.mjs.
export async function inboxTests({ BASE, ok, emails, sql }) {
  const jar = {};
  const go = async (path, method = "GET", body) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, "cf-connecting-ip": "203.0.113.200", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const x = JSON.stringify, now = Date.now(), id = (n) => "CA" + String(n).padStart(32, "0");
  sql("DELETE FROM sign_in_codes; DELETE FROM calls; DELETE FROM people");

  ok("inbox: closed without signing in", (await go("/api/inbox")).status === 401 && (await go(`/api/conversations/p1`)).status === 401);
  await go("/api/code", "POST");
  await go("/api/session", "POST", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });

  const call = (n, person, from, ago, outcome, ended = true, business = "consult-matt") =>
    `('${id(n)}', '${business}', ${person}, '${from}', '+16205550999', ${now - ago}, ${ended ? now - ago + 5000 : "NULL"}, '${outcome}', 120, 700, ${now})`;
  sql(`INSERT INTO people (id, business_id, number, created_at) VALUES (1, 'consult-matt', '+16205550163', 0), (2, 'consult-matt', '+16205550118', 0),
      (3, 'consult-matt', '+16205550142', 0), (4, 'other', '+16205550177', 0);
    INSERT INTO calls (id, business_id, person_id, from_number, to_number, started_at, ended_at, outcome, assistant_seconds, owner_seconds, updated_at) VALUES
      ${call(1, 1, "+16205550163", 90e6, "assistant")}, ${call(2, 1, "+16205550163", 80e6, "owner")},
      ${call(3, 2, "+16205550118", 70e6, "missed")}, ${call(4, 2, "+16205550118", 3e6, "voicemail")},
      ${call(5, 3, "+16205550142", 5000, "missed", false)},
      ${call(6, "NULL", "anonymous", 6e6, "missed")}, ${call(7, "NULL", "anonymous", 7e6, "missed", false)},
      ${call(8, 4, "+16205550177", 1000, "missed", true, "other")};
    INSERT INTO messages (id, business_id, call_id, kind, name, company, reason, urgent, created_at, done_at, seconds) VALUES
      ('m1', 'consult-matt', '${id(1)}', 'message', 'Denise Harlan', 'Harlan Roofing', 'Call after 3.', 1, 1, NULL, NULL),
      ('v4', 'consult-matt', '${id(4)}', 'voicemail', NULL, NULL, NULL, 0, 2, NULL, 32),
      ('m8', 'other', '${id(8)}', 'message', 'Somebody Else', NULL, 'Private to them', 0, 3, NULL, NULL)`);

  let r = await go("/api/inbox");
  const by = (k) => r.conversations.find((c) => c.id === k);
  ok("inbox: one conversation per number, newest first, withheld callers apart", x(r.conversations.map((c) => c.id)) === x(["p3", "p2", id(6), id(7), "p1"]), x(r));
  ok("inbox: an older open request stays on the conversation", by("p1").open === 1 && by("p1").urgent && by("p1").reason === "Call after 3." && by("p1").name === "Denise Harlan" && by("p1").outcome === "owner", x(by("p1")));
  ok("inbox: a call still ringing isn't called missed", by("p3").fresh && !by(id(7)).fresh && by("p2").voicemailSeconds === 32, x(r));
  ok("inbox: counts", x(r.counts) === x({ needs: 2, missed: 3 }), x(r.counts));
  r = await go("/api/inbox?filter=needs");
  ok("inbox: Needs you", x(r.conversations.map((c) => c.id)) === x(["p2", "p1"]), x(r));
  r = await go("/api/inbox?filter=missed");
  ok("inbox: Missed", x(r.conversations.map((c) => c.id)) === x(["p2", id(6), id(7)]), x(r));

  r = await go("/api/conversations/p1");
  ok("conversation: a message with no answers has an empty list", x(r.calls[0].messages[0].answers) === "[]", x(r));
  ok("conversation: its calls oldest first, with their messages", r.name === "Denise Harlan" && r.company === "Harlan Roofing" && x(r.calls.map((c) => [c.outcome, c.messages.length])) === x([["assistant", 1], ["owner", 0]]), x(r));
  r = await go(`/api/conversations/${id(6)}`);
  ok("conversation: a withheld caller sees only that call", r.calls?.length === 1 && r.number === "anonymous", x(r));
  const hidden = await Promise.all(["p4", id(8), id(1), "p99", "p1%20OR%201"].map((k) => go(`/api/conversations/${k}`)));
  ok("conversation: nothing from another business, or by the call of a known number", hidden.every((h) => h.status === 404), x(hidden));
  sql(`INSERT INTO calls (id, business_id, person_id, from_number, to_number, started_at, outcome, updated_at)
    WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 160)
    SELECT 'CA' || printf('%032d', i), 'consult-matt', 1, '+16205550163', '+16205550999', ${now} - 1000000 + i, 'owner', 0 FROM n`);
  r = await go("/api/conversations/p1");
  ok("conversation: an old open request is never cut off", r.calls.length === 51 && r.calls[0].messages[0]?.reason === "Call after 3.", x([r.calls.length, r.calls[0]]));
}
