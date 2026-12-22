package com.consultmatt.frontdesk

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONException
import org.json.JSONObject

// "Talk to the draft": the microphone goes to the server as 16 kHz sound, and the voice comes back at
// 24 kHz (worker/src/talk.js). The server ends the test on time and counts its cost.

/** One thing on screen: who said something, or what the assistant would have done. */
data class TalkLine(val who: String, val text: String)

data class Talk(
    val running: Boolean = false, val state: String = "", val error: String = "",
    val lines: List<TalkLine> = emptyList(), val joins: Boolean = false, // whether the next words continue the last line
)

private val ENDED = mapOf("time" to "Time's up.", "idle" to "Stopped: no sound was arriving.", "transfer" to "The test ends here.", "end_call" to "The assistant ended the call.")

/** What the screen shows after one message from the server. */
fun Talk.heard(m: JSONObject): Talk {
    var next = this
    fun note(words: String) { next = next.copy(lines = next.lines + TalkLine("", words), joins = false) }
    m.text("error")?.let { return next.copy(running = false, state = "", error = it) }
    m.text("about")?.let(::note)
    m.text("note")?.let(::note)
    m.text("did")?.let(::note)
    if (m.optBoolean("ready")) next = next.copy(state = "Listening. Talk when you like.")
    val words = m.optString("text")
    if (words.isNotEmpty()) {
        val who = m.optString("who")
        val last = next.lines.lastOrNull()
        next = if (next.joins && last?.who == who) next.copy(lines = next.lines.dropLast(1) + last.copy(text = last.text + words))
        else next.copy(lines = next.lines + TalkLine(who, words), joins = true)
    }
    m.text("ended")?.let { next = next.copy(running = false, state = ENDED[it] ?: "Stopped.") }
    return next
}

/** The phone's microphone and speaker. */
interface Sound {
    /** Starts sending what the microphone hears, silence too. False if it couldn't start. */
    fun listen(send: (ByteArray) -> Unit): Boolean
    fun play(pcm: ByteArray)
    fun hush() // the caller spoke over it
    /** With [finish], what's already playing is heard out, such as a goodbye. */
    fun stop(finish: Boolean)
}

/** One test. [show] is called on background threads, with the newest state each time. */
class TalkSession(private val sound: Sound, private val show: (Talk) -> Unit) : WebSocketListener() {
    private var talk = Talk(running = true, state = "Connecting…")
    private var socket: WebSocket? = null
    private var first = ""

    /** [first] says what to test. It goes as a message, to keep a number out of request logs. */
    @Synchronized fun start(api: Api, first: String) {
        if (!talk.running) return
        this.first = first
        show(talk)
        // The sign-in goes to this server and nowhere else.
        val http = OkHttpClient.Builder().followRedirects(false).pingInterval(10, TimeUnit.SECONDS).build()
        socket = http.newWebSocket(api.talkRequest(), this)
    }

    @Synchronized fun stop(words: String = "Stopped.") {
        if (talk.running) end(talk.copy(running = false, state = words), finish = false)
    }

    private fun end(last: Talk, finish: Boolean) {
        talk = last
        socket?.close(1000, "done")
        sound.stop(finish)
        show(talk)
    }

    override fun onOpen(webSocket: WebSocket, response: Response) {
        webSocket.send(first)
    }

    @Synchronized override fun onMessage(webSocket: WebSocket, text: String) {
        if (!talk.running) return
        val m = try { JSONObject(text) } catch (e: JSONException) { return }
        val next = talk.heard(m)
        if (!next.running) return end(next, finish = m.has("ended"))
        talk = next
        show(talk)
        if (m.optBoolean("clear")) sound.hush()
        if (m.optBoolean("ready") && !sound.listen { webSocket.send(it.toByteString()) }) {
            stop("The microphone isn't available. Close other apps using it and try again.")
        }
    }

    @Synchronized override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
        if (talk.running) sound.play(bytes.toByteArray())
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = stop(LOST)
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = stop(LOST)
}

private const val LOST = "The test stopped. Check your connection and try again."

/** The first message: the number and time to pretend, and the draft the screen is showing. */
fun talkAbout(draft: Long?, number: String, day: Int, time: String): String {
    val body = JSONObject().put("number", number).put("draft", draft ?: JSONObject.NULL)
    if (day >= 0) body.put("when", JSONObject().put("day", day).put("time", time))
    return body.toString()
}

fun Api.talkRequest(): Request = socketRequest("/api/setup/talk")

/** Opens a WebSocket with the sign-in. */
fun Api.socketRequest(path: String): Request = Request.Builder().url(server + path)
    .header("Origin", server).header("User-Agent", "FrontDeskApp (Android)").header("Cookie", "$SESSION=${session.orEmpty()}").build()
