package com.consultmatt.frontdesk

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// docs/DESIGN.md, "Look" and "Direction".
internal val Ink = Color(0xFF14161A)
internal val Muted = Color(0xFF5C616B)
private val Panel = Color(0xFFF4F4F2)
internal val Line = Color(0xFFE6E6E2)
internal val Blue = Color(0xFF1F4FE0)
internal val Red = Color(0xFFB3261E)

private val Figtree = FontFamily(
    Font(R.font.figtree_regular), Font(R.font.figtree_semibold, FontWeight.SemiBold), Font(R.font.figtree_bold, FontWeight.Bold),
)

internal fun style(size: Int, weight: FontWeight = FontWeight.Normal) =
    TextStyle(fontFamily = Figtree, fontSize = size.sp, lineHeight = (size * 1.35f).sp, fontWeight = weight)

internal val Title = style(34, FontWeight.Bold)
internal val Heading = style(24, FontWeight.Bold)
internal val Body = style(16)
internal val Strong = style(16, FontWeight.SemiBold)
internal val Small = style(14)

@Composable
fun App(api: Api, showing: Boolean, alerts: Alerts, notes: Notes, texts: Texts, web: WebCalls, opened: String?, taken: () -> Unit) {
    var signedIn by remember { mutableStateOf(api.signedIn) }
    var onLine by rememberSaveable { mutableStateOf(false) }
    var onWho by rememberSaveable { mutableStateOf(false) } // "Who answers", inside Business line
    var filter by rememberSaveable { mutableStateOf("all") }
    var person by rememberSaveable { mutableStateOf<String?>(null) } // whose history is open
    var call by rememberSaveable { mutableStateOf<String?>(null) } // and which call of theirs
    var held by remember { mutableStateOf(Held()) }
    var searching by rememberSaveable { mutableStateOf(false) }
    var fromSearch by rememberSaveable { mutableStateOf(false) } // so the way back leads to the results
    var sought by remember { mutableStateOf(Sought()) }
    var assisting by rememberSaveable { mutableStateOf(false) }
    var editing by rememberSaveable(stateSaver = EditingSaver) { mutableStateOf<Editing?>(null) } // kept across tabs
    var live by remember { mutableStateOf(Live()) }
    LaunchedEffect(opened) {
        if (opened != null) {
            person = opened; call = null; onLine = false; searching = false; assisting = false; fromSearch = false
            taken()
        }
    }
    MaterialTheme(
        colorScheme = lightColorScheme(
            primary = Ink, onPrimary = Color.White, background = Color.White, surface = Color.White,
            onSurface = Ink, onSurfaceVariant = Muted, outline = Color(0xFFCFCFCA), error = Red,
        ),
        typography = Typography(bodyLarge = Body, bodyMedium = Small, labelLarge = Strong),
    ) {
        Surface(Modifier.fillMaxSize(), color = Color.White) {
            Box(Modifier.safeDrawingPadding().imePadding()) {
                val signedOut = {
                    alerts.turnOff()
                    notes.forget()
                    texts.forget()
                    web.signOut()
                    signedIn = false; onLine = false; filter = "all"; person = null; call = null; held = Held()
                    searching = false; fromSearch = false; sought = Sought()
                    assisting = false; editing = null; live = Live()
                }
                val joinWeb = joinWith(web)
                if (signedIn) FollowLive(api, showing, live, notes, signedOut)
                Column(Modifier.fillMaxSize()) {
                if (signedIn && live.waiting && web.talk == null) LiveBar { live.hidden = emptySet() }
                Box(Modifier.weight(1f)) {
                when {
                    !signedIn -> SignIn(api) { signedIn = true; web.standBy() }
                    onLine && onWho -> {
                        BackHandler { onWho = false }
                        WhoScreen(api, showing, back = { onWho = false }, signedOut = signedOut)
                    }
                    onLine -> {
                        BackHandler { onLine = false }
                        LineScreen(api, showing, alerts, back = { onLine = false }, signedOut = signedOut, openWho = { onWho = true })
                    }
                    person != null -> {
                        val back = { if (call != null && !fromSearch) call = null else { person = null; call = null; fromSearch = false } }
                        BackHandler(onBack = back)
                        val backTo = if (fromSearch) "search" else if (call != null) "conversation" else "inbox"
                        key(person, call) { HistoryScreen(api, showing, notes, texts, person!!, call, backTo, back, openCall = { call = it }, signedOut = signedOut, unsaved = editing?.dirty == true) }
                    }
                    else -> Column(Modifier.fillMaxSize()) {
                        Box(Modifier.weight(1f)) {
                            if (assisting) {
                                BackHandler { assisting = false }
                                AssistantScreen(api, showing, !web.busy, editing, change = { editing = it }, signedOut = signedOut)
                            } else if (searching) {
                                BackHandler { searching = false }
                                SearchScreen(api, showing, sought, signedOut = signedOut, open = { hit ->
                                    person = hit.conversation
                                    call = hit.id.takeIf { it.startsWith("CA") }
                                    fromSearch = true
                                })
                            } else InboxScreen(api, showing, alerts, held, filter, pick = { filter = it }, openLine = { onLine = true; onWho = false }, open = { person = it }, signedOut = signedOut)
                        }
                        Tabs(if (assisting) "Assistant" else if (searching) "Search" else "Inbox") { searching = it == "Search"; assisting = it == "Assistant" }
                    }
                }
                }
                }
                live.ended.firstOrNull { signedIn && live.shown == null && web.ring == null && web.talk == null && !notes.isClosed(it.id) }?.let { ended ->
                    key(ended.id) {
                        AfterCall(api, live, ended, notes, signedOut) {
                            person = ended.conversation; call = null; onLine = false; searching = false; assisting = false; fromSearch = false
                        }
                    }
                }
                // A live call shows on top of any screen. The screen underneath stays as it was.
                live.shown?.takeIf { signedIn }?.let { call -> LiveScreen(api, call, live.behind, joinWeb = { joinWeb(it, null) }) { live.hide(call) } }
                // A website call is above that. What was said stays readable once the assistant is off.
                val visitor = web.ring?.id ?: web.talk?.id
                if (signedIn && visitor != null) {
                    var said by remember(visitor) { mutableStateOf(emptyList<Said>()) }
                    LaunchedEffect(visitor, live.calls) { live.calls.firstOrNull { it.id == visitor }?.let { said = it.lines } }
                    LaunchedEffect(visitor, web.talk?.step) { if (web.talk?.step == Step.ON) live.hidden = live.hidden + visitor }
                    WebCallScreen(api, web, said, joinWeb)
                }
            }
        }
    }
}

