package com.consultmatt.frontdesk

import android.media.MediaPlayer
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Keeps unsaved typing when the phone is turned or Android rebuilds the screen. */
val EditingSaver: Saver<Editing?, Any> = listSaver<Editing?, String>(
    save = { e -> if (e == null) emptyList() else listOf(e.setup.body.toString(), if (e.dirty) e.form.toData().toString() else "") },
    restore = { kept ->
        val setup = Setup(JSONObject(kept[0]))
        if (kept[1].isEmpty()) Editing(setup, setup.form())
        else Editing(setup, formOf(JSONObject(kept[1]), setup.body.getJSONObject("builtIn")).copy(data = setup.form().data))
    },
)

@Composable
fun AssistantScreen(api: Api, showing: Boolean, mayTalk: Boolean, editing: Editing?, change: (Editing?) -> Unit, signedOut: () -> Unit) {
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var again by remember { mutableIntStateOf(0) }
    val now by rememberUpdatedState(editing)
    val scope = rememberCoroutineScope()
    LaunchedEffect(showing, again) {
        if (!showing) return@LaunchedEffect
        busy = true
        val reply = withContext(Dispatchers.IO) { api.setup() }
        busy = false
        if (!api.signedIn) return@LaunchedEffect signedOut()
        val fresh = if (reply.ok) setupOf(reply.body) else null
        if (fresh != null) {
            change(now?.heard(fresh) ?: Editing(fresh, fresh.form()))
            error = ""
        } else error = if (reply.ok) OLD_SERVER else reply.error
    }
    fun run(work: () -> Pair<Editing, String>) {
        busy = true
        error = ""
        scope.launch {
            val (next, problem) = withContext(Dispatchers.IO) { work() }
            busy = false
            if (!api.signedIn) return@launch signedOut()
            change(next)
            error = problem
        }
    }
    var panel by rememberSaveable { mutableStateOf("answers") }
    var notes by remember { mutableStateOf(emptyList<String>()) }
    var tested by remember(editing?.form) { mutableStateOf<Tested?>(null) } // an answer belongs to what was asked
    val player = samplePlayer(api) { error = it }
    AssistantPanel(
        editing, busy, error, player.first, hear = player.second, retry = { again++ },
        type = { form -> now?.let { change(it.copy(form = form)) } },
        panel = panel, pick = { panel = it },
        topics = { e ->
            Topics(e, !busy, type = { form -> change(e.copy(form = form)) }) { id, name, hint, retired ->
                run {
                    val reply = api.saveTopic(id, name, hint, retired)
                    if (reply.ok) e.copy(setup = e.setup.withTopics(reply.body.getJSONArray("topics"))) to "" else api.after(e, reply)
                }
            }
        },
        test = { e ->
            TypedTest(e, !busy, tested, talk = { number, day, time ->
                TalkToDraft(showing && mayTalk, !busy) { session ->
                    // What's on the screen is saved first, so that's what answers.
                    run {
                        val (next, problem) = api.save(e, publish = false)
                        if (problem.isEmpty() && !next.dirty) session.start(api, talkAbout(next.setup.draft, number, day, time))
                        else session.stop("")
                        next to problem
                    }
                }
            }) { question, number, day, time ->
                tested = null
                run {
                    val (next, result, problem) = api.test(e, question, number, day, time)
                    tested = result
                    next to problem
                }
            }
        },
        rules = { e ->
            CallerRules(e, !busy, notes, type = { form -> change(e.copy(form = form)) }, describe = { text ->
                run {
                    val (next, said, problem) = api.describe(e, text)
                    notes = said
                    next to problem
                }
            }, attempt = { number, day, time -> withContext(Dispatchers.IO) { api.tryRules(e.form, number, day, time) }.also { if (!api.signedIn) signedOut() } })
        },
        save = { publish -> now?.let { e -> run { api.save(e, publish) } } },
        useAgain = { version ->
            now?.let { e ->
                run {
                    val reply = api.useAgain(version)
                    if (reply.ok) Setup(reply.body).let { Editing(it, it.form()) to "" } else api.after(e, reply)
                }
            }
        },
        discard = { change(null); again++ },
    )
}

