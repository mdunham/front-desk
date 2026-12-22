package com.consultmatt.frontdesk

import android.Manifest
import android.content.pm.PackageManager
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Answers a ring, or with no ring takes the call from the assistant. Asks for the microphone the first time. */
@Composable
fun joinWith(web: WebCalls): (String, WebRing?) -> Unit {
    val context = LocalContext.current
    var wanted by remember { mutableStateOf<Pair<String, WebRing?>?>(null) }
    fun go(id: String, ring: WebRing?) = if (ring == null) web.take(id) else web.answer(ring)
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        wanted?.let { (id, ring) -> if (allowed) go(id, ring) else web.cannot(id, ring, MIC_REFUSED) }
        wanted = null
    }
    return { id, ring ->
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) go(id, ring)
        else { wanted = id to ring; ask.launch(Manifest.permission.RECORD_AUDIO) }
    }
}

/** On top of any screen while a visitor asks for him, and while he's on. [lines] is what they and the assistant said. */
@Composable
fun WebCallScreen(api: Api, web: WebCalls, lines: List<Said>, join: (String, WebRing?) -> Unit) {
    val ring = web.ring
    val scope = rememberCoroutineScope()
    var passing by remember(ring?.id) { mutableStateOf(false) }
    val window = (LocalContext.current as? ComponentActivity)?.window
    val awake = ring != null || web.busy
    DisposableEffect(awake) {
        if (awake) window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }
    WebCallPanel(
        ring, web.talk, web.output, lines, passing, answer = { join(it.id, it) },
        pass = {
            passing = true
            scope.launch {
                val reply = withContext(Dispatchers.IO) { api.passOn(it.id, it.round) }
                passing = false
                web.passed(it, reply)
            }
        },
        mute = web::mute, speaker = web::useSpeaker, leave = { web.leave() },
    )
}

@Composable
fun WebCallPanel(
    ring: WebRing?, talk: WebTalk?, output: Output, lines: List<Said>, passing: Boolean,
    answer: (WebRing) -> Unit, pass: (WebRing) -> Unit, mute: () -> Unit, speaker: (Boolean) -> Unit, leave: () -> Unit,
) {
    val id = ring?.id ?: talk?.id ?: return
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(id) { while (true) { now = System.currentTimeMillis(); delay(500) } }
    // Back can't hang up on anyone. The phone's Home button leaves the call going.
    BackHandler { if (ring == null && talk?.step == Step.OVER) leave() }
    Surface(Modifier.fillMaxSize(), color = Color.White) {
        Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row {
                Text(webState(ring, talk), Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = Strong, color = Blue)
                if (ring == null && talk?.step == Step.ON) Text(clock((now - talk.began) / 1000), style = Strong, color = Muted)
            }
            Text("Website visitor", style = Heading)
            Box(Modifier.weight(1f).fillMaxWidth()) { Words(id, lines, "Visitor") }
            Text(webSays(ring, talk), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = Body, color = if (ring?.why != null) Red else Ink)
            when {
                ring != null -> {
                    Action("Answer", !passing, Blue) { answer(ring) }
                    Second("Can't talk now", !passing) { pass(ring) }
                }
                talk?.step == Step.OVER -> Action("Close", true, onClick = leave)
                else -> {
                    if (talk?.step == Step.ON) {
                        Second(if (talk.muted) "Unmute" else "Mute", onClick = mute)
                        output.headset?.let { Second(if (output.speaker) "Switch to $it" else "Switch to the speaker") { speaker(!output.speaker) } }
                    }
                    Action("Hang up", true, Red, leave)
                }
            }
        }
    }
}

@Composable
private fun Second(words: String, enabled: Boolean = true, onClick: () -> Unit) =
    OutlinedButton(onClick, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = enabled, shape = RoundedCornerShape(12.dp), colors = outlined()) { Text(words, style = Strong) }

// The same words as the web page (drawWeb() in worker/src/page.html).
fun webState(ring: WebRing?, talk: WebTalk?) = when {
    ring != null -> "Calling now"
    talk?.step == Step.ON -> if (talk.muted) "You're on a call, muted" else "You're on a call"
    talk?.step == Step.CONNECTING -> "Connecting…"
    else -> "Website call"
}

fun webSays(ring: WebRing?, talk: WebTalk?) = when {
    ring != null -> ring.why ?: "They asked your assistant for you. If you don't answer, they can leave a message."
    talk?.step == Step.OVER -> talk.why
    talk?.step == Step.CONNECTING && talk.take -> "The assistant is telling them you're joining."
    else -> "This part isn't written down."
}