/** Comes up by itself when you hang up, until you save a note or close it. */
@Composable
private fun AfterCall(api: Api, live: Live, ended: Ended, notes: Notes, signedOut: () -> Unit, open: () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf("") }
    val close = { notes.close(ended.id) }
    EndedScreen(ended, live.nextThree, refused, busy, act = { request ->
        busy = true
        refused = ""
        scope.launch {
            val (reply, now) = withContext(Dispatchers.IO) { request(api) to api.live() }
            busy = false
            if (!api.signedIn) return@launch signedOut()
            if (!reply.ok) refused = reply.error
            if (now.ok) live.heard(now.body, notes)
        }
    }, open = { close(); open() }, close = close) { NoteBox(api, ended.id, null, notes, always = true, saved = close) }
}

@Composable
private fun Tabs(current: String, pick: (String) -> Unit) {
    Column {
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        Row {
            for (words in listOf("Inbox", "Search", "Assistant")) {
                val on = current == words
                Box(
                    Modifier.weight(1f).heightIn(min = 56.dp).clickable(role = Role.Tab) { pick(words) }.semantics { selected = on },
                    contentAlignment = Alignment.Center,
                ) { Text(words, style = if (on) style(16, FontWeight.Bold) else Body, color = if (on) Ink else Muted) }
            }
        }
    }
}

@Composable
internal fun Action(words: String, enabled: Boolean, color: Color = Ink, onClick: () -> Unit) {
    Button(
        onClick, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = enabled, shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = color),
    ) { Text(words, style = Strong) }
}

