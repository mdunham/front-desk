package com.consultmatt.frontdesk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

private const val CHANNEL = "call"
private const val HANG_UP = "hang up"

/**
 * Keeps a website call going when he looks at another app or the screen goes off. Without it, Android silences
 * the microphone and the visitor hears nothing. It shows a notice for as long as the call lasts.
 */
class OnCall : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val web = WebCalls.of(this)
        if (intent?.action == HANG_UP) web.leave()
        if (!web.busy) {
            stopSelf()
            return START_NOT_STICKY
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Website calls", NotificationManager.IMPORTANCE_LOW))
        val open = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val notice = Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.alert).setOngoing(true)
            .setContentTitle("You're on a website call").setContentText("Tap to go back to it.")
            .setContentIntent(PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE))
            .addAction(Notification.Action.Builder(null, "Hang up", PendingIntent.getService(this, 1, Intent(this, OnCall::class.java).setAction(HANG_UP), PendingIntent.FLAG_IMMUTABLE)).build())
            .build()
        // If Android refuses, the call still works while the app is on screen.
        runCatching {
            if (Build.VERSION.SDK_INT >= 30) startForeground(1, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(1, notice)
        }
        return START_NOT_STICKY
    }

    // The app was swiped away: hang up properly, so the visitor is told at once.
    override fun onTaskRemoved(rootIntent: Intent?) = WebCalls.of(this).leave()

    companion object {
        fun keep(context: Context, on: Boolean) {
            val service = Intent(context, OnCall::class.java)
            // Started from a tap, so the app is on screen and Android allows it.
            if (on) runCatching { context.startService(service) } else context.stopService(service)
        }
    }
}
