package com.consultmatt.frontdesk

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

const val SERVER = "https://fd.consult-matt.com"
const val SESSION = "__Host-session"
const val CODE = "__Host-code"

/** Where the two sign-in cookies are kept. */
interface Jar {
    fun get(name: String): String?
    fun put(name: String, value: String, seconds: Long)
}

/** What the server said. Status 0 means it couldn't be reached. */
class Reply(val status: Int, val body: JSONObject) {
    val ok get() = status == 200
    val error: String get() = body.optString("error").ifEmpty { "Something went wrong. Try again in a minute." }
}

/** The same requests the web page makes, with the same sign-in. Blocking: call it off the main thread. */
class Api(private val jar: Jar, internal val server: String = SERVER) {
    internal val session get() = jar.get(SESSION)
    val signedIn get() = jar.get(SESSION) != null
    val codeSent get() = jar.get(CODE) != null

    fun sendCode() = ask("POST", "/api/code")
    fun enterCode(code: String) = ask("POST", "/api/session", JSONObject().put("code", code))
    fun inbox(filter: String) = ask("GET", "/api/inbox?filter=$filter")
    fun search(q: String) = ask("POST", "/api/search", JSONObject().put("q", q))
    fun line() = ask("GET", "/api/line")
    fun usage() = ask("GET", "/api/usage")
    fun live() = ask("GET", "/api/live")
    fun takeOver(sid: String) = ask("POST", "/api/calls/$sid/takeover")
    fun handOff(sid: String) = ask("POST", "/api/calls/$sid/handoff")
    /** "Can't talk now": the visitor can leave a message. [round] says which ring, so a late tap can't stop another. */
    fun passOn(sid: String, round: Int) = ask("POST", "/api/calls/$sid/ring", JSONObject().put("action", "assistant").put("round", round))
    fun conversation(id: String) = ask("GET", "/api/conversations/$id")
    /** [id] names this text, so asking twice sends it once. */
    fun sendText(conversation: String, id: String, body: String) = ask("POST", "/api/conversations/$conversation/text", JSONObject().put("id", id).put("body", body))
    fun call(sid: String) = ask("GET", "/api/calls/$sid")
    /** [was] is the note this one started from, so an old screen can't replace a newer one unseen. */
    fun saveNote(sid: String, note: String, was: String?) = ask("PUT", "/api/calls/$sid/note", JSONObject().put("note", note).put("was", was ?: JSONObject.NULL))
    fun setDone(message: String, done: Boolean) = ask(if (done) "PUT" else "DELETE", "/api/messages/$message/done")

    /** Sends the time on the button, so a tap on an old screen can't set a different day. */
    fun remind(sid: String, at: Long) = ask("PUT", "/api/calls/$sid/reminder", JSONObject().put("at", at))
    fun cancelReminder(sid: String) = ask("DELETE", "/api/calls/$sid/reminder")

    /** Says which way, so a tap on an old screen can't flip the line back. */
    fun setLineOff(off: Boolean) = setLine("off", off)
    fun setLine(name: String, value: Any) = ask("PUT", "/api/line", JSONObject().put("name", name).put("value", value))
    fun favorite(number: String, add: Boolean) = ask(if (add) "PUT" else "DELETE", "/api/line/favorites", JSONObject().put("number", number))

    fun setup() = ask("GET", "/api/setup")

    /** [base] is the draft the screen was showing, so it can't save over newer work. */
    fun saveDraft(data: JSONObject, base: Long?) = ask("PUT", "/api/setup/draft", JSONObject().put("data", data).put("base", base ?: JSONObject.NULL))
    fun publish(draft: Long) = ask("POST", "/api/setup/publish", JSONObject().put("draft", draft))
    fun describeRule(text: String, groups: List<String>) = ask("POST", "/api/setup/describe", JSONObject().put("text", text).put("groups", JSONArray(groups)))
    fun tryNumber(body: JSONObject) = ask("POST", "/api/setup/try", body)
    fun saveTopic(id: Int?, name: String, hint: String, retired: Boolean) =
        ask(if (id == null) "POST" else "PUT", if (id == null) "/api/topics" else "/api/topics/$id", JSONObject().put("name", name).put("hint", hint).put("retired", retired))
    fun testDraft(body: JSONObject) = ask("POST", "/api/setup/test", body)
    fun findFact(right: String) = ask("POST", "/api/setup/fix", JSONObject().put("right", right))
    fun saveFix(body: JSONObject) = ask("POST", "/api/setup/fix/save", body)
    fun useAgain(version: Long) = ask("POST", "/api/setup/versions/$version/live")

