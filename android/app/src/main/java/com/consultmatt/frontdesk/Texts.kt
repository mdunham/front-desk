package com.consultmatt.frontdesk

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.UUID
import org.json.JSONObject

/** The server refuses more than this (LONGEST in worker/src/send.js). */
const val LONGEST_TEXT = 480

/** A text you sent, and how far it got. */
data class SentText(override val id: String, override val at: Long, val body: String, val state: String, val failed: Boolean) : Entry

/** The same words as the web page (sentText() in worker/src/page.html). "Sent" isn't "delivered". */
fun sentText(t: JSONObject): SentText {
    val code = t.optInt("error")
    val state = when (t.optString("state")) {
        "sending" -> "Sending"
        "sent" -> "Sent"
        "delivered" -> "Delivered"
        "failed" -> when (code) {
            21610 -> "Not sent. They opted out of texts."
            30032, 30034 -> "Not sent. Texting registration isn't approved."
            0 -> "Not sent."
            else -> "Not sent (Twilio error $code)."
        }
        else -> "Not sure it went. Check before sending it again."
    }
    return SentText(t.getString("id"), t.getLong("at"), t.optString("body"), state, t.optString("state") == "failed")
}

/** Words being written. [id] goes with [sent], the words last sent, until the server has answered for them. */
data class TextDraft(val body: String, val sent: String? = null, val id: String? = null)

/** Half-written texts, one for each conversation, in the app's private storage until you sign out. */
class Texts(private val prefs: SharedPreferences? = null) {
    private val drafts = mutableStateMapOf<String, TextDraft>()
    private var sending by mutableStateOf(emptySet<String>())

    init {
        for ((key, value) in prefs?.all.orEmpty()) {
            val kept = JSONObject(value as String)
            drafts[key] = TextDraft(kept.optString("body"), kept.text("sent"), kept.text("id"))
        }
    }

    operator fun get(key: String) = drafts[key]?.body.orEmpty()
    fun isSending(key: String) = key in sending

    fun write(key: String, body: String) {
        // An emoji takes two places, so the limit could fall in the middle of one.
        val cut = body.take(LONGEST_TEXT).let { if (it.lastOrNull()?.isHighSurrogate() == true) it.dropLast(1) else it }
        keep(key, (drafts[key] ?: TextDraft("")).copy(body = cut))
    }

    /**
     * One tap on Send: the id and the words to send, or nothing if there are none or one is still on its way.
     * The same words keep their id until the server answers, so pressing Send again can't text twice.
     */
    fun start(key: String): Pair<String, String>? {
        val draft = drafts[key] ?: return null
        val body = draft.body.trim()
        if (body.isEmpty() || key in sending) return null
        val id = draft.id?.takeIf { draft.sent == body } ?: UUID.randomUUID().toString()
        sending = sending + key
        keep(key, TextDraft(draft.body, body, id))
        return id to body
    }

    /** Waits until the draft and its id are on the phone's storage, so they survive the app being closed. Not for the main thread. */
    fun settle() { prefs?.edit()?.commit() }

    /** What the server said about [body]. Gives back what to tell you, or nothing when the history will show it. */
    fun answered(key: String, body: String, reply: Reply): String? {
        sending = sending - key
        if (!reply.ok) return if (reply.status == 0) "${reply.error} Pressing Send again won't text twice." else reply.error
        val draft = drafts[key] ?: return null // signed out meanwhile
        // If it didn't go, the words stay and the next press is a new try. So do newer words, still being written.
        val gone = reply.body.optString("state") != "failed" && draft.body.trim() == body
        keep(key, if (gone) null else TextDraft(draft.body))
        return null
    }

    fun forget() {
        drafts.clear()
        prefs?.edit()?.clear()?.apply()
    }

    private fun keep(key: String, draft: TextDraft?) {
        if (draft == null) drafts.remove(key) else drafts[key] = draft
        val kept = draft?.let { JSONObject().put("body", it.body).put("sent", it.sent).put("id", it.id).toString() }
        prefs?.edit()?.putString(key, kept)?.apply()
    }
}
