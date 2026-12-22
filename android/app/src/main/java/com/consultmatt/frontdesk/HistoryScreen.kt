package com.consultmatt.frontdesk

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * One caller's history, or with [call] one call and what was said. The caller of this must `key` it by both,
 * so one person's history is never shown under another's.
 */
@Composable
fun HistoryScreen(api: Api, showing: Boolean, notes: Notes, texts: Texts, id: String, call: String?, backTo: String, back: () -> Unit, openCall: (String) -> Unit, signedOut: () -> Unit, unsaved: Boolean = false) {
    var thread by remember { mutableStateOf<History?>(null) } // only what the server has said
    var updated by remember { mutableStateOf(0L) }
    var error by remember { mutableStateOf("") }
    var refused by remember { mutableStateOf("") } // why the last tap didn't work
    var busy by remember { mutableStateOf(false) }
    var again by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(showing, again) {
        while (showing) {
            val reply = withContext(Dispatchers.IO) { if (call == null) api.conversation(id) else api.call(call) }
            if (!api.signedIn) return@LaunchedEffect signedOut()
            if (reply.ok) {
                thread = historyOf(reply.body)
                updated = System.currentTimeMillis()
                error = ""
            } else if (reply.status == 404) {
                thread = null
                error = "That isn't here any more."
            } else error = reply.error
            busy = false
            delay(30_000)
        }
    }
    // A tap shows only once the server has it: send it, then read the history again. Buttons wait for that.
    fun act(request: () -> Reply) {
        busy = true
        refused = ""
        scope.launch {
            val reply = withContext(Dispatchers.IO) { request() }
            if (!api.signedIn) return@launch signedOut()
            if (!reply.ok) refused = reply.error
            again++
        }
    }
    val list = rememberLazyListState()
    var sent by remember { mutableStateOf<String?>(null) } // scrolled to once the history has it
    LaunchedEffect(thread, sent) {
        if (sent != null && thread?.sent?.any { it.id == sent } == true) {
            list.scrollToItem(Int.MAX_VALUE) // the end
            sent = null
        }
    }
    fun send() {
        val (text, body) = texts.start(id) ?: return
        refused = ""
        scope.launch {
            // Leaving this screen doesn't stop it, so the box is right when you come back.
            withContext(NonCancellable) {
                val reply = withContext(Dispatchers.IO) { texts.settle(); api.sendText(id, text, body) }
                refused = texts.answered(id, body, reply).orEmpty()
            }
            if (!api.signedIn) return@launch signedOut()
            sent = text
            again++
        }
    }
    var fixing by rememberSaveable { mutableStateOf<String?>(null) } // the answer being fixed
    fixing?.let { return FixScreen(api, it, unsaved, close = { fixing = null }, signedOut = signedOut) }
    HistoryPanel(
        thread, call != null, backTo, error, refused, updated, busy, back, retry = { again++ }, openCall = openCall,
        done = { message, done -> act { api.setDone(message, done) } },
        remind = { sid, at -> act { if (at == null) api.cancelReminder(sid) else api.remind(sid, at) } },
        fix = { fixing = it },
        note = { NoteBox(api, it.id, it.note, notes) { again++ } },
        list = list,
        box = { if (call == null && thread?.canText == true) TextBox(texts[id], texts.isSending(id), { texts.write(id, it) }, ::send) },
    )
}

@Composable
fun HistoryPanel(
    thread: History?, one: Boolean, backTo: String, error: String, refused: String, updated: Long, busy: Boolean, back: () -> Unit, retry: () -> Unit,
    openCall: (String) -> Unit, done: (String, Boolean) -> Unit, remind: (String, Long?) -> Unit, fix: (String) -> Unit = {}, note: @Composable (Call) -> Unit = {},
    list: LazyListState = rememberLazyListState(), box: @Composable () -> Unit = {},
) {
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 8.dp)) {
            TextButton(back, Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(0.dp)) { Text("Back to $backTo") }
            if (thread != null) {
                Text(thread.who, style = Heading)
                val under = listOfNotNull(thread.company, thread.number.takeIf { thread.name != null }, "Opted out of texts".takeIf { thread.optedOut })
                if (under.isNotEmpty()) Text(under.joinToString(", "), style = Small, color = Muted)
            }
        }
        // Above the list, so it's seen wherever the list is scrolled to.
        if (refused.isNotEmpty()) Text(refused, Modifier.padding(horizontal = 20.dp), style = Strong, color = Red)
        if (error.isNotEmpty()) Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stale(error, if (thread != null) updated else 0), Modifier.weight(1f), style = Small, color = Red)
            TextButton(retry, Modifier.heightIn(min = 48.dp)) { Text("Try again") }
        }
        if (thread == null) {
            if (error.isEmpty()) Text("Loading…", Modifier.padding(20.dp), style = Body, color = Muted)
        } else LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp), list, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (one) {
                items(thread.calls) { CallCard(it, thread, dated = true, link = null, busy, done, remind, note) }
                item { Text("What was said", style = style(18, FontWeight.Bold)) }
                if (thread.lines.isEmpty()) item { Text("No transcript is kept for this call.", style = Body, color = Muted) }
                items(thread.lines) { line ->
                    Column(Modifier.padding(horizontal = 4.dp)) {
                        Text(line.who, style = Strong, color = if (line.who == "Assistant") Blue else Muted)
                        Text(line.words, style = Body)
                        if (line.who == "Assistant") TextButton({ fix(line.words) }, Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(0.dp)) { Text("Fix this") }
                    }
                }
            } else for ((heading, calls) in timeline(thread.calls + thread.sent)) {
                item(key = heading) { Text(heading, style = Strong, color = Muted) }
                items(calls, key = { it.id }) { c ->
                    when (c) {
                        is Call -> CallCard(c, thread, dated = heading == "Needs you", link = { openCall(c.id) }.takeIf { c.transcript }, busy, done, remind, note)
                        is SentText -> SentCard(c)
                    }
                }
            }
            item { Box(Modifier.size(8.dp)) }
        }
        box()
    }
}

