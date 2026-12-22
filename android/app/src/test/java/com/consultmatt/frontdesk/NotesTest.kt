package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NotesTest {
    private val reply = JSONObject("""{"calls":[],"ended":[{"id":"CA1","conversation":"p1","from":"+16205550163","name":"Denise Harlan","seconds":240,"requests":[
        {"id":"CA0:0","call":"CA0","kind":"message","reason":"Call after 3.","remindAt":null},{"id":"CA0:voicemail","call":"CA0","kind":"voicemail","reason":null,"remindAt":9}]}]}""")
    private val none = JSONObject("""{"calls":[],"ended":[]}""")

    @Test fun readsACallThatJustEnded() {
        val call = endedCalls(emptyList(), reply, Notes()).single()
        assertEquals(listOf("Denise Harlan", "You talked, 4 min", "p1"), listOf(call.who, call.words, call.conversation))
        assertEquals(listOf(Request("CA0:0", "CA0", "message", "Call after 3.", null), Request("CA0:voicemail", "CA0", "voicemail", "Left a voicemail", 9)), call.requests)
        reply.getJSONArray("ended").getJSONObject(0).put("outgoing", true)
        assertEquals("You called, 4 min", endedCalls(emptyList(), reply, Notes()).single().words)
    }

    @Test fun aStartedNoteKeepsItsCallOnScreen() {
        val notes = Notes()
        val before = endedCalls(emptyList(), reply, notes)
        assertEquals(before, endedCalls(before, JSONObject("""{"calls":[]}"""), notes)) // the server couldn't say
        assertEquals(emptyList<Ended>(), endedCalls(before, none, notes))
        notes.write("CA1", NoteDraft(null, "Demo"))
        assertEquals(before, endedCalls(before, none, notes))
    }

    @Test fun nothingTypedIsLostWhileSaving() {
        val notes = Notes()
        val sent = NoteDraft(null, "Demo")
        notes.write("CA1", sent)
        assertEquals("offline", notes.answered("CA1", sent, Reply(0, JSONObject("""{"error":"offline"}"""))))
        assertEquals(sent, notes["CA1"])
        assertEquals("Changed. It now says: Theirs", notes.answered("CA1", sent, Reply(409, JSONObject("""{"error":"Changed.","note":"Theirs"}"""))))
        assertEquals(NoteDraft("Theirs", "Demo"), notes["CA1"])
        notes.write("CA1", NoteDraft("Theirs", "Demo at 8")) // typed before the answer came
        assertNull(notes.answered("CA1", sent, Reply(200, JSONObject("""{"note":"Demo"}"""))))
        assertEquals(NoteDraft("Demo", "Demo at 8"), notes["CA1"])
        assertNull(notes.answered("CA1", notes["CA1"]!!, Reply(200, JSONObject("""{"note":"Demo at 8"}"""))))
        assertNull(notes["CA1"])
    }

    @Test fun readsANoteAndHidesTheButtonForAnOlderServer() {
        fun call(more: String) = historyOf(JSONObject("""{"number":"+16205550163","nextThree":9,"calls":[{"id":"CA1","at":1,"outcome":"owner"$more}]}""")).calls.single()
        assertEquals("Demo" to true, call(""","note":"Demo"""").let { it.note to it.canNote })
        assertEquals(null to true, call(""","note":null""").let { it.note to it.canNote })
        assertEquals(false, call("").canNote)
    }
}
