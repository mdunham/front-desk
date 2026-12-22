package com.consultmatt.frontdesk

import android.app.TimePickerDialog
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

private val DAYS = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")

@Composable
fun CallerRules(
    editing: Editing, enabled: Boolean, notes: List<String>, type: (Form) -> Unit, describe: (String) -> Unit,
    attempt: suspend (String, Int, String) -> Pair<List<String>, String>,
) {
    val form = editing.form
    var open by rememberSaveable { mutableIntStateOf(-1) }
    Text("The first rule that matches a caller is the only one used. Blocked numbers are checked before any rule, and anyone can still press 0 to try you.", style = Small, color = Muted)
    form.rules.forEachIndexed { i, rule ->
        fun move(to: Int) {
            type(form.copy(rules = form.rules.toMutableList().also { it[i] = it[to]; it[to] = rule }))
            open = to
        }
        Card {
            Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { open = if (open == i) -1 else i }) {
                Text("${i + 1}. ${rule.name.trim().ifEmpty { "New rule" }}${if (rule.off) " (off)" else ""}", style = Strong)
                Text(rule.about, style = Small, color = Muted)
            }
            if (open == i) {
                FlowRow {
                    Small("Move up", enabled && i > 0) { move(i - 1) }
                    Small("Move down", enabled && i < form.rules.lastIndex) { move(i + 1) }
                    Small(if (rule.off) "Turn on" else "Turn off", enabled) { type(form.copy(rules = form.rules.toMutableList().also { it[i] = rule.copy(off = !rule.off) })) }
                    Small("Remove", enabled) { type(form.copy(rules = form.rules.filterIndexed { j, _ -> j != i })); open = -1 }
                }
                RuleFields(editing.setup, form.groups.map { it.name.trim() }.filter { it.isNotEmpty() }, rule, enabled) { next ->
                    type(form.copy(rules = form.rules.toMutableList().also { it[i] = next }))
                }
            }
        }
    }
    Small("Add a rule", enabled && form.rules.size < 50) { type(form.copy(rules = form.rules + Rule())); open = form.rules.size }

    var words by rememberSaveable { mutableStateOf("") }
    Text("Describe a rule", style = Heading)
    Box("What should it do?", words, 600, enabled) { words = it }
    Text("For example: when a new caller calls after 6 PM, take a message and mark it urgent. Nothing is saved until you save the draft.", style = Small, color = Muted)
    Small("Fill in the form", enabled && words.isNotBlank()) { open = -1; describe(words.trim()) }
    for (note in notes) Text(note, style = Small)

    Text("Groups", style = Heading)
    Text("A named list of numbers that rules can share, such as Suppliers.", style = Small, color = Muted)
    form.groups.forEachIndexed { i, group ->
        Card {
            Box("Group name", group.name, 60, enabled) { type(form.renameGroup(i, it)) }
            Box("Numbers, one per line", group.numbers, 2000, enabled) { n -> type(form.copy(groups = form.groups.toMutableList().also { it[i] = group.copy(numbers = n) })) }
            Small("Remove group", enabled) { type(form.copy(groups = form.groups.filterIndexed { j, _ -> j != i })) }
        }
    }
    Small("Add a group", enabled && form.groups.size < 20) { type(form.copy(groups = form.groups + Group("", ""))) }

    var number by rememberSaveable { mutableStateOf("") }
    var day by rememberSaveable { mutableIntStateOf(-1) }
    var time by rememberSaveable { mutableStateOf("12:00") }
    // An answer belongs to the rules it was asked about, so changing them clears it.
    var result by remember(form.rules, form.groups) { mutableStateOf(emptyList<String>() to "") }
    val scope = rememberCoroutineScope()
    Text("Try a number", style = Heading)
    Text("Checks the rules as they are on this screen. Times are Central. Leave the number empty to try a withheld one.", style = Small, color = Muted)
    Box("Phone number", number, 24, true) { number = it }
    Pick("Day", listOf(-1 to "Right now") + DAYS.mapIndexed { i, d -> i to d }, day, true) { day = it }
    if (day >= 0) Time("Time, Central", time, true) { time = it }
    Small("Try", enabled) { scope.launch { result = attempt(number, day, time) } }
    if (result.second.isNotEmpty()) Text(result.second, style = Strong, color = Red)
    result.first.forEachIndexed { i, line -> Text(line, style = if (i == 0) Strong else Small) }
}

