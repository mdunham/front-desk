package com.consultmatt.frontdesk

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** The live words, kept for as long as you're signed in. */
class Live {
    var calls by mutableStateOf(emptyList<OnAir>())
    var hidden by mutableStateOf(emptySet<String>())
    var behind by mutableStateOf(false)
    var ended by mutableStateOf(emptyList<Ended>())
    var nextThree by mutableStateOf(0L)
    val shown get() = calls.firstOrNull { it.id !in hidden }
    val waiting get() = shown == null && calls.any { it.ended == null }
    fun heard(reply: JSONObject, notes: Notes) {
        calls = heardLive(calls, reply, hidden, System.currentTimeMillis())
        nextThree = reply.optLong("nextThree")
        ended = endedCalls(ended, reply, notes)
    }
    fun hide(call: OnAir) = if (call.ended == null) hidden = hidden + call.id else calls = calls - call
}

/** Asks every 2 seconds during a call and every 6 otherwise, only while the app is on screen. */
@Composable
fun FollowLive(api: Api, showing: Boolean, live: Live, notes: Notes, signedOut: () -> Unit) {
    LaunchedEffect(showing) {
        while (showing) {
            val reply = withContext(Dispatchers.IO) { api.live() }
            if (!api.signedIn) return@LaunchedEffect signedOut()
            live.behind = !reply.ok
            if (reply.ok) live.heard(reply.body, notes)
            delay(if (live.calls.any { it.ended == null }) 2_000 else 6_000)
        }
    }
}

/** What brings a hidden call back. */
@Composable
fun LiveBar(show: () -> Unit) = Text(
    "Live call · Show",
    Modifier.fillMaxWidth().background(Blue).clickable(role = Role.Button, onClick = show).heightIn(min = 48.dp).padding(horizontal = 20.dp, vertical = 13.dp),
    style = Strong, color = Color.White,
)

@Composable
fun LiveScreen(api: Api, call: OnAir, behind: Boolean, joinWeb: (String) -> Unit, hide: () -> Unit) {
    val scope = rememberCoroutineScope()
    var asking by remember(call.id, call.mine) { mutableStateOf(false) }
    var asked by remember(call.id, call.mine) { mutableStateOf(false) } // until the next answer says it's ringing
    var refused by remember(call.id, call.mine) { mutableStateOf<String?>(null) }
    LaunchedEffect(call.ringing) { if (call.ringing) asked = false }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(call.id) { while (true) { now = System.currentTimeMillis(); delay(1_000) } }
    BackHandler(onBack = hide)
    Surface(Modifier.fillMaxSize(), color = Color.White) {
        Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (call.mine) "You're on a call" else if (call.ended == null) "Assistant is on the call" else "The assistant is off this call",
                    Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = Strong, color = Blue,
                )
                Text(elapsed(call, now), style = Strong, color = Muted)
            }
            Text(call.who, style = Heading)
            Box(Modifier.weight(1f).fillMaxWidth()) { Words(call.id to call.mine, call.lines, call.caller) }
            val shown = call.copy(ringing = call.ringing || asked)
            Text(liveNote(shown, behind, refused), style = Small, color = if (behind && call.ended == null) Red else Muted)
            // The assistant stays on until you press 1 on your cell, so a tap by mistake changes nothing.
            if (call.ended == null) Action(if (call.mine) "Hand off to the assistant" else "Take over the call", !asking && !shown.ringing, Blue) {
                if (call.web) return@Action joinWeb(call.id) // no phone in this: he talks from this screen
                asking = true
                refused = null
                scope.launch {
                    val reply = withContext(Dispatchers.IO) { if (call.mine) api.handOff(call.id) else api.takeOver(call.id) }
                    asking = false
                    if (!reply.ok) refused = reply.error else if (!call.mine) asked = true
                }
            }
            Action(if (call.ended == null) "Hide" else "Close", true, onClick = hide)
        }
    }
}

/** What was said so far. It follows the newest words, unless you've scrolled back to read. [of] is whose they are. */
@Composable
internal fun Words(of: Any, lines: List<Said>, caller: String) = key(of) {
    val list = rememberLazyListState()
    var follow by remember { mutableStateOf(true) }
    LaunchedEffect(list.isScrollInProgress) { if (!list.isScrollInProgress && list.layoutInfo.totalItemsCount > 0) follow = !list.canScrollForward }
    LaunchedEffect(lines) { if (follow && lines.isNotEmpty()) list.scrollToItem(lines.lastIndex, Int.MAX_VALUE / 2) }
    LazyColumn(Modifier.fillMaxSize(), list, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        itemsIndexed(lines) { _, line ->
            val assistant = line.who == "Assistant"
            Column(Modifier.semantics(mergeDescendants = true) {}) {
                Text(if (assistant) "Assistant" else caller, style = Small, color = if (assistant) Blue else Muted)
                Text(line.words, style = style(17))
            }
        }
    }
}