/** Which voice is playing, and how to start or stop one. The sample is the server's saved file. */
@Composable
private fun samplePlayer(api: Api, failed: (String) -> Unit): Pair<String, (String) -> Unit> {
    val folder = LocalContext.current.cacheDir
    val scope = rememberCoroutineScope()
    var playing by remember { mutableStateOf("") }
    val player = remember { MediaPlayer() }
    DisposableEffect(Unit) { onDispose { player.release() } }
    return playing to { id: String ->
        player.reset()
        if (playing == id) playing = "" else {
            playing = id
            failed("")
            scope.launch {
                val file = withContext(Dispatchers.IO) {
                    api.voiceSample(id)?.let { bytes -> File(folder, "voice.mp3").apply { writeBytes(bytes) } }
                }
                if (playing != id) return@launch // another was tapped meanwhile
                runCatching {
                    player.reset()
                    player.setDataSource(file!!.path)
                    player.setOnCompletionListener { playing = "" }
                    player.prepare()
                    player.start()
                }.onFailure { playing = ""; failed("The sample didn't play. Try again.") }
            }
        }
    }
}

@Composable
fun AssistantPanel(
    editing: Editing?, busy: Boolean, error: String, playing: String, hear: (String) -> Unit, retry: () -> Unit,
    type: (Form) -> Unit, save: (Boolean) -> Unit, useAgain: (Long) -> Unit, discard: () -> Unit,
    panel: String = "answers", pick: (String) -> Unit = {}, rules: @Composable (Editing) -> Unit = {},
    topics: @Composable (Editing) -> Unit = {}, test: @Composable (Editing) -> Unit = {},
) {
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Assistant", style = Title)
            if (editing == null) {
                Text(if (error.isEmpty()) "Loading…" else error, style = Body, color = if (error.isEmpty()) Muted else Red)
                if (error.isNotEmpty() && !busy) Action("Try again", true, onClick = retry)
                return@Column
            }
            Text("Callers hear the published version. A draft is only for you.", style = Small, color = Muted)
            Pick("What to set up", listOf("answers" to "How it answers", "callers" to "Caller rules", "topics" to "Topics", "test" to "Test it"), panel, true, pick)
            when (panel) {
                "callers" -> rules(editing)
                "topics" -> topics(editing)
                "test" -> test(editing)
                else -> Fields(editing, !busy, playing, hear, type)
            }
            if (editing.setup.past.isNotEmpty()) Text("Earlier versions", style = Heading)
            for (version in editing.setup.past) Row(verticalAlignment = Alignment.CenterVertically) {
                Text(published(version.publishedAt), Modifier.weight(1f), style = Body)
                TextButton({ useAgain(version.id) }, Modifier.heightIn(min = 48.dp), enabled = !busy && !editing.dirty) { Text("Use again") }
            }
            if (editing.dirty && editing.setup.past.isNotEmpty()) Text("Save or discard your changes to use an earlier version.", style = Small, color = Muted)
        }
        if (editing != null) SaveBar(editing, busy, error, save, discard)
    }
}

@Composable
private fun Fields(editing: Editing, enabled: Boolean, playing: String, hear: (String) -> Unit, type: (Form) -> Unit) {
    val form = editing.form
    val setup = editing.setup
    Card {
        Text("Callers will hear", style = Strong, color = Blue)
        Text("${form.greetingOpen.trim()} ${setup.automated} ${form.greetingClose.trim()}", style = Body)
    }
    Text("Voice", style = Heading)
    for (voice in setup.voices) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        val on = voice.id == form.voice.ifEmpty { setup.usualVoice }
        Column(
            Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).border(if (on) 2.dp else 1.dp, if (on) Ink else Line, RoundedCornerShape(12.dp))
                .clickable(enabled, role = Role.RadioButton) { type(form.copy(voice = voice.id)) }.semantics { selected = on }.padding(12.dp),
        ) {
            Text(if (on) "✓ ${voice.name}" else voice.name, style = Strong)
            Text(voice.about, style = Small, color = Muted)
        }
        TextButton({ hear(voice.id) }, Modifier.heightIn(min = 48.dp)) { Text(if (playing == voice.id) "Stop" else "Hear") }
    }
    Text("Greeting", style = Heading)
    Box("Opening words", form.greetingOpen, 300, enabled) { type(form.copy(greetingOpen = it)) }
    Box("Closing words", form.greetingClose, 300, enabled) { type(form.copy(greetingClose = it)) }
    Text("Between them it always says it's automated and keeps a transcript.", style = Small, color = Muted)
    Text("Personality", style = Heading)
    Choices("How much it says", listOf("brief" to "Brief", "normal" to "Normal", "chatty" to "Chatty"), form.talk.ifEmpty { "brief" }, enabled) { type(form.copy(talk = it)) }
    Choices("How it sounds", listOf("casual" to "Casual", "friendly" to "Friendly", "formal" to "Formal"), form.tone.ifEmpty { "friendly" }, enabled) { type(form.copy(tone = it)) }
    val pause = if (form.pauseMs == 0) setup.usualPause else form.pauseMs
    Choices("When a caller pauses", listOf(900 to "Waits", 500 to "Normal", 300 to "Jumps in"), pause, enabled) { type(form.copy(pauseMs = it)) }
    Box("In your own words", form.manner, 600, enabled) { type(form.copy(manner = it)) }
    Text("Asking for a person or pressing 0 always tries you, whatever you write here.", style = Small, color = Muted)

    Text("What it knows", style = Heading)
    Text("It only answers from these. Anything here can be repeated to any caller.", style = Small, color = Muted)
    Facts(form.facts, enabled) { type(form.copy(facts = it)) }

    Text("What it asks", style = Heading)
    Text("Asked in this order before it takes a message.", style = Small, color = Muted)
    Questions(form.questions, enabled) { type(form.copy(questions = it)) }

    Text("Your instructions", style = Heading)
    Box("Plain sentences", form.own, 2000, enabled) { type(form.copy(own = it)) }
    Text("A caller could be told anything written here.", style = Small, color = Muted)
}

