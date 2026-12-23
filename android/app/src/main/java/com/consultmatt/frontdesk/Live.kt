package com.consultmatt.frontdesk

import org.json.JSONObject

/** A call the assistant is on, or was until [ended], or one that's [mine]. [started] is on this phone's clock. */
data class OnAir(val id: String, val who: String, val caller: String, val lines: List<Said>, val started: Long, val ended: Long? = null, val ringing: Boolean = false, val mine: Boolean = false, val web: Boolean = false)

/**
 * What stays on screen after the server answers. A call that's gone from the answer is kept, marked over,
 * until it's closed. A hidden one just goes. A call the server couldn't ask keeps what it showed.
 */
fun heardLive(before: List<OnAir>, reply: JSONObject, hidden: Set<String>, now: Long): List<OnAir> {
    val on = listOf("calls" to false, "yours" to true).flatMap { (field, mine) ->
        val calls = reply.optJSONArray(field)
        (0 until (calls?.length() ?: 0)).map { calls!!.getJSONObject(it) to mine }
    }.mapNotNull { (c, mine) ->
        val id = c.getString("id")
        if (c.optBoolean("unsure")) return@mapNotNull before.firstOrNull { it.id == id }
        val name = c.text("name")
        val lines = c.optJSONArray("lines")
        OnAir(
            id, name ?: phone(c.optString("from")), name ?: if (isWeb(c.optString("from"))) "Visitor" else "Caller",
            (0 until (lines?.length() ?: 0)).map { i -> lines!!.getJSONObject(i).let { Said(it.optString("who"), it.optString("text")) } },
            now - c.optLong("seconds") * 1000, ringing = c.optBoolean("ringing"), mine = mine, web = isWeb(c.optString("from")),
        )
    }
    val over = before.filter { !it.mine && it.id !in hidden && on.none { c -> c.id == it.id } }.map { it.copy(ended = it.ended ?: now) }
    return on + over
}

/** What's said under the words while the assistant is on the call. */
fun liveNote(call: OnAir, behind: Boolean, refused: String?): String = when {
    call.mine -> if (behind) "Lost the connection. This may be out of date." else refused ?: "It takes a message for you, and your phone hangs up."
    call.ended != null -> "The call is in your inbox."
    behind -> "Lost the connection. These words may be behind."
    call.ringing -> "Ringing your cell. Answer and press 1. The assistant stays on until you do."
    else -> refused ?: "Words show up a second or two late."
}

fun elapsed(call: OnAir, now: Long): String {
    return clock(((call.ended ?: now) - call.started) / 1000)
}

fun clock(seconds: Long) = seconds.coerceAtLeast(0).let { "%d:%02d".format(it / 60, it % 60) }