@Composable
private fun SignIn(api: Api, signedIn: () -> Unit) {
    var codeSent by remember { mutableStateOf(api.codeSent) }
    var code by rememberSaveable { mutableStateOf("") }
    var error by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun run(request: () -> Reply, done: (Reply) -> Unit) {
        busy = true
        error = ""
        scope.launch {
            val reply = withContext(Dispatchers.IO) { request() }
            busy = false
            if (!reply.ok) error = reply.error
            done(reply)
        }
    }
    val send = { run(api::sendCode) { if (it.ok) { codeSent = true; code = "" } } }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Spacer(Modifier.size(32.dp))
        Text("Front Desk", style = Title)
        Text(if (codeSent) "Type the 8-digit code from your email. It works for 10 minutes." else "We'll email you a sign-in code.", style = Body, color = Muted)
        if (codeSent) {
            OutlinedTextField(
                code, { code = it.take(12) }, Modifier.fillMaxWidth(), label = { Text("Code") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
            Action("Sign in", !busy && code.any { it.isDigit() }) {
                run({ api.enterCode(code) }) { if (it.ok) signedIn() else if (it.body.optBoolean("expired")) codeSent = false }
            }
            TextButton(send, Modifier.heightIn(min = 48.dp), enabled = !busy) { Text("Get a new code") }
        } else {
            Action("Email me a code", !busy, onClick = send)
        }
        if (error.isNotEmpty()) Text(error, style = Strong, color = Red)
    }
}

/** What the inbox last showed, kept while a history is open so coming back doesn't start over. */
private class Held {
    var inbox by mutableStateOf<Inbox?>(null)
    var drawn by mutableStateOf("") // the filter the list on screen belongs to
    var updated by mutableStateOf(0L)
    val list = LazyListState()
}

@Composable
private fun InboxScreen(
    api: Api, showing: Boolean, alerts: Alerts, held: Held, filter: String,
    pick: (String) -> Unit, openLine: () -> Unit, open: (String) -> Unit, signedOut: () -> Unit,
) {
    var error by remember { mutableStateOf("") }
    var again by remember { mutableIntStateOf(0) }
    LaunchedEffect(filter, showing, again) {
        while (showing) {
            val reply = withContext(Dispatchers.IO) { api.inbox(filter) }
            if (!api.signedIn) return@LaunchedEffect signedOut()
            if (reply.ok) {
                val fresh = inboxOf(reply.body)
                // If the line's setting couldn't be read, keep what the screen showed.
                held.inbox = fresh.copy(lineOff = fresh.lineOff ?: held.inbox?.lineOff)
                held.drawn = filter
                alerts.saw(fresh.rows.filter { it.open })
                held.updated = System.currentTimeMillis()
                error = ""
            } else error = reply.error
            delay(30_000)
        }
    }
    InboxList(held.inbox, filter, held.drawn, error, held.updated, pick, openLine, open, held.list) { again++ }
}

@Composable
fun InboxList(
    inbox: Inbox?, filter: String, drawn: String, error: String, updated: Long,
    pick: (String) -> Unit, openLine: () -> Unit, open: (String) -> Unit, list: LazyListState = LazyListState(), retry: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.padding(start = 20.dp, end = 16.dp, top = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Inbox", Modifier.weight(1f), style = Title)
            Box(
                Modifier.size(48.dp).clip(CircleShape).background(Ink).clickable(onClickLabel = "Business line", role = Role.Button, onClick = openLine),
                contentAlignment = Alignment.Center,
            ) { Text("M", style = Strong, color = Color.White) }
        }
        if (inbox?.lineOff == true) Text(
            "Your line is off. Tap to turn it on.",
            Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp))
                .background(Red).clickable(role = Role.Button, onClick = openLine).padding(14.dp),
            style = Strong, color = Color.White,
        )
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((value, words, count) in listOf(Triple("all", "All", 0), Triple("needs", "Needs you", inbox?.needs ?: 0), Triple("missed", "Missed", inbox?.missed ?: 0))) {
                val on = filter == value
                Box(
                    Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(if (on) Ink else Color.White)
                        .border(1.dp, if (on) Ink else Color(0xFFCFCFCA), RoundedCornerShape(12.dp))
                        .clickable(role = Role.Tab) { pick(value) }.semantics { selected = on }.padding(horizontal = 16.dp),
                    contentAlignment = Alignment.Center,
                ) { Text(if (count > 0) "$words $count" else words, style = Strong, color = if (on) Color.White else Ink) }
            }
        }
        if (error.isNotEmpty()) Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stale(error, updated), Modifier.weight(1f), style = Small, color = Red)
            TextButton(retry, Modifier.heightIn(min = 48.dp)) { Text("Try again") }
        }
        when {
            // Never show one filter's list under another's name.
            inbox == null || drawn != filter -> if (error.isEmpty()) Note("Loading…")
            inbox.rows.isEmpty() -> Note(mapOf("needs" to "Nothing needs you.", "missed" to "No missed calls.")[filter] ?: "No calls yet.")
            else -> LazyColumn(Modifier.fillMaxSize(), list) { items(inbox.rows, key = { it.id }) { CallerRow(it) { open(it.id) } } }
        }
    }
}

