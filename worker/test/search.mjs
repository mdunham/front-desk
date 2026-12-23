// Search, on made-up calls saved the way a real call is saved. Run by run.mjs.
import { digitsSaid, terms } from "../src/search.js";

export async function searchTests({ BASE, ok, emails, sql }) {
  const jar = {};
  const go = async (path, method = "GET", body, origin = BASE) => {
    const r = await fetch(BASE + path, { method, headers: { origin, "cf-connecting-ip": "203.0.113.202", cookie: Object.entries(jar).map((c) => c.join("=")).join("; ") }, body: body && JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); jar[k] = v; }
    return { status: r.status, ...(await r.json()) };
  };
  const x = JSON.stringify, now = Date.now(), id = (n) => "CA" + String(n).padStart(32, "0");
  const find = (q) => go("/api/search", "POST", { q });
  const ids = async (q) => (await find(q)).results?.map((r) => r.id);

  ok("numbers read out as words become digits", digitsSaid("It's six two oh, triple five, oh one sixty-three.") === "6205550163" && digitsSaid("call (620) 555-0100 or one of us") === "6205550100" && digitsSaid("oh, one or two of them") === null);
  ok("a typed phone number is one thing to find", terms("+1 (620) 555-0163").length === 1 && terms("+1 (620) 555-0163")[0].digits === "6205550163");

  sql("DELETE FROM sign_in_codes; DELETE FROM calls; DELETE FROM people");
  ok("search: closed without signing in", (await find("roof")).status === 401);
  await go("/api/code", "POST");
  await go("/api/session", "POST", { code: emails.at(-1).text.match(/^(\d{4} \d{4})\n/)[1] });

  const call = (n, person, from, ago, business = "consult-matt") => `('${id(n)}', '${business}', ${person}, '${from}', '+16205550999', ${now - ago}, 'assistant', 1)`;
  sql(`INSERT INTO people (id, business_id, number, created_at) VALUES (1, 'consult-matt', '+16205550163', 0), (2, 'consult-matt', '+16205550118', 0), (3, 'other', '+16205550177', 0);
    INSERT INTO calls (id, business_id, person_id, from_number, to_number, started_at, outcome, updated_at) VALUES
      ${call(1, 1, "+16205550163", 9000)}, ${call(2, 2, "+16205550118", 5000)}, ${call(3, 3, "+16205550177", 1000, "other")}, ${call(4, "NULL", "+266696687", 7000)};
    INSERT INTO messages (id, business_id, call_id, kind, name, company, reason, callback, created_at) VALUES
      ('${id(1)}:0', 'consult-matt', '${id(1)}', 'message', 'Denise Harlan', 'Harlan Roofing', 'Wants it to book estimates.', '620-555-0142', 1);
    INSERT INTO transcript_lines (business_id, call_id, n, who, text, at) VALUES
      ('consult-matt', '${id(1)}', 0, 'Caller', 'Is there a setup fee, or just the monthly prices?', ${now}),
      ('consult-matt', '${id(2)}', 0, 'Assistant', 'Setup is free.', ${now}), ('consult-matt', '${id(2)}', 1, 'Caller', 'My furnace quit at the café.', ${now}),
      ('other', '${id(3)}', 0, 'Caller', 'My furnace quit too.', ${now})`);

  let r = await find("furnace");
  ok("search: finds a call by a word the caller said, with the words around it", r.results.length === 1 && r.results[0].id === id(2) && r.results[0].conversation === "p2" && r.results[0].who === "Caller" && r.results[0].text.slice(...r.results[0].marks[0]) === "furnace", x(r));
  ok("search: part of a word, any case, without accents", x(await ids("FURN cafe")) === x([id(2)]) && x(await ids("price")) === x([id(1)]) && x(await ids("monthlys")) === x([id(1)]));
  ok("search: newest first", x(await ids("setup")) === x([id(2), id(1)]));
  ok("search: every word must be in the same call, from anywhere in it", x(await ids("denise monthly")) === x([id(1)]) && (await ids("denise furnace")).length === 0);
  r = await find("harlan");
  ok("search: by name or company", r.results[0]?.id === id(1) && r.results[0].name === "Denise Harlan" && r.results[0].source === "message", x(r));
  for (const q of ["620-555-0163", "(620) 555 0163", "+16205550163", "0163", "555-0142", "denise 0163"])
    ok(`search: by number typed as ${q}`, x(await ids(q)) === x([id(1)]), x(await ids(q)));
  ok("search: a withheld caller's stand-in digits aren't a number", (await ids("266696687")).length === 0);
  ok("search: odd typing finds nothing and breaks nothing", (await Promise.all(['"', "a", "AND OR NOT", "(*) -:^", "%%%", "x".repeat(500), "9".repeat(90)].map(find))).every((r) => r.status === 200 && !r.results.length));
  ok("search: another website can't ask", (await go("/api/search", "POST", { q: "furnace" }, "https://evil.example")).status === 403);

  sql(`UPDATE calls SET note = 'Told them setup takes one visit.' WHERE id = '${id(2)}'; UPDATE people SET name = 'Ray Dobbins' WHERE id = 2`);
  ok("search: notes and a saved name", x(await ids("visit")) === x([id(2)]) && x(await ids("dobbins furnace")) === x([id(2)]));
  sql(`UPDATE transcript_lines SET text = 'My boiler quit.' WHERE call_id = '${id(2)}' AND n = 1`);
  ok("search: a corrected line replaces the old words", (await ids("furnace")).length === 0 && x(await ids("boiler")) === x([id(2)]));
  sql(`DELETE FROM transcript_lines WHERE call_id = '${id(1)}'`);
  ok("search: a deleted transcript is gone, the message isn't", (await ids("monthly")).length === 0 && x(await ids("roofing")) === x([id(1)]));
  sql(`DELETE FROM calls WHERE id IN ('${id(1)}', '${id(2)}')`);
  const left = sql(`SELECT (SELECT count(*) FROM search_docs WHERE business_id = 'consult-matt' AND source != 'person' AND call_id != '${id(4)}') AS docs, (SELECT count(*) FROM search_fts WHERE search_fts MATCH 'roofing OR boiler OR setup') AS words`)[0];
  ok("search: deleting a call deletes it from search", !left.docs && !left.words && (await ids("boiler")).length === 0, x(left));

}
