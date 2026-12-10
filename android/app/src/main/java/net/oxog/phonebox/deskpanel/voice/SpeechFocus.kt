package net.oxog.phonebox.deskpanel.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build

/** While PhoneBox speaks, other sound (music on the phone) gets quieter: a short audio focus that lets it duck. */
class SpeechFocus(context: Context) {
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val legacy = AudioManager.OnAudioFocusChangeListener { }
    private var request: Any? = null // an AudioFocusRequest (API 26+); Any keeps older phones from loading the class
    private var held = false

    fun request() {
        if (held) return
        held = true
        runCatching {
            if (Build.VERSION.SDK_INT >= 26) {
                val r = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .build()
                request = r
                audio.requestAudioFocus(r)
            } else {
                @Suppress("DEPRECATION")
                audio.requestAudioFocus(legacy, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            }
        }
    }

    fun abandon() {
        if (!held) return
        held = false
        runCatching {
            if (Build.VERSION.SDK_INT >= 26) (request as? AudioFocusRequest)?.let { audio.abandonAudioFocusRequest(it) }
            else @Suppress("DEPRECATION") audio.abandonAudioFocus(legacy)
        }
        request = null
    }
}
