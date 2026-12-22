package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class LiveTest {
    private val on = JSONObject("""{"calls":[{"id":"CA1","seconds":84,"from":"+16205550163","name":null,"lines":[{"who":"Assistant","text":"Hi."}]}]}""")
    private val none = JSONObject("""{"calls":[]}""")

    @Test fun readsACallInProgress() {
        val call = heardLive(emptyList(), on, emptySet(), 100_000).single()
        assertEquals("(620) 555-0163" to "Caller", call.who to call.caller)
        assertEquals(listOf(Said("Assistant", "Hi.")), call.lines)
        assertEquals("1:24", elapsed(call, 100_000))
    }

    @Test fun keepsWhatItHadWhenTheServerCannotAskTheCall() {
        val before = heardLive(emptyList(), on, emptySet(), 100_000)
        assertEquals(before, heardLive(before, JSONObject("""{"calls":[{"id":"CA1","unsure":true}]}"""), emptySet(), 102_000))
    }

    @Test fun aFinishedCallStaysUnlessItWasHidden() {
        val before = heardLive(emptyList(), on, emptySet(), 100_000)
        val over = heardLive(before, none, emptySet(), 102_000)
        assertEquals("1:26", elapsed(over.single(), 500_000))
        assertEquals(over, heardLive(over, none, emptySet(), 108_000))
        assertEquals(emptyList<OnAir>(), heardLive(before, none, setOf("CA1"), 102_000))
    }

    @Test fun aCallYouAreOnCanBeHandedOffAndGoesWhenItEnds() {
        val yours = JSONObject("""{"calls":[],"yours":[{"id":"CA2","seconds":5,"from":"+16205550163","name":"Joe"}]}""")
        val before = heardLive(emptyList(), yours, emptySet(), 100_000)
        assertEquals(true, before.single().mine)
        assertEquals("It takes a message for you, and your phone hangs up.", liveNote(before.single(), false, null))
        assertEquals(emptyList<OnAir>(), heardLive(before, none, emptySet(), 102_000))
    }

    @Test fun saysYourCellIsRingingAndWhyItWasRefused() {
        val call = heardLive(emptyList(), on, emptySet(), 100_000).single()
        assertEquals("No room.", liveNote(call, false, "No room."))
        val ringing = heardLive(emptyList(), JSONObject("""{"calls":[{"id":"CA1","ringing":true}]}"""), emptySet(), 100_000).single()
        assertEquals("Ringing your cell. Answer and press 1. The assistant stays on until you do.", liveNote(ringing, false, null))
        assertEquals("The call is in your inbox.", liveNote(ringing.copy(ended = 1), false, null))
    }
}
