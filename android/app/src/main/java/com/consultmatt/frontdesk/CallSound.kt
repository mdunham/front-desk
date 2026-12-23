package com.consultmatt.frontdesk

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper

private val HEADSETS = setOf(
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_HEARING_AID, 26, // 26 is TYPE_BLE_HEADSET, from Android 12
)

/**
 * The sound of a website call. The phone is put in its call mode, which cancels echo best. It uses a headset
 * if one is connected, and the loudspeaker otherwise. Never the earpiece: a cheek on the screen could hang up.
 */
class PhoneCallSound(context: Context, private val show: (Output) -> Unit) : CallSound {
    private val sound = PhoneSound(speaks = 16_000, call = true)
    private val audio = context.getSystemService(AudioManager::class.java)
    private val quiet = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()).build()
    private var speaker = false // he asked for it over his headset
    private var over = false
    private val plugged = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = route()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = route()
    }

    override fun listen(send: (ByteArray) -> Unit): Boolean {
        audio.requestAudioFocus(quiet) // music stops
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        route()
        audio.registerAudioDeviceCallback(plugged, Handler(Looper.getMainLooper()))
        return sound.listen(send)
    }

    private fun route() {
        if (over) return
        if (Build.VERSION.SDK_INT >= 31) {
            val all = audio.availableCommunicationDevices
            val headset = all.firstOrNull { it.type in HEADSETS }
            val to = headset.takeIf { !speaker } ?: all.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            if (to != null) audio.setCommunicationDevice(to)
            show(Output(headset?.productName?.toString(), to != headset || headset == null))
        } else {
            val headset = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull { it.type in HEADSETS }
            val wireless = headset?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO && !speaker
            @Suppress("DEPRECATION")
            run {
                if (wireless) audio.startBluetoothSco() else audio.stopBluetoothSco()
                audio.isBluetoothScoOn = wireless
                audio.isSpeakerphoneOn = speaker || headset == null
            }
            show(Output(headset?.productName?.toString(), speaker || headset == null))
        }
    }

    override fun useSpeaker(on: Boolean) {
        speaker = on
        route()
    }

    override fun play(pcm: ByteArray) = sound.play(pcm)
    override fun hush() = sound.hush()

    override fun stop(finish: Boolean) {
        if (over) return
        over = true
        sound.stop(finish)
        audio.unregisterAudioDeviceCallback(plugged)
        if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
        else @Suppress("DEPRECATION") run {
            audio.stopBluetoothSco()
            audio.isBluetoothScoOn = false
            audio.isSpeakerphoneOn = false
        }
        audio.mode = AudioManager.MODE_NORMAL
        audio.abandonAudioFocusRequest(quiet)
    }
}

/** The phone's own ringtone, as loud as its ring volume. Silent when the phone is. */
class PhoneBell(private val context: Context) : Bell {
    private var tone: Ringtone? = null

    override fun start() {
        if (tone != null) return
        tone = RingtoneManager.getRingtone(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))?.apply {
            audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build()
            isLooping = true
            play()
        }
    }

    override fun stop() {
        tone?.stop()
        tone = null
    }
}
