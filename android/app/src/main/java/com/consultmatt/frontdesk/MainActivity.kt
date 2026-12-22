package com.consultmatt.frontdesk

import android.content.Context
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
    private var showing by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val api = Api(PhoneJar(applicationContext))
        setContent { App(api, showing) }
    }

    // The screens only ask the server while you can see them.
    override fun onStart() {
        super.onStart()
        showing = true
    }

    override fun onStop() {
        showing = false
        super.onStop()
    }
}
