package com.consultmatt.frontdesk

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** "Fix this answer". It changes one fact in the draft, and nothing callers hear until it's published. */
@Composable
fun FixScreen(api: Api, answer: String, unsaved: Boolean, close: () -> Unit, signedOut: () -> Unit) {
    var right by rememberSaveable { mutableStateOf("") }
    var found by remember { mutableStateOf<Found?>(null) }
    var picked by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var said by remember { mutableStateOf("") } // what went wrong, or that it's saved
    var saved by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun choose(key: String) {
        picked = key
        found?.startFor(key)?.let { title = it.first; text = it.second }
    }
    fun run(request: () -> Reply, done: (Reply) -> Unit) {
        busy = true
        said = ""
        scope.launch {
            val reply = withContext(Dispatchers.IO) { request() }
            busy = false
            if (!api.signedIn) return@launch signedOut()
            if (reply.ok) done(reply) else said = reply.error
        }
    }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Small("Back to transcript", true, close)
        Text("Fix this answer", style = Heading)
        Text("Assistant: $answer", style = Small, color = Blue)
        if (saved) {
            Text("Saved to your draft: ${title.trim()}. Callers hear the old answer until you publish it on the Assistant screen.", style = Strong)
            return@Column
        }
        Box("What's the right answer?", right, 600, !busy) { right = it }
        Small("Find the fact", !busy && right.isNotBlank()) {
            found = null
            run({ api.findFact(right.trim()) }) { found = foundOf(it.body); choose(found!!.pick) }
        }
        found?.let { f ->
            Pick("Changes one fact", listOf("" to "Pick the fact to change") + f.facts.map { it.key to it.label } + ("new" to "Add a new fact"), picked, !busy, ::choose)
            val old = f.facts.firstOrNull { it.key == picked }
            old?.let { Text("Now: ${it.text}", style = Small, color = Muted) }
            if (picked.isNotEmpty()) {
                if (picked == "new") Box("Fact name", title, 80, !busy) { title = it }
                Box("What it says", text, 1000, !busy) { text = it }
            }
            if (!f.checked) Text("Couldn't check your other facts. Read them through for anything that disagrees.", style = Small)
            for ((key, why) in f.conflicts) {
                Text("${f.facts.firstOrNull { it.key == key }?.label} also disagrees: $why", style = Small, color = Red)
                Small("Change that one", !busy) { choose(key) }
            }
            if (unsaved) Text("You have unsaved changes on the Assistant screen. Save them there first.", style = Small, color = Red)
            Action("Save to draft", !busy && !unsaved && picked.isNotEmpty()) {
                run({ api.saveFix(fixBody(picked, old, title, text)) }) { saved = true }
            }
        }
        if (busy) Text("Working…", style = Small, color = Muted)
        if (said.isNotEmpty()) Text(said, style = Strong, color = Red)
    }
}
