package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class SearchAlertsTest {
    @Test fun readsSearchResultsAsTheWebLabelsThem() {
        val hits = hitsOf("setup", JSONObject("""{"more":false,"results":[
            {"id":"CA1","conversation":"p1","number":"+16205550163","name":"Denise Harlan","at":5,"source":"line","who":"Assistant","text":"Setup is free.","marks":[[0,5]],"topics":["Phones"]},
            {"id":"SM1","conversation":"p2","number":"+16205550118","name":null,"at":4,"source":"number","who":null,"text":"+16205550118","marks":[[8,12]],"topics":[]}]}"""))
        assertEquals(Hit("CA1", "p1", "Denise Harlan", 5, "Assistant said", true, "Setup is free.", listOf(0 until 5), "Phones"), hits.list[0])
        assertEquals(Hit("SM1", "p2", "(620) 555-0118", 4, "Phone number", false, "(620) 555-0118", emptyList(), ""), hits.list[1])
        assertEquals("2 calls", hits.count)
        assertEquals("Nothing found.", hitsOf("x", JSONObject("""{"results":[]}""")).count)
    }

    private fun row(id: String, at: Long, tone: Tone = Tone.ASSISTANT) = Row(id, "Caller", "C", at, null, "", tone, true, false)
    private val since = 10_000_000L

    @Test fun announcesEachNewMessageOnce() {
        val first = listOf(row("p1", since + 1))
        assertEquals(first, news(first, emptyList(), since))
        val seen = noted(emptyList(), first)
        assertEquals(emptyList<Row>(), news(first, seen, since))
        // The same caller again, and someone whose call started earlier but ended later.
        val later = listOf(row("p1", since + 9), row("p2", since))
        assertEquals(later, news(later, seen, since))
    }

    @Test fun staysQuietAboutOldRequestsAndCallsHeTook() {
        assertEquals(emptyList<Row>(), news(listOf(row("p1", since - 3_600_000), row("p2", since + 1, Tone.OWNER)), emptyList(), since))
    }

    @Test fun keepsOnlyTheLatestFiveHundred() {
        val seen = noted(emptyList(), (1..600).map { row("p$it", it.toLong()) })
        assertEquals(500 to "p101@101", seen.size to seen.first())
    }
}