@Composable
private fun Note(words: String) = Text(words, Modifier.padding(20.dp), style = Body, color = Muted)

@Composable
private fun CallerRow(row: Row, open: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open).semantics(mergeDescendants = true) {}.padding(horizontal = 20.dp, vertical = 13.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.size(48.dp)) {
            Box(Modifier.fillMaxSize().clip(CircleShape).background(Color(0xFFECECE8)), contentAlignment = Alignment.Center) { Text(row.initials, style = Strong) }
            // The assistant's mark. The words beside it say the same.
            if (row.tone == Tone.ASSISTANT) Box(Modifier.size(18.dp).align(Alignment.BottomEnd).clip(RoundedCornerShape(6.dp)).background(Blue))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(row.who, Modifier.weight(1f), style = style(17, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(time(row.at), style = Small, color = Muted)
            }
            // What the caller wants is the strongest text in the row.
            row.reason?.let { Text(it, style = Strong, maxLines = 3, overflow = TextOverflow.Ellipsis) }
            Text(row.outcome, style = style(14, FontWeight.SemiBold), color = when (row.tone) {
                Tone.ASSISTANT -> Blue
                Tone.OWNER -> Ink
                Tone.MISSED -> Red
                Tone.PLAIN -> Muted
            })
            if (row.urgent || row.open) Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (row.urgent) Tag("Urgent", Red)
                if (row.open) Tag("Needs you", Ink)
            }
        }
    }
}

@Composable
internal fun Tag(words: String, color: Color) =
    Text(words, Modifier.clip(RoundedCornerShape(6.dp)).background(color).padding(horizontal = 8.dp, vertical = 2.dp), style = style(13, FontWeight.SemiBold), color = Color.White)

@Composable
private fun LineScreen(api: Api, showing: Boolean, alerts: Alerts, back: () -> Unit, signedOut: () -> Unit, openWho: () -> Unit) {
    var off by remember { mutableStateOf<Boolean?>(null) } // only what the server has said
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var again by remember { mutableIntStateOf(0) }
    var updated by remember { mutableStateOf(0L) }
    val scope = rememberCoroutineScope()
    fun took(reply: Reply) {
        if (reply.ok) {
            off = lineOff(reply.body)
            updated = System.currentTimeMillis()
        }
        error = if (reply.ok) "" else reply.error
        if (!api.signedIn) signedOut()
    }
    LaunchedEffect(showing, again) {
        if (!showing) return@LaunchedEffect
        busy = true
        took(withContext(Dispatchers.IO) { api.line() })
        busy = false
    }
    LinePanel(off, busy, error, back, updated = updated, retry = { again++ }, set = { want ->
        busy = true
        scope.launch {
            val reply = withContext(Dispatchers.IO) { api.setLineOff(want) }
            took(reply)
            busy = false
            // The change may have reached the server even so. Ask what it has now.
            if (reply.status == 0) {
                off = null
                again++
            }
        }
    }, signOut = {
        busy = true
        scope.launch {
            val reply = withContext(Dispatchers.IO) { api.signOut() }
            busy = false
            if (!api.signedIn) signedOut() else error = reply.error
        }
    }, usage = { UsageCard(api, showing) }, alerts = { AlertsCard(alerts, showing) }, openWho = openWho)
}

