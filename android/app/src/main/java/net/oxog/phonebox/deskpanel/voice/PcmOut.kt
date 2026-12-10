package net.oxog.phonebox.deskpanel.voice

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import java.io.IOException

/**
 * Plays mono 16-bit PCM as it is written (an AudioTrack in stream mode) at the media volume, marked as speech. Used
 * from one worker thread; [cancel] may come from any thread.
 */
class PcmOut(private val rate: Int) {
    private val track: AudioTrack
    private var frames = 0L
    private var started = false
    @Volatile private var cancelled = false

    init {
        val attributes = AudioAttributes.Builder()
            .setUsage(if (Build.VERSION.SDK_INT >= 26) AudioAttributes.USAGE_ASSISTANT else AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val format = AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
        val min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        // half a second of buffer: enough to ride over a slow read, short enough to stop at once
        track = AudioTrack(attributes, format, maxOf(min, rate), AudioTrack.MODE_STREAM, AudioManager.AUDIO_SESSION_ID_GENERATE)
        if (track.state != AudioTrack.STATE_INITIALIZED) {
            track.release()
            throw IOException("AudioTrack did not start")
        }
    }

    /** Plays [len] bytes of [pcm] from [offset] (whole samples); returns when they are in the track's buffer. */
    fun write(pcm: ByteArray, offset: Int = 0, len: Int = pcm.size) {
        if (!started) { track.play(); started = true }
        var at = offset
        val end = offset + len
        while (at < end && !cancelled) {
            val n = track.write(pcm, at, end - at)
            if (n < 0) throw IOException("AudioTrack write failed ($n)")
            at += n
        }
        frames += len / 2
    }

    /** Waits until everything written has been heard. False when it was cancelled first. */
    fun drain(): Boolean {
        if (cancelled) return false
        if (!started) return true
        val left = (frames - (track.playbackHeadPosition.toLong() and 0xFFFFFFFFL)).coerceAtLeast(0)
        track.stop() // stream mode: what is in the buffer still plays to the end
        var waitMs = left * 1000 / rate + 120
        while (waitMs > 0 && !cancelled) {
            Thread.sleep(minOf(waitMs, 20))
            waitMs -= 20
        }
        return !cancelled
    }

    fun cancel() {
        cancelled = true
        runCatching { track.pause(); track.flush() }
    }

    fun release() {
        runCatching { track.stop() }
        track.release()
    }
}