@Composable
private fun RuleFields(setup: Setup, groups: List<String>, rule: Rule, enabled: Boolean, set: (Rule) -> Unit) {
    Box("Name, such as Mom", rule.name, 60, enabled) { set(rule.copy(name = it)) }
    Pick("Who", WHO, rule.who, enabled) { set(rule.copy(who = it)) }
    if (rule.who == "numbers") Box("Numbers, one per line", rule.numbers, 2000, enabled) { set(rule.copy(numbers = it)) }
    if (rule.who == "group") Pick("Group", listOf("" to "Pick a group") + (groups + rule.group).filter { it.isNotEmpty() }.distinct().map { it to it }, rule.group, enabled) { set(rule.copy(group = it)) }

    Pick("When", listOf(false to "Always", true to "Only certain days or hours"), rule.timed, enabled) { set(rule.copy(timed = it)) }
    if (rule.timed) {
        DAYS.forEachIndexed { d, name -> Tick(name, d in rule.days, enabled) { set(rule.copy(days = if (it) rule.days + d else rule.days - d)) } }
        Time("From (Central time)", rule.from, enabled) { set(rule.copy(from = it)) }
        Time("To", rule.to, enabled) { set(rule.copy(to = it)) }
        if (rule.from.isNotEmpty() || rule.to.isNotEmpty()) Small("Clear times", enabled) { set(rule.copy(from = "", to = "")) }
        Text("Leave both times empty for the whole day.", style = Small, color = Muted)
    }

    if (!rule.collect) Pick("Who answers", ANSWER, rule.answer, enabled) { set(rule.copy(answer = it)) }
    if (rule.who == "numbers") Tick("Press a key to accept their collect call", rule.accepts, enabled) { set(rule.copy(accepts = it)) }
    if (rule.collect) {
        Text("Accepting may cost you money, so use a prepaid account with automatic refill off. The assistant answers these callers first and listens before it speaks. Asking for you still rings your cell, but adding you may end a collect call.", style = Small, color = Red)
        Box("Key to press", rule.key, 1, enabled) { set(rule.copy(key = it)) }
        Box("Words the recording says, such as to accept", rule.words, 80, enabled) { set(rule.copy(words = it)) }
        Pick("Most to accept in a day", (1..5).map { it to "$it" }, rule.perDay, enabled) { set(rule.copy(perDay = it)) }
        Pick("Most in a month", (1..31).map { it to "$it" }, rule.perMonth, enabled) { set(rule.copy(perMonth = it)) }
        Text("The limits count every collect call accepted, under any rule.", style = Small, color = Muted)
    }
    Tick("Mark the message urgent", rule.urgent, enabled) { set(rule.copy(urgent = it)) }
    val topics = setup.topics.filter { !it.third || it.first == rule.topic }.map { it.first to if (it.third) "${it.second} (retired)" else it.second }
    Pick("Tag the call with", listOf(0 to "No tag") + topics, rule.topic, enabled) { set(rule.copy(topic = it)) }
    Pick("Longest assistant call", listOf(0 to "As usual") + (1..10).map { it to "$it min" }, rule.minutes, enabled) { set(rule.copy(minutes = it)) }

    Text("What changes for them", style = Strong)
    val changed = listOf(rule.greetingOpen, rule.greetingClose, rule.manner, rule.own).any { it.isNotBlank() } || rule.facts != null || rule.questions != null
    if (changed && rule.who in listOf("numbers", "group")) Text("Anyone who fakes this number can hear this.", style = Small, color = Red)
    val usual = "" to "As usual"
    Pick("Voice", listOf(usual) + setup.voices.map { it.id to "${it.name} (${it.about})" }, rule.voice, enabled) { set(rule.copy(voice = it)) }
    Box("Opening words, if different", rule.greetingOpen, 300, enabled) { set(rule.copy(greetingOpen = it)) }
    Box("Closing words, if different", rule.greetingClose, 300, enabled) { set(rule.copy(greetingClose = it)) }
    Pick("How it sounds", listOf(usual, "casual" to "Casual", "friendly" to "Friendly", "formal" to "Formal"), rule.tone, enabled) { set(rule.copy(tone = it)) }
    Pick("How much it says", listOf(usual, "brief" to "Brief", "normal" to "Normal", "chatty" to "Chatty"), rule.talk, enabled) { set(rule.copy(talk = it)) }
    Pick("When a caller pauses", listOf(0 to "As usual", 900 to "Waits", 500 to "Normal", 300 to "Jumps in"), rule.pauseMs, enabled) { set(rule.copy(pauseMs = it)) }
    Box("How to come across, if different", rule.manner, 600, enabled) { set(rule.copy(manner = it)) }
    Box("Your instructions, if different", rule.own, 2000, enabled) { set(rule.copy(own = it)) }
    Tick("Use different facts", rule.facts != null, enabled) { set(rule.copy(facts = if (it) listOf(Fact("", "")) else null)) }
    rule.facts?.let { list -> Facts(list, enabled) { set(rule.copy(facts = it)) } }
    Tick("Ask different questions", rule.questions != null, enabled) { set(rule.copy(questions = if (it) listOf("") else null)) }
    rule.questions?.let { list -> Questions(list, enabled) { set(rule.copy(questions = it)) } }
}

@Composable
private fun Small(words: String, enabled: Boolean, onClick: () -> Unit) =
    TextButton(onClick, Modifier.heightIn(min = 48.dp), enabled = enabled) { Text(words) }

@Composable
private fun Tick(words: String, on: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled, role = Role.Checkbox) { change(!on) }, verticalAlignment = Alignment.CenterVertically) {
        Checkbox(on, null, enabled = enabled)
        Text(words, Modifier.padding(start = 12.dp), style = Body)
    }
}

/** A button that opens the list of choices. A value with no name is shown as it is, not dropped. */
@Composable
private fun <T> Pick(label: String, choices: List<Pair<T, String>>, chosen: T, enabled: Boolean, pick: (T) -> Unit) {
    var showing by remember { mutableStateOf(false) }
    Column {
        Text(label, style = Small, color = Muted)
        OutlinedButton({ showing = true }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = enabled) {
            Text(choices.firstOrNull { it.first == chosen }?.second ?: "$chosen", style = Strong)
        }
        DropdownMenu(showing, { showing = false }) {
            for ((value, words) in choices) DropdownMenuItem({ Text(words) }, { showing = false; pick(value) })
        }
    }
}

/** A time as the server writes it, such as 18:00, picked on the phone's own clock. */
@Composable
private fun Time(label: String, value: String, enabled: Boolean, pick: (String) -> Unit) {
    val context = LocalContext.current
    OutlinedButton({
        val parts = value.split(":")
        TimePickerDialog(context, { _, h, m -> pick("%02d:%02d".format(java.util.Locale.US, h, m)) }, parts.getOrNull(0)?.toIntOrNull() ?: 12, parts.getOrNull(1)?.toIntOrNull() ?: 0, false).show()
    }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = enabled) { Text("$label: ${value.ifEmpty { "not set" }}") }
}