@Composable
fun LinePanel(off: Boolean?, busy: Boolean, error: String, back: () -> Unit, retry: () -> Unit, set: (Boolean) -> Unit, signOut: () -> Unit, usage: @Composable () -> Unit = {}, alerts: @Composable () -> Unit = {}, updated: Long = 0, openWho: () -> Unit = {}) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        TextButton(back, Modifier.sizeIn(minHeight = 48.dp)) { Text("Back to inbox") }
        Text("Business line", style = Heading)
        val shape = RoundedCornerShape(14.dp)
        Column(
            Modifier.fillMaxWidth().clip(shape).background(if (off == true) Color(0xFFFDF0EF) else Color.White)
                .border(if (off == true) 2.dp else 1.dp, if (off == true) Red else Line, shape).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (off == null) Text(if (busy) "Checking your line…" else "Couldn't check your line.", style = Body)
            else {
                Text(if (off) "Your line is off" else "Your line is on", style = style(20, FontWeight.Bold), color = if (off) Red else Ink)
                Text(
                    if (off) "Callers hear a short message and can leave voicemail. Your cell doesn't ring and the assistant doesn't answer. Twilio still charges a little for these calls. Call back still works."
                    else "Turn it off to stop calls from using assistant time or ringing your cell. Callers can still leave voicemail.",
                    style = Small, color = Muted,
                )
                Action(if (off) "Turn line on" else "Turn line off", !busy) { set(!off) }
            }
        }
        // The switch above may be old news. Say from when.
        if (error.isNotEmpty()) Text(stale(error, if (off != null) updated else 0), style = Strong, color = Red)
        if ((off == null || error.isNotEmpty()) && !busy) Action("Try again", true, onClick = retry)
        Action("Who answers", true, onClick = openWho)
        usage()
        alerts()
        Text("Limits, blocked numbers and the cost breakdown are on the website.", style = Small, color = Muted)
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Panel).padding(16.dp)) {
            TextButton(signOut, Modifier.heightIn(min = 48.dp), enabled = !busy) { Text("Sign out of this phone", color = Red) }
        }
    }
}

@Composable
private fun UsageCard(api: Api, showing: Boolean) {
    var meters by remember { mutableStateOf(emptyList<Meter>()) }
    var error by remember { mutableStateOf("") }
    LaunchedEffect(showing) {
        if (!showing) return@LaunchedEffect
        val reply = withContext(Dispatchers.IO) { api.usage() }
        if (reply.ok) meters = metersOf(reply.body)
        error = if (reply.ok) "" else usageError(reply)
    }
    UsagePanel(meters, error)
}

@Composable
fun UsagePanel(meters: List<Meter>, error: String) {
    Column(Modifier.fillMaxWidth().border(1.dp, Line, RoundedCornerShape(14.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Used and left", style = style(20, FontWeight.Bold))
        if (error.isNotEmpty()) Text(if (meters.isEmpty()) error else "$error These may be out of date.", style = Small, color = Red)
        else if (meters.isEmpty()) Text("Checking…", style = Small, color = Muted)
        for (m in meters) Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(m.name, style = style(14, FontWeight.SemiBold), color = Muted)
            Text(m.figure, style = Strong)
            // The words above say the same, so the bar is only for the eye.
            m.share?.let { share ->
                Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(Color(0xFFD9D9D4))) {
                    Box(Modifier.fillMaxWidth(share).height(10.dp).background(Ink))
                }
            }
            Text(m.note, style = Small, color = Muted)
        }
    }
}

@Composable
private fun AlertsCard(alerts: Alerts, showing: Boolean) {
    var on by remember { mutableStateOf(alerts.on) }
    // Read again on coming back, in case it was changed in the phone's settings.
    var blocked by remember(showing) { mutableStateOf(alerts.blocked) }
    fun turnOn() {
        alerts.turnOn()
        on = true
        blocked = alerts.blocked
    }
    // Android 13 and later ask before an app may notify.
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { turnOn() }
    Column(
        Modifier.fillMaxWidth().border(1.dp, Line, RoundedCornerShape(14.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(if (on) "Message alerts are on" else "Message alerts are off", style = style(20, FontWeight.Bold))
        Text("This phone checks for new messages about every 15 minutes, sometimes longer. It isn't instant yet.", style = Small, color = Muted)
        if (on && blocked) Text("Android is blocking them. Allow notifications for Front Desk in the phone's settings.", style = Strong, color = Red)
        Action(if (on) "Turn alerts off" else "Turn alerts on", true) {
            if (on) {
                alerts.turnOff()
                on = false
            } else if (Build.VERSION.SDK_INT >= 33 && blocked) ask.launch(Manifest.permission.POST_NOTIFICATIONS)
            else turnOn()
        }
    }
}
