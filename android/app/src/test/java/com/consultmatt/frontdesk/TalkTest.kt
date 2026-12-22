package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private fun Talk.after(vararg messages: String) = messages.fold(this) { talk, m -> talk.heard(JSONObject(m)) }

class TalkTest {
    @Test fun wordsFromOneSpeakerJoinUntilSomethingElseHappens() {
        val talk = Talk(running = true).after(
            """{"about":"No rule applies.","seconds":180}""", """{"ready":true}""", """{"who":"Assistant","text":"Hi, "}""",
            """{"who":"Assistant","text":"there."}""", """{"who":"You","text":"Hello"}""", """{"did":"It would ring you now."}""", """{"who":"You","text":"Thanks"}""",
        )
        assertEquals(listOf("No rule applies.", "Hi, there.", "Hello", "It would ring you now.", "Thanks"), talk.lines.map { it.text })
        assertTrue(talk.running)
    }

    @Test fun saysWhyItEnded() {
        val ended = Talk(running = true).after("""{"ended":"time"}""")
        assertFalse(ended.running)
        assertEquals("Time's up.", ended.state)
        assertEquals("That's enough talk tests for today.", Talk(running = true).after("""{"error":"That's enough talk tests for today."}""").error)
    }

    @Test fun asksForTheDraftOnScreenWithTheSignInAndOrigin() {
        val jar = object : Jar {
            override fun get(name: String) = if (name == SESSION) "s" else null
            override fun put(name: String, value: String, seconds: Long) {}
        }
        val request = Api(jar, "https://example.test").talkRequest()
        assertEquals("https://example.test", request.header("Origin"))
        assertEquals("$SESSION=s", request.header("Cookie"))
        assertTrue(JSONObject(talkAbout(null, "", -1, "12:00")).isNull("draft"))
        assertEquals(2, JSONObject(talkAbout(5, "", 2, "09:00")).getJSONObject("when").getInt("day"))
    }
}
