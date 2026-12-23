package com.consultmatt.frontdesk

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** The sign-in cookies, in this app's private storage. */
class PhoneJar(context: Context) : Jar {
    private val prefs = context.getSharedPreferences("sign-in", Context.MODE_PRIVATE)

    override fun get(name: String): String? =
        prefs.getString(name, null)?.takeIf { prefs.getLong("$name until", 0) > System.currentTimeMillis() }

    override fun put(name: String, value: String, seconds: Long) {
        val edit = prefs.edit()
        if (value.isEmpty() || seconds <= 0) edit.remove(name).remove("$name until")
        else edit.putString(name, value).putLong("$name until", System.currentTimeMillis() + seconds * 1000)
        edit.apply()
    }
}

class MainActivity : ComponentActivity() {
    // Outlives a turned screen, which starts this activity over while a text may still be on its way.
    private companion object { var texts: Texts? = null }

    private val web by lazy { WebCalls.of(this) }
    private var showing by mutableStateOf(false)
    private var opened by mutableStateOf<String?>(null) // the caller whose notification was tapped

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val api = Api(PhoneJar(applicationContext))
        val alerts = Alerts(applicationContext)
        val notes = Notes(getSharedPreferences("notes", Context.MODE_PRIVATE))
        val texts = texts ?: Texts(applicationContext.getSharedPreferences("texts", Context.MODE_PRIVATE)).also { texts = it }
        alerts.keepChecking()
        if (savedInstanceState == null) take(intent)
        setContent { App(api, showing, alerts, notes, texts, web, opened) { opened = null } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    // Any app can start this one, and the id goes into a request, so only a real one is taken.
    private fun take(intent: Intent) {
        opened = intent.getStringExtra(OPEN)?.takeIf { Regex("""p\d{1,15}|CA[0-9a-f]{32}""").matches(it) }
    }

    // The screens only ask the server while you can see them.
    override fun onStart() {
        super.onStart()
        showing = true
        web.standBy()
    }

    override fun onStop() {
        showing = false
        web.standDown()
        super.onStop()
    }
}
