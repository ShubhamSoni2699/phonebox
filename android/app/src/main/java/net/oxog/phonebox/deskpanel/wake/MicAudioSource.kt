package net.oxog.phonebox.deskpanel.wake

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Process
import net.oxog.phonebox.deskpanel.MicGates

/** The phone's microphone for the wake word: source VOICE_RECOGNITION, 16 kHz, mono, 16-bit. Use it on one thread. */
class MicAudioSource(private val context: Context) : AudioSource {
    private var record: AudioRecord? = null

    override fun open(): Boolean {
        if (record != null) return true
        // the permission can be taken back in Android's settings while the app runs
        if (context.checkPermission(Manifest.permission.RECORD_AUDIO, Process.myPid(), Process.myUid()) != PackageManager.PERMISSION_GRANTED)
            return false
        val min = AudioRecord.getMinBufferSize(WakeListener.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return false
        // privacy is checked last, right before the microphone opens
        if (!MicGates.of(context).canOpen()) return false
        val r = try {
            // 200 ms of buffer: two chunks
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, WakeListener.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(min, WakeListener.CHUNK * 2 * 2))
        } catch (e: SecurityException) {
            return false
        } catch (e: IllegalArgumentException) {
            return false
        }
        if (r.state != AudioRecord.STATE_INITIALIZED) {
            r.release()
            return false
        }
        try {
            r.startRecording()
        } catch (e: IllegalStateException) {
            r.release()
            return false
        }
        // another app holds the microphone
        if (r.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
            r.release()
            return false
        }
        record = r
        return true
    }

    /** Blocks until [buffer] is full: one chunk is 100 ms. */
    override fun read(buffer: ShortArray): Int = record?.read(buffer, 0, buffer.size) ?: -1

    override fun close() {
        record?.release() // release() stops the recording first
        record = null
    }
}
