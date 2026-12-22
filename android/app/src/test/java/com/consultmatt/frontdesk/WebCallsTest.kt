package com.consultmatt.frontdesk

import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val ID = "CA00000000000000000000000000000001"

class WebCallsTest {
    private class Wire(val asked: Request, val news: WebSocketListener) : WebSocket {
        val sent = mutableListOf<String>()
        val sound = mutableListOf<ByteArray>()
        var closed = false
        var waiting = 0L
        override fun send(text: String) = sent.add(text)
        override fun send(bytes: ByteString) = sound.add(bytes.toByteArray())
        override fun close(code: Int, reason: String?) = true.also { closed = true }
        override fun cancel() {}
        override fun queueSize() = waiting
        override fun request() = asked
        fun says(m: String) = news.onMessage(this, m)
        fun drops() = news.onFailure(this, Exception(), null)
    }
    private class Ears(val works: Boolean) : CallSound {
        lateinit var mic: (ByteArray) -> Unit
        val played = mutableListOf<ByteArray>()
        var stopped = false
        override fun listen(send: (ByteArray) -> Unit) = works.also { mic = send }
        override fun play(pcm: ByteArray) { played += pcm }
        override fun hush() {}
        override fun stop(finish: Boolean) { stopped = true }
        override fun useSpeaker(on: Boolean) {}
    }

    private val wires = mutableListOf<Wire>()
    private val timers = mutableListOf<Pair<Long, () -> Unit>>()
    private var clock = 0L
    private var micWorks = true
    private var ringing = false
    private var kept = false
    private lateinit var ears: Ears
    private val jar = object : Jar {
        override fun get(name: String) = if (name == SESSION) "s" else null
        override fun put(name: String, value: String, seconds: Long) {}
    }
    private val web = WebCalls(
        Api(jar, "https://example.test"), { Ears(micWorks).also { ears = it } },
        object : Bell { override fun start() { ringing = true }; override fun stop() { ringing = false } }, { kept = it },
        { request, news -> Wire(request, news).also { wires += it } }, { wait, run -> if (wait == 0L) run() else timers += clock + wait to run }, { clock },
    )
    private fun pass(ms: Long) {
        val end = clock + ms
        while (true) {
            val next = timers.filter { it.first <= end }.minByOrNull { it.first } ?: break
            timers -= next
            clock = next.first
            next.second()
        }
        clock = end
    }
    private fun ring() {
        web.standBy()
        wires[0].says("""{"event":"ring","id":"$ID","round":3,"secs":18}""")
    }

    @Test fun waitsWithTheSignInWhileTheAppIsOpenAndComesBackAfterADrop() {
        web.standBy(); web.standBy()
        assertEquals("https://example.test/api/screen" to "$SESSION=s", wires.single().asked.let { it.url.toString() to it.header("Cookie") })
        assertEquals("https://example.test", wires[0].asked.header("Origin"))
        wires[0].news.onOpen(wires[0], okhttp3.Response.Builder().request(wires[0].asked).protocol(okhttp3.Protocol.HTTP_1_1).code(101).message("").build())
        wires[0].says("pong")
        pass(50_000)
        assertEquals(listOf("ping", "ping", "ping"), wires[0].sent)
        wires[0].drops(); pass(2_000)
        assertEquals(2, wires.size)
        web.standDown()
        assertTrue(wires[1].closed)
        wires[1].drops(); pass(100_000)
        assertEquals(2, wires.size)
    }