    /** A saved sample of one voice, or nothing if it didn't come. */
    fun voiceSample(id: String): ByteArray? {
        val session = jar.get(SESSION) ?: return null
        return try {
            val http = URL("$server/api/voices/$id").openConnection() as HttpURLConnection
            try {
                http.connectTimeout = 15_000
                http.readTimeout = 20_000
                http.instanceFollowRedirects = false
                http.setRequestProperty("Cookie", "$SESSION=$session")
                if (http.responseCode == 200) http.inputStream.use { it.readBytes() } else null
            } finally {
                http.disconnect()
            }
        } catch (e: IOException) {
            null
        }
    }

    /** Signs out this phone on the server too. */
    fun signOut(): Reply {
        val list = ask("GET", "/api/devices")
        val devices = list.body.optJSONArray("devices") ?: return list
        val mine = (0 until devices.length()).map { devices.getJSONObject(it) }.firstOrNull { it.getBoolean("thisOne") } ?: return list
        return ask("DELETE", "/api/devices/${mine.getLong("id")}")
    }

    private fun ask(method: String, path: String, body: JSONObject? = null): Reply {
        val session = jar.get(SESSION)
        try {
            val http = URL(server + path).openConnection() as HttpURLConnection
            try {
                http.requestMethod = method
                http.connectTimeout = 15_000
                http.readTimeout = 20_000
                http.instanceFollowRedirects = false // the cookies go to this server and nowhere else
                http.useCaches = false
                http.setRequestProperty("User-Agent", "FrontDeskApp (Android)")
                // The server refuses changes that don't come from its own address.
                http.setRequestProperty("Origin", server)
                val cookies = listOf(SESSION, CODE).mapNotNull { name -> jar.get(name)?.let { "$name=$it" } }
                if (cookies.isNotEmpty()) http.setRequestProperty("Cookie", cookies.joinToString("; "))
                if (body != null) {
                    http.doOutput = true
                    http.setRequestProperty("Content-Type", "application/json")
                    http.outputStream.use { it.write(body.toString().toByteArray()) }
                }
                val status = http.responseCode
                for ((header, values) in http.headerFields) if (header.equals("set-cookie", ignoreCase = true)) values.forEach(::keep)
                val text = (if (status < 400) http.inputStream else http.errorStream)?.bufferedReader()?.use { it.readText() }
                // Signed out somewhere else. A sign-in made since this request was sent is left alone.
                if (status == 401 && session != null && jar.get(SESSION) == session) jar.put(SESSION, "", 0)
                return Reply(status, JSONObject(text ?: "{}"))
            } finally {
                http.disconnect()
            }
        } catch (e: IOException) {
            return Reply(0, JSONObject().put("error", "Can't reach Front Desk. Check your connection."))
        } catch (e: JSONException) {
            return Reply(0, JSONObject().put("error", "Front Desk sent something unreadable. Try again."))
        }
    }

    private fun keep(header: String) {
        val parts = header.split(";").map { it.trim() }
        val name = parts[0].substringBefore("=")
        if (name != SESSION && name != CODE) return
        val seconds = parts.firstNotNullOfOrNull { it.lowercase().removePrefix("max-age=").takeIf { n -> n != it.lowercase() }?.toLongOrNull() } ?: 0
        jar.put(name, parts[0].substringAfter("="), seconds)
    }
}
