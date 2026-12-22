package com.consultmatt.frontdesk

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt
import org.json.JSONObject

/** Who did it: blue is the assistant, black is Matthew, red is missed. Always shown with words. */
enum class Tone { ASSISTANT, OWNER, MISSED, PLAIN }

data class Row(
    val id: String, val who: String, val initials: String, val at: Long,
    val reason: String?, val outcome: String, val tone: Tone, val open: Boolean, val urgent: Boolean,
)

data class Inbox(val rows: List<Row>, val needs: Int, val missed: Int, val lineOff: Boolean?)

internal fun JSONObject.text(name: String) = if (isNull(name)) null else optString(name).ifEmpty { null }

/** From the website. The rest is a scrambled mark, never shown. */
fun isWeb(number: String) = number.startsWith("web:")

fun phone(number: String): String {
    if (isWeb(number)) return "Website visitor"
    val us = Regex("""\+1(\d{3})(\d{3})(\d{4})""").matchEntire(number)
    if (us != null) return us.destructured.let { (a, b, c) -> "($a) $b-$c" }
    return if (Regex("""\+\d+|\d{3,8}""").matches(number)) number else "Number withheld"
}

private fun long(seconds: Int) = when {
    seconds <= 0 -> ""
    seconds < 60 -> ", $seconds sec"
    else -> ", ${(seconds / 60.0).roundToInt()} min"
}

/** The same words as the web inbox (label() in worker/src/page.html). */
fun outcome(c: JSONObject): Pair<String, Tone> {
    val took = c.optBoolean("tookMessage")
    val voicemail = long(c.optInt("voicemailSeconds"))
    val assistant = long(c.optInt("assistantSeconds"))
    val kind = c.optString("outcome")
    val collect = c.text("collect")
    return when {
        c.optBoolean("blocked") -> "Blocked caller" + (if (voicemail.isEmpty()) "" else ", voicemail$voicemail") to Tone.PLAIN
        kind == "text" -> "Text" to Tone.PLAIN
        // A call back. Their voicemail picking up counts as an answer, so it doesn't say "You talked".
        c.optBoolean("outgoing") && kind == "owner" -> "You called" + long(c.optInt("ownerSeconds")) to Tone.OWNER
        c.optBoolean("outgoing") -> (if (c.optInt("ownerSeconds", -1) == 0) "You called, no answer" else "You called") to Tone.PLAIN
        c.optBoolean("fresh") -> "Just called" to Tone.PLAIN
        collect == "accepted" -> "Collect call accepted" + (if (took) ", message taken" else "") + assistant to Tone.ASSISTANT
        collect != null -> "Collect call, not accepted" + (if (collect == "limit") " (limit used up)" else "") to Tone.MISSED
        kind == "owner" -> "You talked" + long(c.optInt("ownerSeconds")) to Tone.OWNER
        c.optBoolean("chat") -> (if (took) "Website chat, message taken" else "Website chat") to Tone.ASSISTANT
        kind == "assistant" -> (if (took) "Assistant took a message" else "Assistant answered") + assistant to Tone.ASSISTANT
        kind == "voicemail" -> "Voicemail$voicemail" to Tone.MISSED
        c.optBoolean("web") && took -> "Website message" to Tone.PLAIN
        else -> "Missed call" to Tone.MISSED
    }
}

fun inboxOf(body: JSONObject): Inbox {
    val list = body.getJSONArray("conversations")
    val rows = (0 until list.length()).map { i ->
        val c = list.getJSONObject(i)
        val name = c.text("name")
        val (words, tone) = outcome(c)
        Row(
            id = c.getString("id"),
            who = name ?: phone(c.optString("number")),
            initials = name?.split(Regex("\\s+"))?.filter { it.isNotEmpty() }?.take(2)
                ?.joinToString("") { String(Character.toChars(it.codePointAt(0))) }?.uppercase() ?: "?",
            at = c.getLong("at"), reason = c.text("reason"), outcome = words, tone = tone,
            open = c.optInt("open") > 0, urgent = c.optBoolean("urgent"),
        )
    }
    val counts = body.getJSONObject("counts")
    return Inbox(rows, counts.optInt("needs"), counts.optInt("missed"), if (body.has("lineOff")) body.getBoolean("lineOff") else null)
}

/** GET and PUT /api/line keep the switch with the other settings. */
fun lineOff(body: JSONObject): Boolean = body.getJSONObject("settings").getBoolean("off")

/** Why the last read failed, and how old what's still on screen is. */
fun stale(error: String, updated: Long, now: Long = System.currentTimeMillis()) =
    if (updated > 0) "$error Last updated ${time(updated, now)}." else error

/** The time today, "Yesterday", or the date. */
fun time(at: Long, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
    fun date(t: Long) = Instant.ofEpochMilli(t).atZone(zone).toLocalDate()
    val then = Instant.ofEpochMilli(at).atZone(zone)
    return when (date(at)) {
        date(now) -> then.format(DateTimeFormatter.ofPattern("h:mm a", locale))
        date(now).minusDays(1) -> "Yesterday"
        else -> then.format(DateTimeFormatter.ofPattern("MMM d", locale))
    }
}
