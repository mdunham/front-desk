package com.consultmatt.frontdesk

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** One call or text that matched, and the piece of it to show. */
data class Hit(
    val id: String, val conversation: String, val who: String, val at: Long, val where: String, val assistant: Boolean,
    val text: String, val marks: List<IntRange>, val topics: String,
)

data class Hits(val query: String, val list: List<Hit>, val more: Boolean) {
    val count get() = when {
        more -> "The newest ${list.size} calls that match"
        list.isEmpty() -> "Nothing found."
        list.size == 1 -> "1 call"
        else -> "${list.size} calls"
    }
}

/** POST /api/search, with the same labels as the web page (where() in worker/src/page.html). */
fun hitsOf(query: String, body: JSONObject): Hits {
    val list = body.getJSONArray("results")
    return Hits(query, (0 until list.length()).map { i ->
        val r = list.getJSONObject(i)
        val source = r.optString("source")
        val said = r.text("who")
        val number = phone(r.optString("number"))
        val text = if (source == "number") number else r.optString("text")
        val marks = r.optJSONArray("marks")
        val topics = r.optJSONArray("topics")
        Hit(
            id = r.getString("id"), conversation = r.getString("conversation"), who = r.text("name") ?: number, at = r.getLong("at"),
            where = when (source) {
                "line" -> if (said == "Caller" || said == "Assistant") "$said said" else "${said.orEmpty()} said"
                "topic" -> "Topic"
                "message" -> "Message"
                "text" -> if (said != null) "You texted" else "Text"
                "note" -> "Your note"
                "number" -> "Phone number"
                else -> "Name"
            },
            assistant = source == "line" && said == "Assistant", text = text,
            // The number is shown formatted, so the server's positions don't fit it.
            marks = if (marks == null || source == "number") emptyList() else (0 until marks.length()).map { marks.getJSONArray(it) }
                .map { it.getInt(0).coerceIn(0, text.length) until it.getInt(1).coerceIn(0, text.length) },
            topics = if (topics == null || source == "topic") "" else (0 until topics.length()).joinToString(", ") { topics.getString(it) },
        )
    }, body.optBoolean("more"))
}

/** What was typed and found, kept while a result is open. */
class Sought {
    var query by mutableStateOf("")
    var hits by mutableStateOf<Hits?>(null)
    val list = LazyListState()
}

@Composable
fun SearchScreen(api: Api, showing: Boolean, sought: Sought, open: (Hit) -> Unit, signedOut: () -> Unit) {
    var error by remember { mutableStateOf("") }
    var again by remember { mutableIntStateOf(0) }
    val query = sought.query.trim()
    LaunchedEffect(query, showing, again) {
        error = ""
        if (!showing || query.length < 2) return@LaunchedEffect
        delay(400) // wait for a pause in the typing
        val reply = withContext(Dispatchers.IO) { api.search(query) }
        if (!api.signedIn) return@LaunchedEffect signedOut()
        if (reply.ok) sought.hits = hitsOf(query, reply.body) else error = reply.error
    }
    SearchPanel(sought.query, { sought.query = it.take(100) }, sought.hits?.takeIf { it.query == query }, error, open, sought.list) { again++ }
}

@Composable
fun SearchPanel(query: String, type: (String) -> Unit, hits: Hits?, error: String, open: (Hit) -> Unit, list: LazyListState = LazyListState(), retry: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Search", style = Title)
            OutlinedTextField(query, type, Modifier.fillMaxWidth(), label = { Text("Names, numbers or anything said") }, singleLine = true)
            when {
                query.trim().length < 2 -> Text("Names, numbers, topics, anything said, and notes. Type at least 2 characters.", style = Small, color = Muted)
                error.isNotEmpty() -> Row {
                    Text(error, Modifier.weight(1f), style = Small, color = Red)
                    TextButton(retry, Modifier.heightIn(min = 48.dp)) { Text("Try again") }
                }
                else -> Text(hits?.count ?: "Searching…", style = Small, color = Muted)
            }
        }
        if (query.trim().length >= 2 && hits != null) LazyColumn(Modifier.fillMaxSize(), list) {
            items(hits.list, key = { it.id }) { hit -> Found(hit) { open(hit) } }
        }
    }
}

@Composable
private fun Found(hit: Hit, open: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open).semantics(mergeDescendants = true) {}.padding(horizontal = 20.dp, vertical = 13.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(hit.who, Modifier.weight(1f), style = style(17, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(time(hit.at), style = Small, color = Muted)
        }
        Text(hit.where, style = style(14, FontWeight.SemiBold), color = if (hit.assistant) Blue else if (hit.where == "You texted") Ink else Muted)
        Text(buildAnnotatedString {
            append(hit.text)
            for (mark in hit.marks) if (!mark.isEmpty()) addStyle(SpanStyle(background = Color(0xFFFFE9A8), fontWeight = FontWeight.SemiBold), mark.first, mark.last + 1)
        }, style = Body)
        if (hit.topics.isNotEmpty()) Text(hit.topics, style = Small, color = Muted)
    }
}
