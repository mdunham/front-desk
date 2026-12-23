package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class WhoTest {
    private val body = JSONObject(
        """{"settings":{"answer":"only","ringSeconds":24,"off":false,"favoritesRing":true,"favorites":["+16205550114"],
        "work":{"on":true,"days":[1,2],"from":"06:00","to":"14:00"}},"choices":{"ringSeconds":[18,24]}}""",
    )

    @Test
    fun readsWhoAnswers() {
        val who = whoOf(body)!!
        assertEquals(listOf("only", "24", "06:00", "14:00"), listOf(who.answer, "${who.seconds}", who.from, who.to))
        assertEquals(setOf(1, 2), who.days)
        assertEquals(listOf("+16205550114"), who.favorites)
    }

    @Test
    fun anOlderServerIsNotACrash() {
        assertEquals(null, whoOf(JSONObject("""{"settings":{"off":false},"choices":{}}""")))
    }

    @Test
    fun changesOnePartOfTheHoursAndKeepsTheRest() {
        val sent = whoOf(body)!!.hours(days = setOf(5, 0))
        assertEquals("[0,5]", sent.getJSONArray("days").toString())
        assertEquals("06:00", sent.getString("from"))
        assertEquals(true, sent.getBoolean("on"))
    }
}
