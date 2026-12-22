package com.consultmatt.frontdesk

import org.json.JSONObject

/** A call the assistant is on, or was until [ended]. [started] is on this phone's clock. */
data class OnAir(val id: String, val who: String, val caller: String, val lines: List<Said>, val started: Long, val ended: Long? = null)

/**
 * What stays on screen after the server answers. A call that's gone from the answer is kept, marked over,
 * until it's closed. A hidden one just goes. A call the server couldn't ask keeps what it showed.
 */
fun heardLive(before: List<OnAir>, reply: JSONObject, hidden: Set<String>, now: Long): List<OnAir> {
    val calls = reply.optJSONArray("calls")
    val on = (0 until (calls?.length() ?: 0)).mapNotNull { n ->
        val c = calls!!.getJSONObject(n)
        val id = c.getString("id")
        if (c.optBoolean("unsure")) return@mapNotNull before.firstOrNull { it.id == id }
        val name = c.text("name")
        val lines = c.optJSONArray("lines")
        OnAir(
            id, name ?: phone(c.optString("from")), name ?: "Caller",
            (0 until (lines?.length() ?: 0)).map { i -> lines!!.getJSONObject(i).let { Said(it.optString("who"), it.optString("text")) } },
            now - c.optLong("seconds") * 1000,
        )
    }
    val over = before.filter { it.id !in hidden && on.none { c -> c.id == it.id } }.map { it.copy(ended = it.ended ?: now) }
    return on + over
}

fun elapsed(call: OnAir, now: Long): String {
    val seconds = (((call.ended ?: now) - call.started) / 1000).coerceAtLeast(0)
    return "%d:%02d".format(seconds / 60, seconds % 60)
}