// The default is grey, which looks switched off.
@Composable
internal fun outlined() = ButtonDefaults.outlinedButtonColors(contentColor = Ink)

@Composable
private fun CallCard(
    call: Call, thread: History, dated: Boolean, link: (() -> Unit)?, busy: Boolean,
    done: (String, Boolean) -> Unit, remind: (String, Long?) -> Unit, note: @Composable (Call) -> Unit,
) {
    val shape = RoundedCornerShape(14.dp)
    val assistant = call.tone == Tone.ASSISTANT
    Column(
        Modifier.fillMaxWidth().clip(shape)
            .background(if (assistant) Brush.verticalGradient(listOf(Color(0xFFE9EFFF), Color.White), endY = 220f) else Brush.verticalGradient(listOf(Color.White, Color.White)))
            .border(1.dp, if (assistant) Blue else Line, shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (assistant) Box(Modifier.size(14.dp).clip(RoundedCornerShape(5.dp)).background(Blue))
            Text(call.words, Modifier.weight(1f), style = Strong, color = when (call.tone) {
                Tone.ASSISTANT -> Blue
                Tone.MISSED -> Red
                else -> Ink
            })
            Text(if (dated) "${day(call.at)}, ${time(call.at, call.at)}" else time(call.at, call.at), style = Small, color = Muted)
        }
        for (m in call.messages) {
            when (m.kind) {
                "voicemail" -> Text("Listen in the Twilio console.", style = Body)
                "text" -> {
                    m.reason?.let { Text(it, style = Body) }
                    if (m.media > 0) Text("Attachments: ${m.media}. See them in the Twilio console.", style = Small, color = Muted)
                }
                else -> {
                    Text(m.reason ?: "No reason given", style = style(20, FontWeight.Bold))
                    for ((label, value) in listOfNotNull(m.callback?.let { "Call back" to it }, m.bestTime?.let { "Best time" to it }) + m.answers) Column {
                        Text(label, style = Small, color = Muted)
                        Text(value, style = Body)
                    }
                    // Kept per call, since a number can have several callers. Left out when the heading says it.
                    val who = listOfNotNull(m.name.takeIf { it != thread.name }, m.company.takeIf { it != thread.company })
                    if (who.isNotEmpty()) Text(who.joinToString(", "), style = Small, color = Muted)
                }
            }
            if (m.urgent && !m.done) Tag("Urgent", Red)
            // Each request has its own button, so it's clear which one is finished.
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (m.done) {
                    Text("Done", style = Strong)
                    OutlinedButton({ done(m.id, false) }, Modifier.heightIn(min = 48.dp), enabled = !busy, shape = RoundedCornerShape(12.dp), colors = outlined()) { Text("Reopen") }
                } else Action("Done", !busy) { done(m.id, true) }
            }
        }
        if (call.topics.isNotEmpty()) Text(call.topics.joinToString(", "), style = Small, color = Muted)
        if (call.canNote) note(call)
        if (call.open && !call.isText) {
            if (call.remindAt == null) OutlinedButton({ remind(call.id, thread.nextThree) }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !busy, shape = RoundedCornerShape(12.dp), colors = outlined()) {
                Text("Email me ${threeOn(thread.nextThree)}")
            } else Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Reminder email ${threeOn(call.remindAt)}", Modifier.weight(1f), style = Small)
                TextButton({ remind(call.id, null) }, Modifier.heightIn(min = 48.dp), enabled = !busy) { Text("Cancel reminder") }
            }
        }
        if (link != null) TextButton(link, Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(0.dp)) { Text("Transcript") }
    }
}
