package com.consultmatt.frontdesk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import kotlin.concurrent.thread

private const val CHANNEL = "messages"
private const val JOB = 1
private const val EVERY = 15 * 60_000L // the shortest Android allows
private const val EARLIER = 10 * 60_000L // a call that was still going on when alerts were turned on
const val OPEN = "conversation"

private fun key(row: Row) = "${row.id}@${row.at}"

/** The rows from "Needs you" worth a notification: newer than the switch, not yet seen, and not a call he took. */
fun news(rows: List<Row>, seen: List<String>, since: Long): List<Row> =
    rows.filter { it.tone != Tone.OWNER && it.at > since - EARLIER && key(it) !in seen }

fun noted(seen: List<String>, rows: List<Row>): List<String> = (seen + rows.map(::key)).distinct().takeLast(500)

/**
 * Checks now and then for new messages, and says so. It isn't instant: that needs push messages (plan 3.2).
 * Off until turned on. Signing out turns it off.
 */
class Alerts(private val context: Context) {
    private val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
    private val notes = context.getSystemService(NotificationManager::class.java)
    private val jobs = context.getSystemService(JobScheduler::class.java)
    private val since get() = prefs.getLong("since", 0)
    private val seen get() = prefs.getString("seen", "")!!.split("\n").filter { it.isNotEmpty() }

    val on get() = since > 0
    val blocked get() = !notes.areNotificationsEnabled()

    fun turnOn() = synchronized(lock) {
        prefs.edit().putLong("since", System.currentTimeMillis()).apply()
        keepChecking()
    }

    fun turnOff() = synchronized(lock) {
        jobs.cancel(JOB)
        notes.cancelAll()
        prefs.edit().clear().apply()
    }

    /** Schedules the check if it's on and Android has lost it. Scheduling again would restart its clock. */
    fun keepChecking() {
        if (!on || jobs.getPendingJob(JOB) != null) return
        jobs.schedule(
            JobInfo.Builder(JOB, ComponentName(context, AlertJob::class.java))
                .setPeriodic(EVERY).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build(),
        )
    }

    /** Already on the screen, so no need to say it again. */
    fun saw(rows: List<Row>) = synchronized(lock) {
        if (on) prefs.edit().putString("seen", noted(seen, rows).joinToString("\n")).apply()
    }

    fun announce(rows: List<Row>) = synchronized(lock) {
        // Turned off, or signed out, while the server was being asked.
        if (!on || blocked) return@synchronized
        notes.createNotificationChannel(NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_DEFAULT))
        for (row in news(rows, seen, since)) notes.notify(row.id, 0, notification(row))
        saw(rows)
    }

    private fun notification(row: Row): Notification {
        val open = Intent(context, MainActivity::class.java).setData(Uri.parse("frontdesk:${row.id}")).putExtra(OPEN, row.id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        fun build(words: String) = Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.alert)
            .setContentTitle(row.who).setContentText(words).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        // A locked screen shows who it was, and nothing of what was said.
        return build(row.reason ?: row.outcome).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(build("New message").build()).build()
    }

    private companion object { val lock = Any() }
}

class AlertJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        thread {
            val api = Api(PhoneJar(applicationContext))
            val alerts = Alerts(applicationContext)
            if (api.signedIn && alerts.on) {
                val reply = api.inbox("needs")
                if (reply.ok) runCatching { alerts.announce(inboxOf(reply.body).rows) }
            }
            if (!api.signedIn) alerts.turnOff()
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters) = false
}
