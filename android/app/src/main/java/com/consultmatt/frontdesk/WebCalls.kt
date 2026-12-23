package com.consultmatt.frontdesk

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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

// Calls from the website (worker/src/webring.js), the same way an open Front Desk page takes them. The server
// picks who gets a call, so this only shows what it's told.

/** A visitor who asked the assistant for him. [why] is why the last try to answer didn't work. */
data class WebRing(val id: String, val round: Int, val until: Long, val why: String? = null)

enum class Step { CONNECTING, ON, OVER }

/** The call he's on, joining, or was on. [take] means the assistant has it until he's on. */
data class WebTalk(val id: String, val take: Boolean, val step: Step, val began: Long = 0, val muted: Boolean = false, val why: String = "")

/** Where the sound comes out. [headset] is the one that's connected, if any. */
data class Output(val headset: String? = null, val speaker: Boolean = true)

interface CallSound : Sound {
    fun useSpeaker(on: Boolean)
}

interface Bell {
    fun start()
    fun stop()
}

private const val NO_MIC = "The microphone isn't available. Close other apps using it and try again."
const val MIC_REFUSED = "The microphone isn't allowed. Allow it for Front Desk in the phone's settings and try again."
private const val HELLO = 25_000L
private const val BEHIND = 32_000L // a second of sound still waiting to be sent

