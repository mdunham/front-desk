package com.consultmatt.frontdesk

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import java.util.concurrent.LinkedBlockingQueue
import kotlin.concurrent.thread

private const val HEARS = 16_000
private const val SPEAKS = 24_000

/** The microphone, with the phone's echo canceling, and the loudspeaker. Use once. */
class PhoneSound : Sound {
    @Volatile private var over = false
    @Volatile private var finish = false
    private val waiting = LinkedBlockingQueue<ByteArray>()
    private var track: AudioTrack? = null

    // Only reached after the microphone was allowed.
    @SuppressLint("MissingPermission")
    override fun listen(send: (ByteArray) -> Unit): Boolean {
        val mic = try {
            val least = AudioRecord.getMinBufferSize(HEARS, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, HEARS, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, HEARS))
        } catch (e: RuntimeException) {
            return false
        }
        if (mic.state != AudioRecord.STATE_INITIALIZED) return false.also { mic.release() }
        val echo = if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(mic.audioSessionId)?.apply { enabled = true } else null
        try { mic.startRecording() } catch (e: IllegalStateException) { return false.also { mic.release() } }
        thread {
            val tenth = ByteArray(HEARS / 10 * 2)
            while (!over) {
                val got = mic.read(tenth, 0, tenth.size)
                if (got <= 0) break
                if (!over) send(tenth.copyOf(got))
            }
            echo?.release()
            mic.release()
        }
        return true
    }

    @Synchronized override fun play(pcm: ByteArray) {
        if (over || pcm.isEmpty()) return
        if (track == null) {
            val out = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder().setSampleRate(SPEAKS).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setBufferSizeInBytes(SPEAKS / 2)
                .build()
            out.play()
            track = out
            thread { speak(out) }
        }
        waiting.put(pcm)
    }

    // Writing waits for room, so it has its own thread. An empty piece means there is no more.
    private fun speak(out: AudioTrack) {
        var written = 0
        while (true) {
            val next = waiting.take()
            if (next.isEmpty() || (over && !finish)) break
            var at = 0
            while (at < next.size && !(over && !finish)) {
                val part = out.write(next, at, minOf(next.size - at, SPEAKS / 5))
                if (part <= 0) break
                at += part
            }
            written += at / 2
        }
        if (finish) {
            var tries = 0
            while (out.playbackHeadPosition < written && tries++ < 100) Thread.sleep(50)
        }
        out.release()
    }

    @Synchronized override fun hush() {
        waiting.clear()
        track?.let { it.pause(); it.flush(); it.play() }
    }

    @Synchronized override fun stop(finish: Boolean) {
        if (over) return
        this.finish = finish
        over = true
        if (!finish) {
            waiting.clear()
            track?.let { runCatching { it.pause(); it.flush() } }
        }
        waiting.put(ByteArray(0))
    }
}
