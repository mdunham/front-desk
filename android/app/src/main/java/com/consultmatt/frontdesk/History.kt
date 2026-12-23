package com.consultmatt.frontdesk

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

data class Message(
    val id: String, val kind: String, val name: String?, val callback: String?, val company: String?, val reason: String?,
    val bestTime: String?, val answers: List<Pair<String, String>>, val media: Int, val done: Boolean, val urgent: Boolean,
)

/** One thing in a history, with when it happened. */
sealed interface Entry {
    val id: String
    val at: Long
}

data class Call(
    override val id: String, override val at: Long, val words: String, val tone: Tone, val messages: List<Message>,
    val transcript: Boolean, val remindAt: Long?, val isText: Boolean, val topics: List<String>,
    val note: String? = null, val canNote: Boolean = false, // an older server has no notes
) : Entry {
    val open get() = messages.any { !it.done }
}

data class Said(val who: String, val words: String)

/** One caller: their calls and texts, or one call with what was said. */
data class History(
    val who: String, val name: String?, val number: String, val company: String?, val optedOut: Boolean,
    val nextThree: Long, val calls: List<Call>, val lines: List<Said>,
    val sent: List<SentText> = emptyList(), val canText: Boolean = false, // the server decides who can be texted
)

private fun <T> JSONArray?.each(read: (JSONObject) -> T): List<T> = if (this == null) emptyList() else (0 until length()).map { read(getJSONObject(it)) }

private fun messageOf(m: JSONObject) = Message(
    id = m.getString("id"), kind = m.optString("kind"), name = m.text("name"), callback = m.text("callback"), company = m.text("company"),
    reason = m.text("reason"), bestTime = m.text("bestTime"), answers = m.optJSONArray("answers").each { it.optString("question") to it.optString("answer") },
    media = m.optInt("media"), done = m.optBoolean("done"), urgent = m.optBoolean("urgent"),
)

private fun callOf(c: JSONObject): Call {
    val messages = c.optJSONArray("messages").each(::messageOf)
    // The inbox's words for a call need these two, which here come from its messages.
    c.put("tookMessage", messages.any { it.kind == "message" })
    c.optJSONArray("messages").each { if (it.optString("kind") == "voicemail") c.put("voicemailSeconds", it.optInt("seconds")) }
    val (words, tone) = outcome(c)
    return Call(
        id = c.getString("id"), at = c.getLong("at"), words = words, tone = tone, messages = messages,
        transcript = c.optBoolean("transcript"), remindAt = if (c.isNull("remindAt")) null else c.getLong("remindAt"),
        isText = c.optString("outcome") == "text", topics = c.optJSONArray("topics").each { it.optString("name") },
        note = c.text("note"), canNote = c.has("note"),
    )
}

/** GET /api/conversations/<id> sends "calls". GET /api/calls/<sid> sends one "call" and its "lines". */
fun historyOf(body: JSONObject): History {
    val calls = body.optJSONArray("calls")?.each(::callOf) ?: listOf(callOf(body.getJSONObject("call")))
    val name = body.text("name")
    val number = phone(body.optString("number"))
    val first = name?.split(Regex("\\s+"))?.firstOrNull() ?: "Caller"
    return History(
        who = name ?: number, name = name, number = number,
        company = body.text("company") ?: calls.flatMap { it.messages }.lastOrNull { it.company != null }?.company,
        optedOut = body.optBoolean("optedOut"), nextThree = body.getLong("nextThree"), calls = calls,
        lines = body.optJSONArray("lines").each { val who = it.optString("who"); Said(if (who == "Caller") first else who, it.optString("text")) },
        sent = body.optJSONArray("sent").each(::sentText), canText = body.optBoolean("canText"),
    )
}

/** Open requests first, newest on top. Then the rest, under a heading for each day. */
fun timeline(calls: List<Entry>, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): List<Pair<String, List<Entry>>> {
    val (open, rest) = calls.partition { it is Call && it.open }
    val days = mutableListOf<Pair<String, List<Entry>>>()
    if (open.isNotEmpty()) days += "Needs you" to open.reversed()
    for (call in rest.sortedBy { it.at }) {
        val day = day(call.at, now, zone, locale)
        if (days.lastOrNull()?.first == day) days[days.lastIndex] = day to days.last().second + call else days += day to listOf(call)
    }
    return days
}

fun day(at: Long, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
    fun date(t: Long) = Instant.ofEpochMilli(t).atZone(zone).toLocalDate()
    return when (date(at)) {
        date(now) -> "Today"
        date(now).minusDays(1) -> "Yesterday"
        else -> date(at).format(DateTimeFormatter.ofPattern("MMM d", locale))
    }
}

/** Reminders are at 3 PM Central, wherever the phone is. */
fun threeOn(at: Long, now: Long = System.currentTimeMillis()): String {
    val central = ZoneId.of("America/Chicago")
    fun date(t: Long) = Instant.ofEpochMilli(t).atZone(central).toLocalDate()
    val day = when (date(at)) {
        date(now) -> "today"
        date(now).plusDays(1) -> "tomorrow"
        else -> date(at).format(DateTimeFormatter.ofPattern("MMM d", Locale.US))
    }
    return "$day at 3 PM Central"
}
