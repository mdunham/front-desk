package com.consultmatt.frontdesk

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject

/** A note being written. [was] is the saved note it started from, so it can't replace a newer one unseen. */
data class NoteDraft(val was: String?, val text: String)

/** Something the caller still has open. */
data class Request(val id: String, val call: String, val kind: String, val words: String, val remindAt: Long?)

/** A call you took that just ended and has no note yet. */
data class Ended(val id: String, val conversation: String, val who: String, val words: String, val requests: List<Request>)

/** Half-written notes and closed "After your call" screens, in the app's private storage until you sign out. */
class Notes(private val prefs: SharedPreferences? = null) {
    private val drafts = mutableStateMapOf<String, NoteDraft>()
    private var closed by mutableStateOf(prefs?.getString("closed", null)?.split(" ") ?: emptyList())

    init {
        for ((key, value) in prefs?.all.orEmpty()) if (key.startsWith("CA")) {
            val kept = JSONObject(value as String)
            drafts[key] = NoteDraft(kept.text("was"), kept.optString("text"))
        }
    }

    operator fun get(call: String) = drafts[call]

    fun write(call: String, draft: NoteDraft?) {
        if (draft == null) drafts.remove(call) else drafts[call] = draft
        val kept = draft?.let { JSONObject().put("was", it.was ?: JSONObject.NULL).put("text", it.text).toString() }
        prefs?.edit()?.putString(call, kept)?.apply()
    }

    fun close(call: String) {
        closed = (closed + call).takeLast(20)
        prefs?.edit()?.putString("closed", closed.joinToString(" "))?.apply()
    }
    fun isClosed(call: String) = call in closed

    fun forget() {
        drafts.clear()
        closed = emptyList()
        prefs?.edit()?.clear()?.apply()
    }

    /** What the server said about saving [sent]. Gives back what to tell you, or nothing when it's saved. */
    fun answered(call: String, sent: NoteDraft, reply: Reply): String? {
        val typed = drafts[call]?.text ?: sent.text // maybe more by now
        if (reply.status == 409) {
            val theirs = reply.body.text("note")
            write(call, NoteDraft(theirs, typed))
            return "${reply.error} It now says: ${theirs ?: "nothing"}"
        }
        if (!reply.ok) return reply.error
        write(call, if (typed == sent.text) null else NoteDraft(reply.body.text("note"), typed))
        return null
    }
}

/**
 * The calls "After your call" can show, from GET /api/live. A note you've started keeps its call here after the
 * server drops it. When the server can't say, or is older than this, nothing changes.
 */
fun endedCalls(before: List<Ended>, reply: JSONObject, notes: Notes): List<Ended> {
    val list = reply.optJSONArray("ended") ?: return before
    val now = (0 until list.length()).map { list.getJSONObject(it) }.map { c ->
        val requests = c.getJSONArray("requests")
        Ended(
            c.getString("id"), c.getString("conversation"), c.text("name") ?: phone(c.optString("from")),
            outcome(JSONObject().put("outcome", "owner").put("ownerSeconds", c.optInt("seconds")).put("outgoing", c.optBoolean("outgoing"))).first,
            (0 until requests.length()).map { requests.getJSONObject(it) }.map { m ->
                val kind = m.optString("kind")
                val words = m.text("reason") ?: mapOf("voicemail" to "Left a voicemail", "text" to "Sent an attachment")[kind] ?: "No reason given"
                Request(m.getString("id"), m.getString("call"), kind, words, if (m.isNull("remindAt")) null else m.getLong("remindAt"))
            },
        )
    }
    return now + before.filter { b -> now.none { it.id == b.id } && !notes[b.id]?.text.isNullOrBlank() }
}