/** Everything here runs on the main thread, through [later], except the microphone's own thread. [keep] keeps the app going during a call. */
class WebCalls(
    private val api: Api, private val sound: ((Output) -> Unit) -> CallSound, private val bell: Bell, private val keep: (Boolean) -> Unit,
    private val connect: (Request, WebSocketListener) -> WebSocket, private val later: (Long, () -> Unit) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private var rings by mutableStateOf(emptyList<WebRing>())
    var talk by mutableStateOf<WebTalk?>(null)
        private set
    var output by mutableStateOf(Output())
        private set
    val busy get() = talk.let { it != null && it.step != Step.OVER }
    /** The one to answer now. A second one waits until he's off the first. */
    val ring get() = rings.firstOrNull().takeIf { !busy }

    private var here = false // the app is on screen
    private var standing: Line? = null
    private var tries = 0
    private var side: Side? = null

    /** The app is on screen: this phone now counts as one that can ring. */
    fun standBy() {
        here = true
        rings = rings.filter { it.until > now() }
        open()
        settle()
    }

    /** The app was put away. A call goes on, and a ring that already started can still be answered. */
    fun standDown() {
        here = false
        settle()
    }

    fun signOut() {
        here = false
        rings = emptyList()
        leave()
    }

    private fun open() {
        if (!here || standing != null || !api.signedIn) return
        val line = Line()
        standing = line
        line.opened = { tries = 0; hello(line) }
        line.said = { if (standing === line) told(it) }
        line.gone = {
            if (standing === line) {
                standing = null
                later(minOf(60_000L, 2_000L shl minOf(tries++, 5))) { open() }
            }
        }
        line.socket = connect(api.socketRequest("/api/screen"), line)
    }

    // The server counts only screens that said hello lately.
    private fun hello(line: Line) {
        if (standing !== line) return
        line.socket?.send("ping")
        later(HELLO) { hello(line) }
    }

    private fun told(m: JSONObject) {
        val id = m.optString("id")
        when (m.optString("event")) {
            "ring" -> {
                val wait = (m.optLong("secs") + 3) * 1000
                val ring = WebRing(id, m.optInt("round"), now() + wait)
                rings = rings.filter { it.id != id } + ring
                later(wait) { stopped(id, ring.round, "The ringing stopped.") } // if the word that it stopped never came
                settle()
            }
            "stop" -> stopped(id, null, m.optString("why"))
        }
    }

    private fun stopped(id: String, round: Int?, why: String) {
        if (rings.none { it.id == id && (round == null || it.round == round) }) return
        rings = rings.filter { it.id != id }
        if (!busy) talk = WebTalk(id, false, Step.OVER, why = why)
        settle()
    }

    private fun settle() {
        if (here && ring != null) bell.start() else bell.stop()
        if (!here && rings.isEmpty()) standing?.let { standing = null; it.socket?.close(1000, "away") }
    }

    fun answer(ring: WebRing) = join(ring.id, ring)

    /** Takes a call from the assistant, which tells the visitor he's joining. */
    fun take(id: String) = join(id, null)

    private fun join(id: String, ring: WebRing?) {
        if (busy) return
        val mine = Side(sound { output = it })
        // The microphone comes first: without it, the call stays where it is.
        if (!mine.sound.listen(mine::hear)) {
            mine.sound.stop(false)
            return cannot(id, ring, NO_MIC)
        }
        side = mine
        talk = WebTalk(id, ring == null, Step.CONNECTING)
        settle()
        keep(true)
        val line = mine.line
        line.said = { if (side === mine) heard(mine, it) }
        line.sound = { if (side === mine && mine.on) mine.sound.play(it) }
        line.gone = { if (side === mine) leave(if (ring == null && !mine.on) "The connection dropped. The assistant still has the call." else "The connection dropped. They can leave a message.") }
        line.socket = connect(api.socketRequest("/api/calls/$id/talk?" + if (ring == null) "take=1" else "round=${ring.round}"), line)
    }

    /** He can't talk without a microphone, so say so. The ring or the assistant carries on. */
    fun cannot(id: String, ring: WebRing?, why: String) {
        if (ring != null) rings = rings.map { if (it.id == id) it.copy(why = why) else it }
        else if (!busy) talk = WebTalk(id, true, Step.OVER, why = "$why The assistant still has the call.")
    }

    private fun heard(mine: Side, m: JSONObject) {
        val id = talk?.id ?: return
        when (m.optString("event")) {
            "joined" -> {
                rings = rings.filter { it.id != id }
                mine.on = true
                talk = talk?.copy(step = Step.ON, began = now())
            }
            "ended" -> {
                rings = rings.filter { it.id != id }
                leave(m.text("why") ?: if (m.optString("how") == "failed") "The connection dropped. They can leave a message." else "They hung up.")
            }
        }
    }

    fun mute() {
        val mine = side ?: return
        mine.muted = !mine.muted
        talk = talk?.copy(muted = mine.muted)
    }

    fun useSpeaker(on: Boolean) { side?.sound?.useSpeaker(on) }

    /** Ends his side, if he's on a call. With [why], the screen stays to say so. */
    fun leave(why: String? = null) {
        side?.let {
            side = null
            it.on = false
            it.line.socket?.send("""{"event":"hangup"}""")
            it.line.socket?.close(1000, "done")
            it.sound.stop(false)
            keep(false)
        }
        talk = if (why == null) null else talk?.copy(step = Step.OVER, why = why)
        settle()
    }

    /** What the server said to "Can't talk now". */
    fun passed(ring: WebRing, reply: Reply) {
        if (reply.ok) rings = rings.filter { it.id != ring.id } else cannot(ring.id, ring, reply.error)
        if (reply.ok && !busy) talk = null
        settle()
    }

    /** His end of a call. */
    private inner class Side(val sound: CallSound) {
        val line = Line()
        @Volatile var on = false
        @Volatile var muted = false

        // Muted sends silence, so the server knows he's still here. On a slow connection, sound is skipped, not saved up.
        fun hear(pcm: ByteArray) {
            val to = line.socket ?: return
            if (on && to.queueSize() < BEHIND) to.send((if (muted) ByteArray(pcm.size) else pcm).toByteString())
        }
    }

    /** A connection whose news arrives on the main thread. */
    private inner class Line : WebSocketListener() {
        @Volatile var socket: WebSocket? = null
        var opened = {}
        var said: (JSONObject) -> Unit = {}
        var sound: (ByteArray) -> Unit = {}
        var gone = {}
        override fun onOpen(webSocket: WebSocket, response: Response) = later(0) { opened() }
        override fun onMessage(webSocket: WebSocket, text: String) {
            val m = try { JSONObject(text) } catch (e: JSONException) { return } // "pong"
            later(0) { said(m) }
        }
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) = later(0) { sound(bytes.toByteArray()) }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            later(0) { gone() }
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = later(0) { gone() }
    }

    companion object {
        private var one: WebCalls? = null

        /** The app's only one. It outlives a turned screen, which starts the activity over. Main thread only. */
        fun of(context: Context): WebCalls = one ?: context.applicationContext.let { app ->
            val main = Handler(Looper.getMainLooper())
            // The sign-in goes to this server and nowhere else. A dead connection is noticed within 20 seconds.
            val http = OkHttpClient.Builder().followRedirects(false).pingInterval(10, TimeUnit.SECONDS).build()
            WebCalls(
                Api(PhoneJar(app)), { PhoneCallSound(app, it) }, PhoneBell(app), { OnCall.keep(app, it) },
                http::newWebSocket, { wait, run -> main.postDelayed(run, wait) },
            ).also { one = it }
        }
    }
}