    @Test fun answersARingAndTheyHearEachOther() {
        ring()
        assertTrue(ringing)
        web.answer(web.ring!!)
        assertFalse(ringing)
        assertTrue(kept)
        assertEquals("https://example.test/api/calls/$ID/talk?round=3", wires[1].asked.url.toString())
        ears.mic(byteArrayOf(1, 2))
        assertEquals("nothing is sent before he's on", 0, wires[1].sound.size)
        wires[1].says("""{"event":"joined"}""")
        ears.mic(byteArrayOf(1, 2))
        web.mute(); ears.mic(byteArrayOf(3, 4))
        assertEquals("muted sends silence", listOf(listOf<Byte>(1, 2), listOf<Byte>(0, 0)), wires[1].sound.map { it.toList() })
        web.mute(); wires[1].waiting = 40_000; ears.mic(byteArrayOf(5, 6))
        assertEquals("a slow connection skips sound", 2, wires[1].sound.size)
        wires[1].news.onMessage(wires[1], byteArrayOf(9, 9).toByteString())
        assertEquals(1, ears.played.size)
        web.standDown() // another app: the call goes on
        assertEquals(Step.ON, web.talk?.step)
        wires[1].says("""{"event":"ended","how":"done"}""")
        assertEquals("They hung up.", web.talk?.why)
        assertTrue(ears.stopped && wires[1].closed && !kept)
    }

    @Test fun anotherDeviceOrNobodyAnswering() {
        ring()
        wires[0].says("""{"event":"stop","id":"$ID","why":"Answered on another device."}""")
        assertNull(web.ring)
        assertEquals("Answered on another device.", web.talk?.why)
        wires[0].says("""{"event":"ring","id":"$ID","round":4,"secs":18}""")
        assertTrue(ringing)
        pass(21_000)
        assertNull(web.ring)
        assertFalse(ringing)
    }

    @Test fun aRingOutlastsPuttingTheAppAwayButMakesNoSound() {
        ring()
        web.standDown()
        assertFalse(ringing || wires[0].closed)
        web.standBy()
        assertTrue(ringing && web.ring?.round == 3)
        web.standDown(); pass(21_000)
        assertTrue(wires[0].closed)
    }

    @Test fun withoutAMicrophoneTheCallStaysWhereItIs() {
        micWorks = false
        ring()
        web.answer(web.ring!!)
        assertEquals(1, wires.size)
        assertTrue(web.ring!!.why!!.contains("microphone"))
        web.passed(web.ring!!, Reply(200, JSONObject()))
        web.take(ID)
        assertTrue(web.talk!!.why.endsWith("The assistant still has the call.") && !kept && ears.stopped)
    }

    @Test fun takesACallFromTheAssistant() {
        web.standBy()
        web.take(ID); web.take(ID)
        assertEquals("https://example.test/api/calls/$ID/talk?take=1", wires[1].asked.url.toString())
        assertEquals(2, wires.size)
        assertEquals("The assistant is telling them you're joining.", webSays(web.ring, web.talk))
        wires[0].says("""{"event":"ring","id":"CA2","round":1,"secs":18}""")
        assertNull("a second visitor waits", web.ring)
        wires[1].drops()
        assertEquals("The connection dropped. The assistant still has the call.", web.talk?.why)
        assertEquals("CA2", web.ring?.id)
        web.take(ID)
        wires[2].says("""{"event":"joined"}""")
        web.leave()
        assertEquals(listOf("""{"event":"hangup"}"""), wires[2].sent)
        assertNull(web.talk)
    }

    @Test fun signingOutEndsEverything() {
        ring()
        web.answer(web.ring!!)
        wires[1].says("""{"event":"joined"}""")
        web.signOut()
        assertTrue(wires.all { it.closed } && ears.stopped && web.talk == null && !kept)
    }

    @Test fun namesWhatCameFromTheWebsite() {
        fun words(more: String) = outcome(JSONObject("""{"web":true,$more}""")).first
        assertEquals("Website chat", words(""""chat":true,"outcome":"assistant""""))
        assertEquals("Website chat, message taken", words(""""chat":true,"tookMessage":true,"outcome":"assistant""""))
        assertEquals("Website message", words(""""tookMessage":true,"outcome":"missed""""))
        assertEquals("You talked, 2 min", words(""""outcome":"owner","ownerSeconds":120"""))
        assertEquals("Website visitor", phone("web:0123456789ab"))
        val call = heardLive(emptyList(), JSONObject("""{"calls":[{"id":"$ID","from":"web:0123456789ab","name":null}]}"""), emptySet(), 0).single()
        assertEquals(listOf("Website visitor", "Visitor", true), listOf(call.who, call.caller, call.web))
    }
}
