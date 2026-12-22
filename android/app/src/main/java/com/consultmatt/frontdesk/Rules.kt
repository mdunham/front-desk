package com.consultmatt.frontdesk

import org.json.JSONArray
import org.json.JSONObject

// Caller rules as they sit in the boxes on the screen. The server checks them and decides which one a
// call uses (worker/src/rules.js). This only turns them into its form and back.

data class Group(val name: String, val numbers: String) {
    fun toJson() = JSONObject().put("name", name.trim()).put("numbers", JSONArray(numberList(numbers)))
    val untouched get() = name.isBlank() && numberList(numbers).isEmpty()
}

data class Rule(
    val name: String = "", val off: Boolean = false,
    val who: String = "numbers", val numbers: String = "", val group: String = "",
    val timed: Boolean = false, val days: Set<Int> = (0..6).toSet(), val from: String = "", val to: String = "",
    // What changes. Empty or 0 means as usual.
    val answer: String = "", val urgent: Boolean = false, val topic: Int = 0, val minutes: Int = 0,
    val accepts: Boolean = false, val key: String = "1", val words: String = "", val perDay: Int = 1, val perMonth: Int = 5,
    val voice: String = "", val tone: String = "", val talk: String = "", val pauseMs: Int = 0,
    val greetingOpen: String = "", val greetingClose: String = "", val manner: String = "", val own: String = "",
    val facts: List<Fact>? = null, val questions: List<String>? = null, // nothing means the usual ones
) {
    val collect get() = accepts && who == "numbers"

    val problem: String? get() {
        val said = when {
            name.isBlank() -> "give it a name."
            who == "numbers" && numberList(numbers).isEmpty() -> "add at least one number."
            who == "group" && group.isEmpty() -> "pick a group."
            timed && days.isEmpty() -> "pick at least one day."
            timed && from.isEmpty() != to.isEmpty() -> "fill in both times, or neither."
            timed && from.isNotEmpty() && from == to -> "the two times can't be the same."
            collect && !Regex("[0-9*#]").matches(key.trim()) -> "the key to press is one of 0 to 9, * or #."
            collect && words.trim().length < 4 -> "type words the recording says, such as \"to accept\"."
            typedFacts.orEmpty().any { it.title.isEmpty() || it.text.isEmpty() } -> "each fact needs a name and what it says."
            else -> null
        } ?: return null
        return (if (name.isBlank()) "A rule" else "\"${name.trim()}\"") + ": " + said
    }

    private val typedFacts get() = facts?.map { Fact(it.title.trim(), it.text.trim()) }?.filter { it.title.isNotEmpty() || it.text.isNotEmpty() }

    /** One line under the name, so a closed rule still says what it does. */
    val about: String get() {
        val whom = when (who) {
            "numbers" -> numberList(numbers).let { if (it.size == 1) it[0] else "${it.size} numbers" }
            "group" -> group.ifEmpty { "a group" }
            else -> WHO.first { it.first == who }.second
        }
        return listOf(
            whom, if (timed) "certain times" else "always", ANSWER.firstOrNull { it.first == answer && answer.isNotEmpty() }?.second?.lowercase().orEmpty(),
            if (urgent) "urgent" else "", if (collect) "accepts collect calls" else "",
        ).filter { it.isNotEmpty() }.joinToString(", ")
    }

    fun toJson(): JSONObject {
        val whom = JSONObject()
        when (who) {
            "numbers" -> whom.put("numbers", JSONArray(numberList(numbers)))
            "group" -> whom.put("group", group)
            else -> whom.put("kind", who)
        }
        val then = JSONObject()
        for ((k, v) in listOf("answer" to if (collect) "" else answer, "voice" to voice, "tone" to tone, "talk" to talk, "greetingOpen" to greetingOpen.trim(), "greetingClose" to greetingClose.trim(), "manner" to manner.trim(), "own" to own.trim())) {
            if (v.isNotEmpty()) then.put(k, v)
        }
        for ((k, v) in listOf("minutes" to minutes, "pauseMs" to pauseMs, "topic" to topic)) if (v != 0) then.put(k, v)
        if (urgent) then.put("urgent", true)
        if (collect) then.put("accept", JSONObject().put("key", key.trim()).put("words", words.trim()).put("perDay", perDay).put("perMonth", perMonth))
        typedFacts?.let { list -> then.put("facts", JSONArray(list.map { JSONObject().put("title", it.title).put("text", it.text) })) }
        questions?.let { list -> then.put("questions", JSONArray(list.map { it.trim() }.filter { it.isNotEmpty() })) }
        val out = JSONObject().put("name", name.trim()).put("who", whom).put("then", then)
        if (off) out.put("off", true)
        // Every day and no hours is the same as always.
        if (timed && (days.size < 7 || from.isNotEmpty())) {
            val times = JSONObject()
            if (days.size < 7) times.put("days", JSONArray(days.sorted()))
            if (from.isNotEmpty()) times.put("from", from).put("to", to)
            out.put("when", times)
        }
        return out
    }
}

