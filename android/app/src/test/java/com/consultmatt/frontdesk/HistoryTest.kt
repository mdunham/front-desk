package com.consultmatt.frontdesk

import java.time.ZoneId
import java.util.Locale
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

private const val NOW = 1_798_000_000_000 // Dec 22, 2026, 10:26 PM Central
private const val DAY = 86_400_000L

class HistoryTest {
    private val central = ZoneId.of("America/Chicago")

    @Test fun readsOnePersonsHistory() {
        val thread = historyOf(JSONObject("""{"number":"+16205550163","name":"Denise Harlan","company":null,"optedOut":false,"nextThree":9,"calls":[
            {"id":"CA1","at":1,"outcome":"voicemail","transcript":false,"remindAt":null,"topics":[],"messages":[{"id":"CA1:voicemail","kind":"voicemail","seconds":32,"done":true,"answers":[]}]},
            {"id":"CA2","at":2,"outcome":"assistant","assistantSeconds":130,"transcript":true,"remindAt":7,"topics":[{"id":1,"name":"Phones","by":"assistant"}],
             "messages":[{"id":"CA2:1","kind":"message","name":"Denise Harlan","company":"Harlan Roofing","callback":"620-555-0163","reason":"Call after 3.","bestTime":null,"urgent":true,"done":false,"answers":[{"question":"Town?","answer":"Salina"}]}]}]}"""))
        assertEquals("Denise Harlan" to "(620) 555-0163", thread.who to thread.number)
        assertEquals("Harlan Roofing", thread.company)
        assertEquals("Voicemail, 32 sec", thread.calls[0].words)
        val call = thread.calls[1]
        assertEquals("Assistant took a message, 2 min" to Tone.ASSISTANT, call.words to call.tone)
        assertEquals(Message("CA2:1", "message", "Denise Harlan", "620-555-0163", "Harlan Roofing", "Call after 3.", null, listOf("Town?" to "Salina"), 0, false, true), call.messages[0])
        assertEquals(listOf(true, 7L, listOf("Phones")), listOf(call.transcript, call.remindAt, call.topics))
    }

    @Test fun readsOneCallWithWhatWasSaid() {
        val thread = historyOf(JSONObject("""{"number":"anonymous","name":null,"nextThree":9,
            "call":{"id":"CA2","at":2,"outcome":"assistant","transcript":true,"remindAt":null,"topics":[],"messages":[]},
            "lines":[{"who":"Caller","text":"Hi."},{"who":"Assistant","text":"Hello."}]}"""))
        assertEquals("Number withheld", thread.who)
        assertEquals(listOf(Said("Caller", "Hi."), Said("Assistant", "Hello.")), thread.lines)
        assertEquals(listOf("CA2"), thread.calls.map { it.id })
    }

    @Test fun putsOpenRequestsFirstThenEachDay() {
        fun call(id: String, at: Long, open: Boolean) =
            Call(id, at, "", Tone.PLAIN, listOf(Message(id, "message", null, null, null, null, null, emptyList(), 0, !open, false)), false, null, false, emptyList())
        val calls = listOf(call("old open", NOW - 9 * DAY, true), call("a", NOW - DAY - 60_000, false), call("b", NOW - DAY, false), call("new open", NOW - 60_000, true), call("c", NOW, false))
        assertEquals(
            listOf("Needs you" to listOf("new open", "old open"), "Yesterday" to listOf("a", "b"), "Today" to listOf("c")),
            timeline(calls, NOW, central, Locale.US).map { (day, list) -> day to list.map { it.id } },
        )
    }

    @Test fun namesTheReminderDayInCentralTime() {
        assertEquals("today at 3 PM Central", threeOn(NOW - 3_600_000, NOW))
        assertEquals("tomorrow at 3 PM Central", threeOn(NOW + DAY, NOW))
        assertEquals("Dec 24 at 3 PM Central", threeOn(NOW + 2 * DAY, NOW))
    }
}
