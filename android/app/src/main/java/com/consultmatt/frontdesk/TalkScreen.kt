package com.consultmatt.frontdesk

import android.Manifest
import android.content.pm.PackageManager
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext

/** [start] saves any changes first, then starts the session with what to test. */
@Composable
fun TalkToDraft(showing: Boolean, enabled: Boolean, start: (TalkSession) -> Unit) {
    val context = LocalContext.current
    var talk by remember { mutableStateOf(Talk()) }
    var session by remember { mutableStateOf<TalkSession?>(null) }
    val begin by rememberUpdatedState(start)
    fun go() {
        session?.stop()
        var mine: TalkSession? = null
        mine = TalkSession(PhoneSound()) { next -> context.mainExecutor.execute { if (session === mine) talk = next } }
        session = mine
        talk = Talk(running = true, state = "Saving and connecting…")
        begin(mine)
    }
    var refused by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        refused = !allowed
        if (allowed) go()
    }
    // A test costs voice time, so it stops as soon as the screen is left or put away.
    DisposableEffect(showing) { onDispose { session?.stop() } }
    // And the phone stays awake while one runs.
    val window = (context as? ComponentActivity)?.window
    DisposableEffect(talk.running) {
        if (talk.running) window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }

    Text("Or talk to it", style = Heading)
    Text("Talk as the caller. It answers in the draft's voice, as the number and day above. Nothing is saved, and nobody is rung.", style = Small, color = Muted)
    Text("Up to 3 minutes, 5 times a day. It costs about what a call does. Headphones stop it hearing itself.", style = Small, color = Muted)
    if (talk.running) Action("Stop", true, Red) { session?.stop() }
    else Action("Start talking", enabled) {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) go() else ask.launch(Manifest.permission.RECORD_AUDIO)
    }
    if (refused) Text("The microphone isn't allowed. Allow it for Front Desk in the phone's settings and try again.", style = Strong, color = Red)
    if (talk.state.isNotEmpty()) Text(talk.state, style = Strong)
    if (talk.error.isNotEmpty()) Text(talk.error, style = Strong, color = Red)
    for (line in talk.lines) {
        if (line.who.isEmpty()) Text(line.text, style = Small)
        else Card {
            Text(line.who, style = Strong, color = if (line.who == "Assistant") Blue else Muted)
            Text(line.text, style = Body)
        }
    }
}
