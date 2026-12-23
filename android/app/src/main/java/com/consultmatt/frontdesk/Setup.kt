package com.consultmatt.frontdesk

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

// The Assistant screen's data. The server does the checking, and every rule about calls stays there.

data class Fact(val title: String, val text: String)
data class Voice(val id: String, val name: String, val about: String)
data class Past(val id: Long, val publishedAt: Long)

/** The parts of a version this screen edits. [data] is the whole version, so what it doesn't show is kept. */
data class Form(
    val greetingOpen: String, val greetingClose: String, val manner: String, val own: String,
    val voice: String, val talk: String, val tone: String, val pauseMs: Int,
    val facts: List<Fact>, val questions: List<String>, val data: String,
    val rules: List<Rule> = emptyList(), val groups: List<Group> = emptyList(),
    val notes: Map<Int, TopicNotes> = emptyMap(), // by topic number
) {
    /** Why this can't be saved yet, if it can't. */
    val problem: String? get() = when {
        typedFacts.any { it.title.isEmpty() || it.text.isEmpty() } -> "Each fact needs a name and what it says."
        greetingOpen.isBlank() || greetingClose.isBlank() -> "The greeting needs both its opening and closing words."
        else -> rulesProblem ?: "Each fact needs a name and what it says.".takeIf { notes.values.any { n -> n.typed.any { it.title.isEmpty() || it.text.isEmpty() } } }
    }

    val rulesProblem: String? get() = rules.firstNotNullOfOrNull { it.problem }
        ?: "Each group needs a name and at least one number.".takeIf { groups.any { g -> !g.untouched && (g.name.isBlank() || numberList(g.numbers).isEmpty()) } }

    // Rows left completely empty are dropped.
    private val typedFacts get() = facts.map { Fact(it.title.trim(), it.text.trim()) }.filter { it.title.isNotEmpty() || it.text.isNotEmpty() }

    /** What is saved: the version as it was, with what's on the screen laid over it. */
    fun toData(): JSONObject {
        val out = JSONObject(data)
        out.put("greetingOpen", greetingOpen).put("greetingClose", greetingClose)
        out.put("facts", JSONArray(typedFacts.map { JSONObject().put("title", it.title).put("text", it.text) }))
        out.put("questions", JSONArray(questions.map { it.trim() }.filter { it.isNotEmpty() }))
        for ((key, value) in listOf("manner" to manner.trim(), "own" to own.trim(), "voice" to voice, "talk" to talk, "tone" to tone)) {
            if (value.isEmpty()) out.remove(key) else out.put(key, value)
        }
        if (pauseMs == 0) out.remove("pauseMs") else out.put("pauseMs", pauseMs)
        // Empty lists are left out, so a setup without rules stays as it was.
        for ((key, list) in listOf("rules" to rules.map { it.toJson() }, "groups" to groups.filter { !it.untouched }.map { it.toJson() })) {
            if (list.isEmpty()) out.remove(key) else out.put(key, JSONArray(list))
        }
        val topics = JSONObject()
        for ((id, n) in notes) if (n.typed.isNotEmpty() || n.questions.any { it.isNotBlank() }) topics.put("$id", n.toJson())
        if (topics.length() == 0) out.remove("topicNotes") else out.put("topicNotes", topics)
        return out
    }
}

/** What GET /api/setup said. */
class Setup(val body: JSONObject) {
    private val screen = body.getJSONObject("screen")
    private val builtIn = body.getJSONObject("builtIn")
    val draft: Long? = body.optJSONObject("draft")?.getLong("id")
    val automated: String = screen.getString("automated")
    val usualVoice: String = screen.getString("voice")
    val usualPause = screen.getInt("pauseMs")
    val voices = screen.getJSONArray("voices").objects().map { Voice(it.getString("id"), it.getString("name"), it.getString("about")) }
    val topics = body.optJSONArray("topics")?.objects().orEmpty().map { Topic(it.getInt("id"), it.getString("name"), it.optString("hint"), it.optBoolean("retired")) }

