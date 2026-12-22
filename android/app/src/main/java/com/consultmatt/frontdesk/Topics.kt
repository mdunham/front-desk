package com.consultmatt.frontdesk

import org.json.JSONArray
import org.json.JSONObject

// Topics, "Test by typing" and "Fix this". The server does all the work (worker/src).

data class Topic(val id: Int, val name: String, val hint: String, val retired: Boolean)

/** One topic's own facts and questions. They're part of a version, so they're saved with the draft. */
data class TopicNotes(val facts: List<Fact> = emptyList(), val questions: List<String> = emptyList()) {
    // Rows left completely empty are dropped.
    val typed get() = facts.map { Fact(it.title.trim(), it.text.trim()) }.filter { it.title.isNotEmpty() || it.text.isNotEmpty() }
    fun toJson(): JSONObject = JSONObject()
        .put("facts", JSONArray(typed.map { JSONObject().put("title", it.title).put("text", it.text) }))
        .put("questions", JSONArray(questions.map { it.trim() }.filter { it.isNotEmpty() }))
}

fun notesOf(all: JSONObject?): Map<Int, TopicNotes> = all?.keys()?.asSequence()?.associate { id ->
    val n = all.getJSONObject(id)
    val facts = n.optJSONArray("facts")
    val questions = n.optJSONArray("questions")
    id.toInt() to TopicNotes(
        (0 until (facts?.length() ?: 0)).map { facts!!.getJSONObject(it) }.map { Fact(it.optString("title"), it.optString("text")) },
        (0 until (questions?.length() ?: 0)).map { questions!!.getString(it) },
    )
}.orEmpty()

data class Run(val question: String, val answer: String, val then: String?)
data class Tested(val about: String, val greeting: String?, val runs: List<Run>)

private val DOES = mapOf("transfer" to "Then it would try to connect them to you.", "message" to "Then it would save a message.", "end" to "Then it would end the call.")

fun testedOf(body: JSONObject): Tested {
    val notes = body.optJSONArray("notes")
    val runs = body.optJSONArray("runs")
    val rule = body.text("rule")?.let { "Uses the rule \"$it\"." } ?: "No rule applies."
    return Tested(
        (listOf(rule) + (0 until (notes?.length() ?: 0)).map { notes!!.getString(it) }).joinToString(" "), body.text("greeting"),
        (0 until (runs?.length() ?: 0)).map { runs!!.getJSONObject(it) }.map { Run(it.optString("question"), it.optString("answer"), DOES[it.optString("action")]) },
    )
}

/** Saves what's on the screen as the draft first, so that's what answers. */
fun Api.test(editing: Editing, question: String, number: String, day: Int, time: String): Triple<Editing, Tested?, String> {
    val (now, problem) = save(editing, publish = false)
    if (problem.isNotEmpty() || now.dirty) return Triple(now, null, problem)
    val body = JSONObject().put("question", question).put("number", number).put("draft", now.setup.draft ?: JSONObject.NULL)
    if (day >= 0) body.put("when", JSONObject().put("day", day).put("time", time))
    val reply = testDraft(body)
    return if (reply.ok) Triple(now, testedOf(reply.body), "") else Triple(now, null, reply.error)
}

data class Choice(val key: String, val where: String, val title: String, val text: String) {
    val label get() = if (where.isEmpty()) title else "$title ($where)"
}

/** What the server suggests changing. Nothing changes until it's saved. */
data class Found(val facts: List<Choice>, val right: String, val pick: String, val title: String, val text: String, val conflicts: List<Pair<String, String>>, val checked: Boolean)

fun foundOf(body: JSONObject): Found {
    val facts = body.getJSONArray("facts")
    val conflicts = body.optJSONArray("conflicts")
    return Found(
        (0 until facts.length()).map { facts.getJSONObject(it) }.map { Choice(it.getString("key"), it.optString("where"), it.optString("title"), it.optString("text")) },
        body.optString("right"), body.text("pick").orEmpty(), body.optString("title"), body.optString("text"),
        (0 until (conflicts?.length() ?: 0)).map { conflicts!!.getJSONObject(it) }.map { it.getString("key") to it.getString("why") },
        body.optBoolean("checked"),
    )
}

/** What the boxes start with when a fact is picked, as the name and the words. */
fun Found.startFor(key: String): Pair<String, String> {
    val fact = facts.firstOrNull { it.key == key }
    return if (key == pick) title to text else (fact?.title.orEmpty()) to (fact?.text ?: right)
}

/** [was] is what was shown, so an old screen can't write over a fact that changed since. */
fun fixBody(key: String, was: Choice?, title: String, text: String): JSONObject {
    val body = JSONObject().put("key", key).put("title", title).put("text", text)
    if (was != null) body.put("was", JSONObject().put("title", was.title).put("text", was.text))
    return body
}
