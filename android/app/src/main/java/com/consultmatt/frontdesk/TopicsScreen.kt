package com.consultmatt.frontdesk

import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue

@Composable
fun Topics(editing: Editing, enabled: Boolean, type: (Form) -> Unit, save: (Int?, String, String, Boolean) -> Unit) {
    Text("Your products and services, so calls can be tagged. A name and how to recognize it save at once. Facts and questions go with the draft.", style = Small, color = Muted)
    for (topic in editing.setup.topics) key(topic.id) { TopicCard(editing.form, topic, enabled, type, save) }
    var adding by rememberSaveable { mutableStateOf(false) }
    // The new card goes once the server has added it to the list.
    var had by rememberSaveable { mutableIntStateOf(0) }
    if (adding && editing.setup.topics.size > had) adding = false
    if (adding) {
        TopicCard(editing.form, null, enabled, type, save)
        Small("Cancel new topic", enabled) { adding = false }
    } else Small("Add a topic", enabled) { had = editing.setup.topics.size; adding = true }
}

@Composable
private fun TopicCard(form: Form, topic: Topic?, enabled: Boolean, type: (Form) -> Unit, save: (Int?, String, String, Boolean) -> Unit) {
    var name by rememberSaveable(topic?.name) { mutableStateOf(topic?.name.orEmpty()) }
    var hint by rememberSaveable(topic?.hint) { mutableStateOf(topic?.hint.orEmpty()) }
    Card {
        Box("Topic name", name, 60, enabled) { name = it }
        Box("How to recognize it, such as: asks about missed calls", hint, 300, enabled) { hint = it }
        Row {
            Small(if (topic == null) "Add topic" else "Save name", enabled && name.isNotBlank()) { save(topic?.id, name, hint, topic?.retired == true) }
            if (topic != null) Small(if (topic.retired) "Bring back" else "Retire", enabled) { save(topic.id, name, hint, !topic.retired) }
        }
        if (topic == null) return@Card
        if (topic.retired) {
            Text("Retired. Old calls keep the tag.", style = Small, color = Muted)
            return@Card
        }
        val notes = form.notes[topic.id] ?: TopicNotes()
        fun set(next: TopicNotes) = type(form.copy(notes = form.notes + (topic.id to next)))
        Text("Facts for this topic", style = Strong)
        Facts(notes.facts, enabled) { set(notes.copy(facts = it)) }
        Text("Questions for this topic", style = Strong)
        Questions(notes.questions, enabled) { set(notes.copy(questions = it)) }
    }
}

@Composable
fun TypedTest(editing: Editing, enabled: Boolean, tested: Tested?, talk: @Composable (String, Int, String) -> Unit = { _, _, _ -> }, ask: (String, String, Int, String) -> Unit) {
    var words by rememberSaveable { mutableStateOf("") }
    var number by rememberSaveable { mutableStateOf("") }
    var day by rememberSaveable { mutableIntStateOf(-1) }
    var time by rememberSaveable { mutableStateOf("12:00") }
    Text("The draft answers, without a call or a saved message. A text model stands in for the voice, so a real call can word it differently. Unsaved changes are saved to the draft first. Tests have a daily limit.", style = Small, color = Muted)
    Box("What the caller says", words, 300, enabled) { words = it }
    Box("Calling from, or empty for withheld", number, 24, enabled) { number = it }
    Pick("Day", listOf(-1 to "Right now") + DAYS.mapIndexed { i, d -> i to d }, day, enabled) { day = it }
    if (day >= 0) Time("Time, Central", time, enabled) { time = it }
    Action("Test", enabled && words.isNotBlank()) { ask(words.trim(), number, day, time) }
    if (tested != null) Answers(tested)
    talk(number, day, time)
}

@Composable
private fun Answers(tested: Tested) {
    Text(tested.about, style = Small)
    tested.greeting?.let { Text("It greets them: $it", style = Small) }
    for (run in tested.runs) {
        Text(run.question, style = Strong, color = Muted)
        Card {
            Text("Assistant", style = Strong, color = Blue)
            Text(run.answer, style = Body)
            run.then?.let { Text(it, style = Small, color = Blue) }
        }
    }
}