@Composable
internal fun Facts(facts: List<Fact>, enabled: Boolean, change: (List<Fact>) -> Unit) {
    facts.forEachIndexed { i, fact ->
        fun set(next: Fact) = change(facts.toMutableList().also { it[i] = next })
        Card {
            Box("Fact name", fact.title, 80, enabled) { set(fact.copy(title = it)) }
            Box("What it says", fact.text, 1000, enabled) { set(fact.copy(text = it)) }
            TextButton({ change(facts.filterIndexed { j, _ -> j != i }) }, Modifier.heightIn(min = 48.dp), enabled = enabled) { Text("Remove fact", color = Red) }
        }
    }
    TextButton({ change(facts + Fact("", "")) }, Modifier.heightIn(min = 48.dp), enabled = enabled && facts.size < 60) { Text("Add a fact") }
}

@Composable
internal fun Questions(questions: List<String>, enabled: Boolean, change: (List<String>) -> Unit) {
    questions.forEachIndexed { i, question ->
        Card {
            Box("Question ${i + 1}", question, 200, enabled) { words -> change(questions.toMutableList().also { it[i] = words }) }
            Row {
                if (i > 0) TextButton({
                    change(questions.toMutableList().also { it[i] = it[i - 1]; it[i - 1] = question })
                }, Modifier.heightIn(min = 48.dp), enabled = enabled) { Text("Move up") }
                TextButton({ change(questions.filterIndexed { j, _ -> j != i }) }, Modifier.heightIn(min = 48.dp), enabled = enabled) { Text("Remove", color = Red) }
            }
        }
    }
    TextButton({ change(questions + "") }, Modifier.heightIn(min = 48.dp), enabled = enabled && questions.size < 10) { Text("Add a question") }
}

/** Stays at the bottom, so it says at any point whether callers hear what's on the screen. */
@Composable
private fun SaveBar(editing: Editing, busy: Boolean, error: String, save: (Boolean) -> Unit, discard: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(Color.White).border(1.dp, Line).padding(horizontal = 20.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            when {
                busy -> "Working…"
                editing.dirty -> "Changes not saved"
                editing.setup.draft != null -> "Draft saved. Callers don't hear it until you publish."
                else -> "This is what callers hear now."
            },
            style = Small, color = Muted,
        )
        if (error.isNotEmpty()) Text(error, style = style(14, FontWeight.SemiBold), color = Red)
        if (editing.dirty || editing.setup.draft != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (editing.dirty) {
                TextButton({ save(false) }, Modifier.heightIn(min = 48.dp), enabled = !busy) { Text("Save draft") }
                TextButton(discard, Modifier.heightIn(min = 48.dp), enabled = !busy) { Text("Discard", color = Red) }
            }
            Column(Modifier.weight(1f)) { Action("Publish", !busy) { save(true) } }
        }
    }
}

@Composable
internal fun Card(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().border(1.dp, Line, RoundedCornerShape(14.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }
}

@Composable
internal fun Box(label: String, words: String, most: Int, enabled: Boolean, type: (String) -> Unit) =
    OutlinedTextField(words, { type(it.take(most)) }, Modifier.fillMaxWidth(), enabled = enabled, label = { Text(label) })

@Composable
internal fun <T> Choices(label: String, choices: List<Pair<T, String>>, chosen: T, enabled: Boolean, pick: (T) -> Unit) {
    Text(label, style = Strong)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((value, words) in choices) {
            val on = value == chosen
            Column(
                Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(if (on) Ink else Color.White)
                    .border(1.dp, if (on) Ink else Color(0xFFCFCFCA), RoundedCornerShape(12.dp))
                    .clickable(enabled, role = Role.RadioButton) { pick(value) }.semantics { selected = on }.padding(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
            ) { Text(words, style = Strong, color = if (on) Color.White else Ink) }
        }
    }
}
