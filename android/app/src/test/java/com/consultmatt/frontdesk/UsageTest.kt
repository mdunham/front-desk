package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class UsageTest {
    @Test fun readsTheMetersInTheServersWords() {
        val meters = metersOf(JSONObject("""{"meters":[{"id":"twilio","name":"Twilio balance","figure":"$15.00 left","share":0.25,"note":"$5.00 used this month."},
            {"id":"voice","name":"Google voice, today","figure":"7 used","share":null,"note":"No daily limit entered."}],"limits":{"voice":null}}"""))
        assertEquals(Meter("Twilio balance", "$15.00 left", 0.25f, "$5.00 used this month."), meters[0])
        assertEquals(null, meters[1].share)
    }

    @Test fun anOlderServerIsExplained() {
        assertEquals(emptyList<Meter>(), metersOf(JSONObject("{}")))
        assertEquals("The server is older than the app, so it can't show this yet.", usageError(Reply(404, JSONObject("""{"error":"Not found."}"""))))
        assertEquals("Can't reach it.", usageError(Reply(0, JSONObject("""{"error":"Can't reach it."}"""))))
    }
}
