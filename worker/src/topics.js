// Matthew's topics (docs/ASSISTANT.md): one list, shared by every version of the setup. Retiring one hides
// it from new calls and keeps the old tags. A topic's facts and questions are in the versions (setup.js).
import { BUSINESS } from "./store.js";

const MOST = 20; // in use at once, because every one goes in each call's instructions

export async function allTopics(env) {
  const { results } = await env.DB.prepare("SELECT id, name, hint, retired_at IS NOT NULL AS retired FROM topics WHERE business_id = ?1 ORDER BY retired, id").bind(BUSINESS).all();
  return results.map((t) => ({ ...t, retired: !!t.retired }));
}

async function save(env, id, body) {
  const name = String(body?.name ?? "").trim(), hint = String(body?.hint ?? "").trim(), retired = !!body?.retired;
  if (!name || name.length > 60 || hint.length > 300) return [400, { error: "A topic needs a name of up to 60 letters, and up to 300 on how to recognize it." }];
  const room = "(SELECT count(*) FROM topics WHERE business_id = ?1 AND retired_at IS NULL AND id IS NOT ?2) < ?6";
  const sql = id === null
    ? `INSERT INTO topics (id, business_id, name, hint, retired_at) SELECT ?2, ?1, ?3, ?4, ?5 WHERE ${room}`
    : `UPDATE topics SET name = ?3, hint = ?4, retired_at = ?5 WHERE business_id = ?1 AND id = ?2 AND (?5 IS NOT NULL OR ${room})`;
  try {
    const done = await env.DB.prepare(sql).bind(BUSINESS, id, name, hint, retired ? Date.now() : null, MOST).run();
    if (!done.meta.changes) return [409, { error: `That's ${MOST} topics in use. Retire one first.` }];
    const topics = await allTopics(env);
    return [200, { topics, topic: topics.find((t) => t.id === (id ?? done.meta.last_row_id)) }];
  } catch (e) {
    if (/UNIQUE/.test(e.message)) return [409, { error: "There's already a topic with that name. It may be a retired one." }];
    throw e;
  }
}

// One tag at a time, so a tap on an old page only changes the tag it shows.
async function tag(env, call, topic, on) {
  const found = await env.DB.prepare(`SELECT 1 FROM calls c JOIN topics t ON t.business_id = c.business_id
    WHERE c.business_id = ?1 AND c.id = ?2 AND t.id = ?3 AND (?4 = 0 OR t.retired_at IS NULL)`).bind(BUSINESS, call, topic, on ? 1 : 0).first();
  if (!found) return [404, { error: "That topic or call isn't there any more." }];
  await env.DB.batch([
    env.DB.prepare("UPDATE calls SET topics_fixed = 1 WHERE business_id = ?1 AND id = ?2").bind(BUSINESS, call),
    on ? env.DB.prepare("INSERT INTO call_topics (business_id, call_id, topic_id, set_by, at) VALUES (?1, ?2, ?3, 'owner', ?4) ON CONFLICT DO NOTHING").bind(BUSINESS, call, topic, Date.now())
      : env.DB.prepare("DELETE FROM call_topics WHERE business_id = ?1 AND call_id = ?2 AND topic_id = ?3").bind(BUSINESS, call, topic),
  ]);
  return [200, { tagged: on }];
}

// What the screens ask for. Only reached with a signed-in session.
export async function topicsApi(request, env, path) {
  const method = request.method, one = path.match(/^\/api\/topics(?:\/(\d{1,15}))?$/);
  if (one && method === (one[1] ? "PUT" : "POST")) {
    if (+(request.headers.get("content-length") || 0) > 3000) return [413, { error: "Too long." }];
    return save(env, one[1] ? +one[1] : null, await request.json().catch(() => null));
  }
  const on = path.match(/^\/api\/calls\/(CA[0-9a-f]{32})\/topics\/(\d{1,15})$/);
  if (on && (method === "PUT" || method === "DELETE")) return tag(env, on[1], +on[2], method === "PUT");
  return null;
}
