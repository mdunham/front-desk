package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BUILT_IN = """{"greetingOpen":"Hello.","greetingClose":"How can I help?","facts":[],"questions":[]}"""

private fun formWith(data: String) = formOf(JSONObject(data), JSONObject(BUILT_IN))

class RulesTest {
    @Test fun aSavedRuleGoesBackAsItCame() {
        val saved = """{"name":"Mom","off":true,"who":{"numbers":["+16205550123","+445550123456"]},"when":{"days":[1,2],"from":"18:00","to":"08:00"},
            "then":{"urgent":true,"topic":3,"minutes":4,"voice":"achird","pauseMs":900,"own":"Be brief.","facts":[{"title":"A","text":"B"}],"questions":["Why?"],
            "accept":{"key":"1","words":"to accept","perDay":2,"perMonth":9}}}"""
        val rule = ruleOf(JSONObject(saved))
        assertEquals("(620) 555-0123\n+445550123456", rule.numbers)
        assertNull(rule.problem)
        val out = rule.toJson()
        assertEquals("""["(620) 555-0123","+445550123456"]""", out.getJSONObject("who").getJSONArray("numbers").toString()) // the server tidies these
        assertEquals("""["days","from","to"]""", out.getJSONObject("when").keys().asSequence().sorted().map { "\"$it\"" }.joinToString(",", "[", "]"))
        assertEquals(JSONObject(saved).getJSONObject("then").keys().asSequence().toSet(), out.getJSONObject("then").keys().asSequence().toSet())
        assertTrue(out.getBoolean("off"))
    }

    @Test fun onlyWhatApplesToThePickedCallerIsSent() {
        val rule = Rule(name = "New", who = "first", numbers = "620 555 0100", accepts = true, answer = "ring", timed = true).toJson()
        assertEquals("first", rule.getJSONObject("who").getString("kind"))
        assertFalse(rule.getJSONObject("then").has("accept"))
        assertEquals("ring", rule.getJSONObject("then").getString("answer"))
        assertFalse(rule.has("when")) // every day with no hours is always
        val collect = Rule(name = "C", numbers = "620 555 0100", accepts = true, answer = "voicemail", words = "to accept").toJson().getJSONObject("then")
        assertFalse(collect.has("answer"))
    }

    @Test fun namesWhatIsMissing() {
        assertEquals("A rule: give it a name.", Rule().problem)
        assertEquals("\"Mom\": add at least one number.", Rule(name = "Mom").problem)
        assertEquals("\"Mom\": fill in both times, or neither.", Rule(name = "Mom", who = "first", timed = true, from = "09:00").problem)
        assertEquals("\"Mom\": type words the recording says, such as \"to accept\".", Rule(name = "Mom", numbers = "1", accepts = true).problem)
        assertEquals("Each group needs a name and at least one number.", formWith("{}").copy(groups = listOf(Group("Suppliers", ""))).problem)
    }

    @Test fun aRenamedGroupTakesItsRulesAndNoRulesMeansNoList() {
        val form = formWith("""{"groups":[{"name":"Old","numbers":["+16205550100"]}],"rules":[{"name":"R","who":{"group":"Old"},"then":{}}]}""")
        assertEquals("New", form.renameGroup(0, "New").rules[0].group)
        val none = form.copy(rules = emptyList(), groups = emptyList()).toData()
        assertFalse(none.has("rules") || none.has("groups"))
    }

    @Test fun aFilledInRuleForNumbersGoesFirst() {
        val form = formWith("{}").copy(rules = listOf(Rule(name = "Everyone", who = "first")))
        assertEquals("Mom", form.addFilled(Rule(name = "Mom", numbers = "620 555 0100")).rules.first().name)
        assertEquals("Night", form.addFilled(Rule(name = "Night", who = "returning")).rules.last().name)
    }
}
