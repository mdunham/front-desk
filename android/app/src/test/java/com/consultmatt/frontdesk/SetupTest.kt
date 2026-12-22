package com.consultmatt.frontdesk

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.time.ZoneId
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BUILT_IN = """{"greetingOpen":"Hello.","greetingClose":"How can I help?","facts":[{"title":"Hours","text":"Weekdays."}],"questions":["One?","Two?"]}"""
private const val SCREEN = """{"voices":[{"id":"en-us-varo","name":"Laid back","about":"36"}],"voice":"en-us-varo","pauseMs":500,"automated":"I'm automated."}"""

private fun body(draft: String = "null", live: String = "null") =
    """{"builtIn":$BUILT_IN,"screen":$SCREEN,"topics":[],"draft":$draft,"live":$live,"past":[{"id":1,"createdAt":5,"publishedAt":0}]}"""

private fun version(id: Int, data: String) = """{"id":$id,"data":$data}"""

class SetupTest {
    private val seen = mutableListOf<Pair<String, String>>()
    private var answer: (String) -> Pair<Int, String> = { 200 to body() }
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { x ->
            val asked = "${x.requestMethod} ${x.requestURI}"
            seen += asked to x.requestBody.readBytes().decodeToString()
            val (status, out) = answer(asked)
            x.sendResponseHeaders(status, out.toByteArray().size.toLong())
            x.responseBody.use { it.write(out.toByteArray()) }
        }
        start()
    }
    private val jar = object : Jar {
        override fun get(name: String) = if (name == SESSION) "s" else null
        override fun put(name: String, value: String, seconds: Long) {}
    }
    private val api = Api(jar, "http://127.0.0.1:${server.address.port}")

    @After fun stop() = server.stop(0)

    private fun editing(text: String = body()) = Setup(JSONObject(text)).let { Editing(it, it.form()) }
    private fun Editing.typing(change: Form.() -> Form) = copy(form = form.change())

    @Test fun showsTheDraftThenWhatIsLiveThenTheBuiltInWords() {
        assertEquals("Hello.", editing().form.greetingOpen)
        val live = version(1, """{"greetingOpen":"Live."}""")
        assertEquals("Live.", editing(body(live = live)).form.greetingOpen)
        assertEquals("Draft.", editing(body(version(2, """{"greetingOpen":"Draft."}"""), live)).form.greetingOpen)
        assertFalse(editing().dirty)
    }

    @Test fun savingKeepsWhatThisScreenDoesNotShow() {
        val rules = """{"rules":[{"name":"Suppliers"}],"groups":[{"name":"g"}],"topicNotes":{"3":{"questions":["Which?"]}},"voice":"achird","own":"Old"}"""
        val data = editing(body(version(4, rules))).typing { copy(own = "  ", facts = facts + Fact(" ", ""), questions = listOf("Two?", " ", "One? ")) }.form.toData()
        assertEquals("Suppliers", data.getJSONArray("rules").getJSONObject(0).getString("name"))
        assertTrue(data.has("groups") && data.has("topicNotes"))
        assertEquals("achird", data.getString("voice"))
        assertFalse(data.has("own") || data.has("pauseMs") || data.has("tone"))
        assertEquals(1, data.getJSONArray("facts").length())
        assertEquals("""["Two?","One?"]""", data.getJSONArray("questions").toString())
    }

    @Test fun publishingSavesTheTypingFirstAndPublishesThatDraft() {
        answer = { if (it.startsWith("PUT")) 200 to body(version(7, """{"greetingOpen":"New."}""")) else 200 to body(live = version(7, """{"greetingOpen":"New."}""")) }
        val (done, error) = api.save(editing().typing { copy(greetingOpen = "New.") }, publish = true)
        assertEquals("", error)
        assertEquals(listOf("PUT /api/setup/draft", "POST /api/setup/publish"), seen.map { it.first })
        assertTrue(JSONObject(seen[0].second).isNull("base"))
        assertEquals(7, JSONObject(seen[1].second).getInt("draft"))
        assertFalse(done.dirty)
        assertNull(done.setup.draft)
    }

    @Test fun aRefusedSaveKeepsTheTypingAndPublishesNothing() {
        answer = { 409 to """{"error":"The draft changed somewhere else. Reload to see it."}""" }
        val typed = editing().typing { copy(greetingOpen = "Mine.") }
        val (after, error) = api.save(typed, publish = true)
        assertEquals("The draft changed somewhere else. Reload to see it.", error)
        assertEquals("Mine.", after.form.greetingOpen)
        assertTrue(after.dirty)
        assertEquals(1, seen.size)
    }

    @Test fun halfTypedRowsAreNotSent() {
        val (_, error) = api.save(editing().typing { copy(facts = listOf(Fact("Hours", ""))) }, publish = true)
        assertEquals("Each fact needs a name and what it says.", error)
        assertTrue(seen.isEmpty())
    }

    @Test fun newsFromTheServerNeverReplacesUnsavedTyping() {
        val typed = editing().typing { copy(greetingOpen = "Mine.") }
        val theirs = Setup(JSONObject(body(version(9, """{"greetingOpen":"Theirs."}"""))))
        assertEquals("Mine.", typed.heard(theirs).form.greetingOpen)
        assertNull(typed.heard(theirs).setup.draft) // so saving is refused, not laid over theirs
        assertEquals("Theirs.", editing().heard(theirs).form.greetingOpen)
        // A save whose answer got lost: the server has what was typed, so it's no longer unsaved.
        val landed = Setup(JSONObject(body(version(9, typed.form.toData().toString()))))
        assertFalse(typed.heard(landed).dirty)
    }

    @Test fun anOlderServerIsSaidSoInsteadOfCrashing() {
        // What GET /api/setup answered before the Assistant screen was added to the server.
        assertNull(setupOf(JSONObject("""{"builtIn":$BUILT_IN,"draft":null,"live":null,"past":[]}""")))
        assertEquals("Hello.", setupOf(JSONObject(body()))!!.form().greetingOpen)
    }

    @Test fun aServerWithTheFirstAssistantScreenIsSaidSoInsteadOfCrashing() {
        // The live server on Dec 22 (5.2): it has the screen, but no questions (5.3) or topics (5.7).
        val old = JSONObject(body()).apply { remove("topics"); getJSONObject("builtIn").remove("questions") }
        assertNull(setupOf(old)?.form())
        // Questions but no topics: saving would lose what that server doesn't know.
        assertNull(setupOf(JSONObject(body()).apply { remove("topics") }))
    }

    @Test fun namesAnEarlierVersion() {
        assertEquals("Built-in setup", published(0))
        assertEquals("Published Jan 1, 12:00 AM", published(1, ZoneId.of("UTC")))
    }
}
