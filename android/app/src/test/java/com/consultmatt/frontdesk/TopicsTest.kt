package com.consultmatt.frontdesk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

private const val BUILT_IN = """{"greetingOpen":"Hello.","greetingClose":"How can I help?","facts":[],"questions":[]}"""

class TopicsTest {
    @Test fun topicNotesGoWithTheDraftAndEmptyOnesAreDropped() {
        val form = formOf(JSONObject("""{"topicNotes":{"3":{"facts":[{"title":"Price","text":"Ask."}]},"9":{"questions":["How many?"]}}}"""), JSONObject(BUILT_IN))
        assertEquals(setOf("3", "9"), form.toData().getJSONObject("topicNotes").keys().asSequence().toSet())
        val emptied = form.copy(notes = form.notes + (3 to TopicNotes(listOf(Fact(" ", "")))) - 9)
        assertFalse(emptied.toData().has("topicNotes"))
        assertEquals("Each fact needs a name and what it says.", form.copy(notes = mapOf(3 to TopicNotes(listOf(Fact("Price", ""))))).problem)
    }

    @Test fun showsWhatATestSaid() {
        val tested = testedOf(JSONObject("""{"rule":null,"greeting":null,"notes":["Your cell rings first."],"runs":[{"question":"Q","answer":"A","action":"message"}]}"""))
        assertEquals("No rule applies. Your cell rings first.", tested.about)
        assertNull(tested.greeting)
        assertEquals("Then it would save a message.", tested.runs[0].then)
    }

    @Test fun aFixStartsFromTheSuggestionOrTheFactAsItIs() {
        val found = foundOf(JSONObject("""{"facts":[{"key":"all:0","where":"","title":"Hours","text":"Old."},{"key":"rule:0:0","where":"Rule: Mom","title":"Price","text":"Ten."}],
            "right":"Open Sundays.","pick":"all:0","title":"Hours","text":"New.","conflicts":[{"key":"rule:0:0","why":"Says closed."}],"checked":true}"""))
        assertEquals("Hours" to "New.", found.startFor("all:0"))
        assertEquals("Price" to "Ten.", found.startFor("rule:0:0"))
        assertEquals("" to "Open Sundays.", found.startFor("new"))
        assertEquals("Price (Rule: Mom)", found.facts[1].label)
        assertEquals("Old.", fixBody("all:0", found.facts[0], "Hours", "New.").getJSONObject("was").getString("text"))
        assertFalse(fixBody("new", null, "A", "B").has("was"))
    }
}
