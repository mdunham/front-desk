package com.consultmatt.frontdesk

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Your note on a call: the words, or the box you're writing in. [always] keeps the box open. */
@Composable
fun NoteBox(api: Api, call: String, note: String?, notes: Notes, always: Boolean = false, saved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember(call) { mutableStateOf(false) }
    var refused by remember(call) { mutableStateOf<String?>(null) }
    val draft = notes[call] ?: if (always) NoteDraft(note, "") else null
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (draft == null) {
            if (note != null) Column {
                Text("Your note", style = Small, color = Muted)
                Text(note, style = Body)
            }
            TextButton({ notes.write(call, NoteDraft(note, note ?: "")) }, Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(0.dp)) { Text(if (note == null) "Add a note" else "Edit note") }
            return@Column
        }
        OutlinedTextField(draft.text, { notes.write(call, draft.copy(text = it.take(2000))) }, Modifier.fillMaxWidth(), label = { Text("Your note") }, minLines = 3)
        refused?.let { Text(it, style = Small, color = Red) }
        Action("Save note", !busy) {
            busy = true
            refused = null
            scope.launch {
                val reply = withContext(Dispatchers.IO) { api.saveNote(call, draft.text, draft.was) }
                busy = false
                refused = notes.answered(call, draft, reply)
                if (refused == null && notes[call] == null) saved()
            }
        }
        if (!always) TextButton({ notes.write(call, null); refused = null }, Modifier.heightIn(min = 48.dp), enabled = !busy) { Text("Cancel") }
    }
}

/** "After your call": what the caller still has open, and a note. [act] sends a tap and asks the server again. */
@Composable
fun EndedScreen(call: Ended, nextThree: Long, refused: String, busy: Boolean, act: ((Api) -> Reply) -> Unit, open: () -> Unit, close: () -> Unit, note: @Composable () -> Unit) {
    BackHandler(onBack = close)
    Surface(Modifier.fillMaxSize(), color = Color.White) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(call.words, style = Strong, color = Muted)
            Text(call.who, style = Heading)
            if (call.requests.isNotEmpty()) Text(if (call.requests.size > 1) "Which of these are taken care of?" else "Is this taken care of?", style = style(18, FontWeight.Bold))
            for (m in call.requests) Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(if (m.kind == "message") 0xFFE9EFFF else 0xFFF4F4F2)).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(m.words, style = Strong)
                Action("Done", !busy) { act { it.setDone(m.id, true) } }
                if (m.remindAt != null) Text("Reminder email ${threeOn(m.remindAt)}", style = Small)
                else if (m.kind != "text") OutlinedButton({ act { it.remind(m.call, nextThree) } }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !busy, shape = RoundedCornerShape(12.dp), colors = outlined()) {
                    Text("Email me ${threeOn(nextThree)}")
                }
            }
            if (refused.isNotEmpty()) Text(refused, style = Strong, color = Red)
            note()
            OutlinedButton(close, Modifier.fillMaxWidth().heightIn(min = 52.dp), shape = RoundedCornerShape(12.dp), colors = outlined()) { Text("Close") }
            TextButton(open, Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(0.dp)) { Text("See the conversation") }
        }
    }
}
