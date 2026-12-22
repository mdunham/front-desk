// Notes on calls, and what "After your call" shows, on made-up calls put straight into the database.
import { createHash, randomBytes } from "node:crypto";

export async function noteTests({ BASE, ok, sql }) {
  const token = randomBytes(32).toString("hex"), hashed = createHash("sha256").update(token).digest("hex");
  const now = Date.now(), x = JSON.stringify, id = (n) => "CA" + String(n).padStart(32, "7"), text = "SM" + "7".repeat(32);
  const go = async (path, method = "GET", body, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { origin: BASE, cookie: `__Host-session=${token}`, ...headers }, body: body && x(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const call = (n, person, from, ended, outcome = "owner", business = "consult-matt") =>
    `('${id(n)}', '${business}', ${person}, '${from}', '+16205550999', ${now - (ended ?? 0) - 240e3}, ${ended === null ? "NULL" : now - ended}, '${outcome}', 240, ${now})`;
  sql(`INSERT INTO sessions (business_id, token_hash, device, created_at, last_seen_at) VALUES ('consult-matt', '${hashed}', 'notes', ${now}, ${now});
    INSERT INTO people (id, business_id, number, created_at) VALUES (7001, 'consult-matt', '+16205550171', 0), (7002, 'other', '+16205550172', 0);
    INSERT INTO calls (id, business_id, person_id, from_number, to_number, started_at, ended_at, outcome, owner_seconds, updated_at) VALUES
      ${call(1, 7001, "+16205550171", 86400e3, "assistant")}, ${call(2, 7001, "+16205550171", 60e3)}, ${call(3, "NULL", "anonymous", 120e3)},
      ${call(4, "NULL", "anonymous", 40 * 60e3)}, ${call(5, "NULL", "anonymous", null)}, ${call(6, "NULL", "anonymous", 60e3, "assistant")}, ${call(7, 7002, "+16205550172", 60e3, "owner", "other")};
    INSERT INTO messages (id, business_id, call_id, kind, name, reason, created_at, done_at) VALUES
      ('${id(1)}:0', 'consult-matt', '${id(1)}', 'message', 'Denise Harlan', 'Call after 3.', 1, NULL), ('${id(1)}:1', 'consult-matt', '${id(1)}', 'message', NULL, 'Finished', 2, 3),
      ('${id(6)}:0', 'consult-matt', '${id(6)}', 'message', NULL, 'Somebody else''s', 4, NULL);
    INSERT INTO texts (id, business_id, person_id, from_number, to_number, body, at) VALUES ('${text}', 'consult-matt', 7001, '+16205550171', '+16205550999', 'Running late', 5)`);
  const note = (n, note, was = null, headers) => go(`/api/calls/${id(n)}/note`, "PUT", { note, was }, headers);
  const ended = async () => (await go("/api/live")).ended.filter((c) => c.id.includes("7777"));

  let r = await ended();
  ok("after your call: only calls you took that just ended, newest first", x(r.map((c) => c.id)) === x([id(2), id(3)]), x(r));
  ok("after your call: with what that caller still has open", r[0].name === "Denise Harlan" && r[0].conversation === "p7001" && r[0].seconds === 240 && x(r[0].requests.map((m) => m.reason)) === x(["Running late", "Call after 3."]), x(r[0]));
  ok("after your call: a withheld caller sees nobody else's requests", r[1].requests.length === 0 && r[1].name === null && r[1].conversation === id(3), x(r[1]));
  await go(`/api/messages/${id(1)}:0/done`, "PUT");
  await go(`/api/messages/${text}/done`, "PUT");
  ok("after your call: Done takes a request off", (await ended())[0].requests.length === 0);

  ok("note: needs a sign-in, and this website", (await note(2, "x", null, { cookie: "" })).status === 401 && (await note(2, "x", null, { origin: "https://evil.example" })).status === 403);
  r = await note(2, "  Demo Thursday at 8. Her cell is 620-555-0188.\n");
  ok("note: saved, without the spaces around it", r.status === 200 && r.note === "Demo Thursday at 8. Her cell is 620-555-0188.", x(r));
  const saved = r.note;
  ok("after your call: a noted call isn't asked about again", x((await ended()).map((c) => c.id)) === x([id(3)]));
  const shown = (await go("/api/conversations/p7001")).calls.find((c) => c.id === id(2)), one = await go(`/api/calls/${id(2)}`);
  ok("note: shown on the call", shown.note === saved && one.call.note === saved, x(shown));
  const find = async (q) => (await go("/api/search", "POST", { q })).results.filter((h) => h.id === id(2));
  ok("note: search finds its words, and its phone number however it's typed", (await find("demo thursday"))[0]?.source === "note" && (await find("6205550188")).length === 1);
  ok("note: sent twice after a dropped answer is fine", (await note(2, saved)).status === 200);
  r = await note(2, "From an old screen");
  ok("note: an old screen can't replace a newer note, and is told what it says", r.status === 409 && r.note === saved, x(r));
  ok("note: changed from what it was", (await note(2, "Demo Friday.", saved)).note === "Demo Friday." && (await find("thursday")).length === 0 && (await find("6205550188")).length === 0);
  ok("note: emptied", (await note(2, " ", "Demo Friday.")).note === null && (await find("friday")).length === 0);
  ok("note: too long, or not words", (await note(2, "x".repeat(2001))).status === 400 && (await note(2, 5)).status === 400 && (await go(`/api/calls/${id(2)}/note`, "PUT", { note: "x" })).status === 400);
  ok("note: up to 2,000 letters, accents included", (await note(2, "é".repeat(2000))).status === 200 && (await note(2, "ü".repeat(2000), "é".repeat(2000))).status === 200);
  ok("note: not on another business's call", (await note(7, "x")).status === 404 && sql(`SELECT note FROM calls WHERE id = '${id(7)}'`)[0].note === null);
}
