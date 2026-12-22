package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TextsTest {
    private fun said(status: Int, body: String) = Reply(status, JSONObject(body))
    private fun typed(words: String) = Texts().apply { write("p1", words) }

    @Test fun oneTapSendsOnceAndEmptiesTheBox() {
        val texts = typed(" On my way ")
        val (_, body) = texts.start("p1")!!
        assertEquals("On my way", body)
        assertNull(texts.start("p1")) // a second tap while it's on its way
        assertNull(texts.answered("p1", body, said(200, """{"state":"sending"}""")))
        assertEquals("" to false, texts["p1"] to texts.isSending("p1"))
        assertNull(texts.start("p1"))
    }

    @Test fun sendingAgainAfterNoAnswerIsTheSameText() {
        val texts = typed("On my way")
        val (id, body) = texts.start("p1")!!
        assertEquals("No signal. Pressing Send again won't text twice.", texts.answered("p1", body, said(0, """{"error":"No signal."}""")))
        texts.write("p1", "On my way!")
        texts.write("p1", "On my way ")
        assertEquals(id, texts.start("p1")!!.first)
        texts.answered("p1", body, said(409, """{"error":"They opted out of texts."}"""))
        texts.write("p1", "Something else")
        assertNotEquals(id, texts.start("p1")!!.first)
    }

    @Test fun aTextThatFailedKeepsItsWordsAndTheNextPressIsANewTry() {
        val texts = typed("On my way")
        val (id, body) = texts.start("p1")!!
        assertNull(texts.answered("p1", body, said(200, """{"state":"failed","error":30034}""")))
        assertEquals("On my way", texts["p1"])
        assertNotEquals(id, texts.start("p1")!!.first)
    }

    @Test fun wordsTypedWhileSendingStayAndSigningOutForgetsThem() {
        val texts = typed("On my way")
        val body = texts.start("p1")!!.second
        texts.write("p1", "On my way. Also")
        texts.write("p2", "For someone else")
        texts.answered("p1", body, said(200, """{"state":"sent"}"""))
        assertEquals("On my way. Also" to "For someone else", texts["p1"] to texts["p2"])
        val more = texts.start("p1")!!.second
        texts.forget()
        texts.answered("p1", more, said(200, """{"state":"failed"}"""))
        assertEquals("", texts["p1"])
    }

    @Test fun neverCutsAnEmojiInHalf() {
        val texts = typed("a".repeat(479) + "\uD83D\uDE00")
        assertEquals(479, texts["p1"].length)
        texts.write("p1", "a".repeat(600))
        assertEquals(480, texts["p1"].length)
    }

    @Test fun readsSentTextsAndWhetherTheBoxShows() {
        val sent = """[{"id":"a","body":"Hi","state":"delivered","error":null,"at":5},{"id":"b","body":"Yo","state":"failed","error":21610,"at":6},{"id":"c","body":"Hm","state":"unknown","error":null,"at":7}]"""
        val call = """{"id":"CA1","at":6,"outcome":"owner","topics":[],"messages":[]}"""
        val thread = historyOf(JSONObject("""{"number":"+16205550163","nextThree":9,"calls":[$call],"sent":$sent,"canText":true}"""))
        assertEquals(SentText("a", 5, "Hi", "Delivered", false), thread.sent[0])
        assertEquals("Not sent. They opted out of texts." to true, thread.sent[1].state to thread.sent[1].failed)
        assertEquals("Not sure it went. Check before sending it again.", thread.sent[2].state)
        assertEquals(true, thread.canText)
        assertEquals(listOf("a", "CA1", "b", "c"), timeline(thread.calls + thread.sent).single().second.map { it.id })
        // An older server says nothing about texts he sent.
        assertEquals(emptyList<SentText>() to false, historyOf(JSONObject("""{"number":"+16205550163","nextThree":9,"calls":[$call]}""")).let { it.sent to it.canText })
    }

    @Test fun searchSaysWhoSentAText() {
        fun where(who: String) = hitsOf("hi", JSONObject("""{"results":[{"id":"a","conversation":"p1","number":"+16205550163","at":5,"source":"text","who":$who,"text":"Hi"}]}""")).list[0].where
        assertEquals("You texted" to "Text", where("\"Matthew\"") to where("null"))
    }
}
