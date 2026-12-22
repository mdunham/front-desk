package com.consultmatt.frontdesk

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** "Who answers", as GET /api/line has it. Days are 0 (Sunday) to 6, times are Central. */
data class Who(
    val answer: String, val seconds: Int, val choices: List<Int>, val atWork: Boolean, val days: Set<Int>,
    val from: String, val to: String, val favoritesRing: Boolean, val favorites: List<String>, val off: Boolean,
) {
    fun hours(on: Boolean = atWork, days: Set<Int> = this.days, from: String = this.from, to: String = this.to): JSONObject =
        JSONObject().put("on", on).put("days", JSONArray(days.sorted())).put("from", from).put("to", to)
}

/** Nothing if the server is older than this app and doesn't have these settings yet. */
fun whoOf(body: JSONObject): Who? {
    val s = body.getJSONObject("settings")
    val work = s.optJSONObject("work") ?: return null
    fun JSONArray.numbers() = (0 until length()).map { getInt(it) }
    val favorites = s.getJSONArray("favorites")
    return Who(
        s.getString("answer"), s.getInt("ringSeconds"), body.getJSONObject("choices").getJSONArray("ringSeconds").numbers(),
        work.getBoolean("on"), work.getJSONArray("days").numbers().toSet(), work.getString("from"), work.getString("to"),
        s.getBoolean("favoritesRing"), (0 until favorites.length()).map { favorites.getString(it) }, s.getBoolean("off"),
    )
}

@Composable
internal fun WhoScreen(api: Api, showing: Boolean, back: () -> Unit, signedOut: () -> Unit) {
    var who by remember { mutableStateOf<Who?>(null) } // only what the server has said
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var again by remember { mutableIntStateOf(0) }
    var number by rememberSaveable { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    fun took(reply: Reply) {
        if (reply.ok) who = whoOf(reply.body)
        error = if (!reply.ok) reply.error else if (who == null) OLD_SERVER else ""
        if (!api.signedIn) signedOut()
    }
    LaunchedEffect(showing, again) {
        if (!showing) return@LaunchedEffect
        busy = true
        took(withContext(Dispatchers.IO) { api.line() })
        busy = false
    }
    fun send(request: () -> Reply, done: () -> Unit = {}) {
        busy = true
        scope.launch {
            val reply = withContext(Dispatchers.IO) { request() }
            took(reply)
            busy = false
            if (reply.ok) done()
            // The change may have reached the server even so. Ask what it has now.
            if (reply.status == 0) {
                who = null
                again++
            }
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TextButton(back, Modifier.sizeIn(minHeight = 48.dp)) { Text("Back to business line") }
        Text("Who answers", style = Heading)
        if (error.isNotEmpty()) Text(error, style = Strong, color = Red)
        val now = who
        if (now == null) {
            Text(if (busy) "Checking…" else "Couldn't check your settings.", style = Body)
            if (!busy) Action("Try again", true) { again++ }
            return@Column
        }
        if (now.off) Text("Your line is off, so nothing here applies until you turn it on.", style = Strong, color = Red)
        for ((value, words, about) in listOf(
            Triple("ring", "Ring me first", "If you don't pick up, the assistant does."),
            Triple("assistant", "Assistant answers", "Your phone stays quiet. You get the notes."),
            Triple("only", "Only ring me", "If you miss it, they can leave a voicemail."),
        )) {
            val on = now.answer == value
            val shape = RoundedCornerShape(14.dp)
            Column(
                Modifier.fillMaxWidth().clip(shape).background(if (on) Color(0xFFF4F4F2) else Color.White).border(2.dp, if (on) Ink else Line, shape)
                    .clickable(!busy, role = Role.RadioButton) { send({ api.setLine("answer", value) }) }.semantics { selected = on }.padding(16.dp),
            ) {
                Text(words, style = Strong)
                Text(about, style = Small, color = Muted)
            }
        }
        Pick("Ring me for", now.choices.map { it to "$it seconds" }, now.seconds, !busy) { send({ api.setLine("ringSeconds", it) }) }
        Toggle("When I'm at work", "The assistant answers right away. Central time.", now.atWork, !busy) { send({ api.setLine("work", now.hours(on = it)) }) }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for ((day, words) in listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat").withIndex()) {
                val on = day in now.days
                Box(
                    Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(10.dp)).background(if (on) Ink else Color.White)
                        .border(1.dp, if (on) Ink else Color(0xFFCFCFCA), RoundedCornerShape(10.dp))
                        // The server wants at least one day.
                        .clickable(!busy && now.days != setOf(day), role = Role.Checkbox) { send({ api.setLine("work", now.hours(days = if (on) now.days - day else now.days + day)) }) }
                        .semantics { selected = on },
                    contentAlignment = Alignment.Center,
                ) { Text(words, style = Small, color = if (on) Color.White else Ink) }
            }
        }
        Time("Work starts", now.from, !busy) { send({ api.setLine("work", now.hours(from = it)) }) }
        Time("Work ends", now.to, !busy) { send({ api.setLine("work", now.hours(to = it)) }) }
        Toggle("Always ring for favorites", "Even at work, or when the assistant answers. A caller can fake a number.", now.favoritesRing, !busy) {
            send({ api.setLine("favoritesRing", it) })
        }
        for (favorite in now.favorites) Row(verticalAlignment = Alignment.CenterVertically) {
            Text(phone(favorite), Modifier.weight(1f), style = Strong)
            TextButton({ send({ api.favorite(favorite, false) }) }, Modifier.heightIn(min = 48.dp), enabled = !busy) { Text("Remove", color = Red) }
        }
        OutlinedTextField(
            number, { number = it.take(24) }, Modifier.fillMaxWidth(), label = { Text("Favorite's number") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
        )
        Action("Add favorite", !busy && number.isNotBlank()) { send({ api.favorite(number, true) }) { number = "" } }
        Text("A caller rule that says who answers wins over this page.", style = Small, color = Muted)
    }
}

@Composable
private fun Toggle(words: String, about: String, on: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled, role = Role.Switch) { change(!on) }, verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(words, style = Strong)
            Text(about, style = Small, color = Muted)
        }
        Switch(on, null, enabled = enabled)
    }
}