val WHO = listOf("numbers" to "These numbers", "group" to "A group", "first" to "First-time callers", "returning" to "People who've called before", "withheld" to "Callers who hide their number")
val ANSWER = listOf("" to "As usual", "ring" to "Ring me first", "assistant" to "Assistant answers first", "voicemail" to "Straight to voicemail")

fun numberList(typed: String) = typed.split('\n', ',', ';').map { it.trim() }.filter { it.isNotEmpty() }

private fun JSONArray?.words() = if (this == null) emptyList() else (0 until length()).map { getString(it) }
private fun lines(numbers: JSONArray?) = numbers.words().joinToString("\n") { phone(it) }

fun groupOf(g: JSONObject) = Group(g.optString("name"), lines(g.optJSONArray("numbers")))

fun ruleOf(r: JSONObject): Rule {
    val who = r.optJSONObject("who") ?: JSONObject()
    val times = r.optJSONObject("when")
    val then = r.optJSONObject("then") ?: JSONObject()
    val accept = then.optJSONObject("accept")
    fun said(k: String) = then.text(k).orEmpty()
    return Rule(
        name = r.optString("name"), off = r.optBoolean("off"),
        who = who.text("kind") ?: if (who.has("group")) "group" else "numbers", numbers = lines(who.optJSONArray("numbers")), group = who.optString("group"),
        timed = times != null, from = times?.text("from").orEmpty(), to = times?.text("to").orEmpty(),
        days = times?.optJSONArray("days")?.let { d -> (0 until d.length()).map { d.getInt(it) }.toSet() } ?: (0..6).toSet(),
        answer = said("answer"), urgent = then.optBoolean("urgent"), topic = then.optInt("topic"), minutes = then.optInt("minutes"),
        accepts = accept != null, key = accept?.optString("key") ?: "1", words = accept?.optString("words").orEmpty(),
        perDay = accept?.optInt("perDay", 1) ?: 1, perMonth = accept?.optInt("perMonth", 5) ?: 5,
        voice = said("voice"), tone = said("tone"), talk = said("talk"), pauseMs = then.optInt("pauseMs"),
        greetingOpen = said("greetingOpen"), greetingClose = said("greetingClose"), manner = said("manner"), own = said("own"),
        facts = then.optJSONArray("facts")?.let { f -> (0 until f.length()).map { f.getJSONObject(it) }.map { Fact(it.optString("title"), it.optString("text")) } },
        questions = then.optJSONArray("questions")?.let { it.words() },
    )
}

/** A renamed group takes its rules with it. */
fun Form.renameGroup(at: Int, name: String): Form {
    val old = groups[at].name.trim()
    val next = groups.toMutableList().also { it[at] = it[at].copy(name = name) }
    // Not when another group still has the old name, which happens while one name is typed into another.
    val moves = old.isNotEmpty() && next.none { it.name.trim() == old }
    return copy(groups = next, rules = if (moves) rules.map { if (it.group == old) it.copy(group = name.trim()) else it } else rules)
}

/** A rule for certain numbers goes first, or a broader one could hide it. Others go last, so they hide nothing. */
fun Form.addFilled(rule: Rule) = copy(rules = if (rule.who == "numbers" && rule.numbers.isNotEmpty()) listOf(rule) + rules else rules + rule)

/** Asks the server to fill in a rule from plain words. It lands on the screen, unsaved. */
fun Api.describe(editing: Editing, text: String): Triple<Editing, List<String>, String> {
    val reply = describeRule(text, editing.form.groups.map { it.name.trim() }.filter { it.isNotEmpty() })
    if (!reply.ok) return Triple(editing, emptyList(), reply.error)
    val rule = ruleOf(reply.body.getJSONObject("rule"))
    val form = editing.form.addFilled(rule)
    val where = if (form.rules.first() === rule) "first" else "last"
    return Triple(editing.copy(form = form), listOf("Filled in as the $where rule. Check it, then save the draft.") + reply.body.optJSONArray("notes").words(), "")
}

/** Which rule on the screen would take this call, and why. Nothing is saved. */
fun Api.tryRules(form: Form, number: String, day: Int, time: String): Pair<List<String>, String> {
    form.rulesProblem?.let { return emptyList<String>() to it }
    val data = form.toData()
    val body = JSONObject().put("number", number)
    for (k in listOf("rules", "groups")) data.optJSONArray(k)?.let { body.put(k, it) }
    if (day >= 0) body.put("when", JSONObject().put("day", day).put("time", time))
    val reply = tryNumber(body)
    if (!reply.ok) return emptyList<String>() to reply.error
    val first = reply.body.text("first") ?: reply.body.text("rule")?.let { "Uses the rule \"$it\"" } ?: "No rule matches, so the usual setup is used"
    val checks = reply.body.optJSONArray("checks")
    return listOf(first) + (0 until (checks?.length() ?: 0)).map { checks!!.getJSONObject(it).let { c -> "${c.optString("name")}: ${c.optString("why")}" } } to ""
}
