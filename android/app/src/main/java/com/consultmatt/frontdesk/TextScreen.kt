package com.consultmatt.frontdesk

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp

@Composable
fun SentCard(text: SentText) {
    Column(Modifier.fillMaxWidth().padding(start = 40.dp).semantics(mergeDescendants = true) {}, horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(text.body, Modifier.clip(RoundedCornerShape(14.dp)).background(Ink).padding(horizontal = 16.dp, vertical = 12.dp), style = Body, color = Color.White)
        Text("${text.state} \u00b7 ${time(text.at, text.at)}", style = Small, color = if (text.failed) Red else Muted)
    }
}

/** Stays under the history. Shown only while the server says this person can be texted. */
@Composable
fun TextBox(body: String, sending: Boolean, type: (String) -> Unit, send: () -> Unit) {
    Column {
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                body, type, Modifier.fillMaxWidth(), label = { Text("Text from your business number") }, maxLines = 4, shape = RoundedCornerShape(12.dp),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            Action(if (sending) "Sending…" else "Send text", !sending && body.isNotBlank(), onClick = send)
        }
    }
}
