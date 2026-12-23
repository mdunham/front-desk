package com.consultmatt.frontdesk

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.time.ZoneId
import java.util.Locale
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class MemoryJar : Jar {
    val kept = mutableMapOf<String, String>()
    override fun get(name: String) = kept[name]
    override fun put(name: String, value: String, seconds: Long) {
        if (value.isEmpty() || seconds <= 0) kept.remove(name) else kept[name] = value
    }
}

class ApiTest {
    private val seen = mutableListOf<String>()
    private var answer: (String) -> Triple<Int, String, List<String>> = { Triple(200, "{}", emptyList()) }
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { x ->
            val asked = "${x.requestMethod} ${x.requestURI}"
            seen += "$asked origin=${x.requestHeaders.getFirst("Origin")} cookie=${x.requestHeaders.getFirst("Cookie")} ${x.requestBody.readBytes().decodeToString()}"
            val (status, body, cookies) = answer(asked)
            cookies.forEach { x.responseHeaders.add("Set-Cookie", it) }
            x.sendResponseHeaders(status, body.toByteArray().size.toLong())
            x.responseBody.use { it.write(body.toByteArray()) }
        }
        start()
    }
    private val home = "http://127.0.0.1:${server.address.port}"
    private val jar = MemoryJar()
    private val api = Api(jar, home)

    @After fun stop() = server.stop(0)

    @Test fun signsInWithTheServersCookiesAndSendsThemBack() {
        answer = { Triple(200, "{}", listOf("$CODE=abc; Path=/; Max-Age=600; Secure; HttpOnly")) }
        assertTrue(api.sendCode().ok)
        assertTrue(api.codeSent)
        answer = { Triple(200, "{}", listOf("$SESSION=def; Path=/; Max-Age=7776000; Secure", "$CODE=; Path=/; Max-Age=0")) }
        api.enterCode("1234 5678")
        assertEquals("POST /api/session origin=$home cookie=$CODE=abc {\"code\":\"1234 5678\"}", seen.last())
        assertTrue(api.signedIn)
        assertFalse(api.codeSent)
        api.setLineOff(true)
        assertTrue(seen.last().startsWith("PUT /api/line origin=$home cookie=$SESSION=def "))
        assertEquals("off", JSONObject(seen.last().substringAfter("def ")).getString("name"))
    }

    @Test fun sendsATextWithItsId() {
        api.sendText("p1", "abc", "On my way")
        assertTrue(seen.last().startsWith("POST /api/conversations/p1/text origin=$home "))
        assertEquals("abc" to "On my way", JSONObject(seen.last().substring(seen.last().indexOf("{"))).let { it.getString("id") to it.getString("body") })
    }

    @Test fun forgetsASignInTheServerNoLongerAccepts() {
        jar.kept[SESSION] = "old"
        answer = { Triple(401, """{"error":"Sign in first."}""", emptyList()) }
        assertEquals("Sign in first.", api.inbox("all").error)
        assertFalse(api.signedIn)
    }

    @Test fun aLateRefusalLeavesANewerSignInAlone() {
        jar.kept[SESSION] = "old"
        answer = { jar.kept[SESSION] = "new"; Triple(401, "{}", emptyList()) }
        api.inbox("all")
        assertEquals("new", jar.kept[SESSION])
    }

    @Test fun signOutCancelsThisPhoneOnTheServer() {
        jar.kept[SESSION] = "mine"
        answer = {
            if (it.startsWith("GET")) Triple(200, """{"devices":[{"id":3,"thisOne":false},{"id":7,"thisOne":true}]}""", emptyList())
            else Triple(200, "{}", listOf("$SESSION=; Path=/; Max-Age=0"))
        }
        api.signOut()
        assertTrue(seen.last().startsWith("DELETE /api/devices/7 "))
        assertFalse(api.signedIn)
    }

    @Test fun saysSoWhenTheServerCantBeReachedAndStaysSignedIn() {
        jar.kept[SESSION] = "mine"
        server.stop(0)
        val reply = api.inbox("all")
        assertEquals(0, reply.status)
        assertEquals("Can't reach Front Desk. Check your connection.", reply.error)
        assertTrue(api.signedIn)
    }

    @Test fun asksForOneHistoryAndChangesItTheWayTheWebDoes() {
        jar.kept[SESSION] = "mine"
        api.search("roof")
        api.conversation("p3")
        api.call("CA1")
        api.setDone("CA1:2", true)
        api.setDone("CA1:2", false)
        api.remind("CA1", 1_798_059_600_000)
        api.cancelReminder("CA1")
        assertEquals(
            listOf("POST /api/search", "GET /api/conversations/p3", "GET /api/calls/CA1", "PUT /api/messages/CA1:2/done", "DELETE /api/messages/CA1:2/done", "PUT /api/calls/CA1/reminder", "DELETE /api/calls/CA1/reminder"),
            seen.map { it.substringBefore(" origin=") },
        )
        assertTrue(seen.all { "origin=$home cookie=$SESSION=mine" in it })
        assertTrue(seen[5].endsWith("""{"at":1798059600000}"""))
    }

    @Test fun readsTheInbox() {
        val inbox = inboxOf(JSONObject("""{"counts":{"needs":1,"missed":2},"lineOff":true,"conversations":[
            {"id":"p1","number":"+16205550163","name":"Denise Harlan","at":5,"outcome":"assistant","assistantSeconds":130,"tookMessage":true,"open":1,"urgent":true,"reason":"Call after 3.","collect":null},
            {"id":"p2","number":"anonymous","name":null,"at":4,"outcome":"missed","open":0,"urgent":false,"reason":null}]}"""))
        assertEquals(Row("p1", "Denise Harlan", "DH", 5, "Call after 3.", "Assistant took a message, 2 min", Tone.ASSISTANT, true, true), inbox.rows[0])
        assertEquals(Row("p2", "Number withheld", "?", 4, null, "Missed call", Tone.MISSED, false, false), inbox.rows[1])
        assertEquals(listOf(1, 2), listOf(inbox.needs, inbox.missed))
        assertEquals(true, inbox.lineOff)
        assertEquals("(620) 555-0118", phone("+16205550118"))
    }

    @Test fun namesEachKindOfCallAsTheWebDoes() {
        fun said(json: String) = outcome(JSONObject(json))
        assertEquals("You talked, 45 sec" to Tone.OWNER, said("""{"outcome":"owner","ownerSeconds":45}"""))
        assertEquals("Voicemail, 32 sec" to Tone.MISSED, said("""{"outcome":"voicemail","voicemailSeconds":32}"""))
        assertEquals("Blocked caller, voicemail, 32 sec" to Tone.PLAIN, said("""{"outcome":"voicemail","voicemailSeconds":32,"blocked":true}"""))
        assertEquals("Collect call, not accepted (limit used up)" to Tone.MISSED, said("""{"outcome":"assistant","collect":"limit"}"""))
        assertEquals("Just called" to Tone.PLAIN, said("""{"outcome":"missed","fresh":true}"""))
        assertEquals("You called, 4 min" to Tone.OWNER, said("""{"outcome":"owner","ownerSeconds":240,"outgoing":true}"""))
        assertEquals("You called, no answer" to Tone.PLAIN, said("""{"outcome":"missed","ownerSeconds":0,"outgoing":true}"""))
        assertEquals("You called" to Tone.PLAIN, said("""{"outcome":"missed","ownerSeconds":null,"outgoing":true}"""))
        assertEquals("Text" to Tone.PLAIN, said("""{"outcome":"text"}"""))
    }

    @Test fun readsTheLinesSwitchWhereTheServerPutsIt() {
        assertEquals(true, lineOff(JSONObject("""{"settings":{"off":true,"monthlyLimit":20},"number":null}""")))
    }

    @Test fun showsTheTimeTodayThenTheDay() {
        val zone = ZoneId.of("America/Chicago")
        val now = 1_798_000_000_000 // Dec 22, 2026, 10:26 PM Central
        assertEquals("10:26 PM", time(now, now, zone, Locale.US))
        assertEquals("Yesterday", time(now - 86_400_000, now, zone, Locale.US))
        assertEquals("Dec 20", time(now - 2 * 86_400_000, now, zone, Locale.US))
    }

    @Test fun oldInformationSaysWhenItIsFrom() {
        val now = 1_798_000_000_000
        assertEquals("No signal.", stale("No signal.", 0, now))
        assertEquals("No signal. Last updated ${time(now - 60_000, now)}.", stale("No signal.", now - 60_000, now))
    }
}