    /** The same setup with a newer list of topics, which is saved apart from the draft. */
    fun withTopics(topics: JSONArray) = Setup(JSONObject(body.toString()).put("topics", topics))
    val past = body.getJSONArray("past").objects().map { Past(it.getLong("id"), it.optLong("publishedAt")) }

    /** The draft, or what's live when there is none, or the built-in words when nothing is published. */
    fun form(): Form {
        val data = (body.optJSONObject("draft") ?: body.optJSONObject("live"))?.getJSONObject("data") ?: JSONObject()
        return formOf(data, builtIn)
    }
}

const val OLD_SERVER = "The server is older than this app. It needs an update before this screen works."

/**
 * Nothing if the server is too old to say what this screen needs. Questions and topics came after the
 * screen did, and a server without them would drop them when saving.
 */
fun setupOf(body: JSONObject): Setup? =
    if (body.has("screen") && body.has("topics") && body.optJSONObject("builtIn")?.has("questions") == true) Setup(body) else null

fun formOf(data: JSONObject, builtIn: JSONObject) = Form(
    greetingOpen = data.text("greetingOpen") ?: builtIn.getString("greetingOpen"),
    greetingClose = data.text("greetingClose") ?: builtIn.getString("greetingClose"),
    manner = data.text("manner").orEmpty(), own = data.text("own").orEmpty(),
    voice = data.text("voice").orEmpty(), talk = data.text("talk").orEmpty(), tone = data.text("tone").orEmpty(),
    pauseMs = data.optInt("pauseMs"),
    facts = (data.optJSONArray("facts") ?: builtIn.getJSONArray("facts")).objects().map { Fact(it.optString("title"), it.optString("text")) },
    questions = (data.optJSONArray("questions") ?: builtIn.getJSONArray("questions")).let { q -> (0 until q.length()).map { q.getString(it) } },
    data = data.toString(),
    rules = data.optJSONArray("rules")?.objects()?.map(::ruleOf).orEmpty(),
    groups = data.optJSONArray("groups")?.objects()?.map(::groupOf).orEmpty(),
    notes = notesOf(data.optJSONObject("topicNotes")),
)

private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

/** What the server has and what's on the screen. Kept while another tab is open. */
data class Editing(val setup: Setup, val form: Form, val saved: Form = setup.form()) {
    val dirty get() = form != saved

    /** Newer word from the server. Unsaved typing stays, and saving it over a newer draft is refused. */
    fun heard(newer: Setup): Editing {
        val theirs = newer.form()
        return if (!dirty || sameAs(form.toData(), theirs.toData())) Editing(newer, theirs) else this
    }
}

// JSONObject has no equals of its own on Android, so compare the values.
private fun sameAs(a: JSONObject, b: JSONObject) = plain(a) == plain(b)
private fun plain(v: Any?): Any? = when (v) {
    is JSONObject -> v.keys().asSequence().associateWith { plain(v.get(it)) }
    is JSONArray -> (0 until v.length()).map { plain(v.get(it)) }
    else -> v
}

fun published(at: Long, zone: ZoneId = ZoneId.systemDefault()): String =
    if (at <= 0) "Built-in setup" else "Published " + Instant.ofEpochMilli(at).atZone(zone).format(DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.US))

/** Saves what's on the screen as the draft, then publishes it if asked. Blocking. */
fun Api.save(editing: Editing, publish: Boolean): Pair<Editing, String> {
    var now = editing
    if (now.dirty) {
        now.form.problem?.let { return now to it }
        val reply = saveDraft(now.form.toData(), now.setup.draft)
        if (!reply.ok) return after(now, reply)
        now = Editing(Setup(reply.body), Setup(reply.body).form())
    }
    val draft = now.setup.draft
    if (!publish || draft == null) return now to ""
    val reply = publish(draft)
    return if (reply.ok) Editing(Setup(reply.body), Setup(reply.body).form()) to "" else after(now, reply)
}

// The request may have reached the server even though no answer came back. Ask what it has now.
fun Api.after(editing: Editing, failed: Reply): Pair<Editing, String> {
    if (failed.status != 0) return editing to failed.error
    val fresh = setup()
    return (if (fresh.ok) editing.heard(Setup(fresh.body)) else editing) to failed.error
}
