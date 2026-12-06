package net.oxog.phonebox.deskpanel

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log

/**
 * Says the voice assistant's replies aloud with the phone's text-to-speech engine. One reply at a time: a new reply
 * replaces the one being said. [onDone] runs on the main thread with the reply's id when it ends (ok false: it was
 * stopped, replaced or failed). The engine starts at the first reply, not with the app. The text is never logged.
 *
 * [speak] and [stop] may be called from any thread (the WebView's bridge thread); the work runs on the main thread in
 * call order, so a stop always ends the reply that was being said when it was called, never a later one.
 */
class Speaker(context: Context, private val onDone: (id: String, ok: Boolean) -> Unit) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var active: String? = null   // the reply asked for last that has not ended yet
    @Volatile private var closed = false
    // main thread only
    private var tts: TextToSpeech? = null
    private var ready = false
    private var current: String? = null            // the reply being said, or waiting for the engine
    private var pending: Pair<String, String>? = null   // text and id, said when the engine is ready

    /** True from [speak] until the reply ends. */
    val speaking: Boolean get() = active != null

    /** Starts to say [text]. False when the phone has no text-to-speech engine (or the speaker is closed). */
    fun speak(text: String, id: String): Boolean {
        if (closed || text.isBlank() || id.isEmpty() || !hasEngine()) return false
        active = id
        main.post { start(text, id) }
        return true
    }

    /** Stops the reply being said. Its [onDone] gets ok false. */
    fun stop() {
        val id = active ?: return
        main.post {
            if (current != id) return@post
            pending = null
            tts?.stop()
            finish(id, false)
        }
    }

    fun close() {
        closed = true
        active = null
        main.post {
            current = null
            pending = null
            tts?.shutdown()
            tts = null
        }
    }

    private fun hasEngine(): Boolean = runCatching {
        app.packageManager.queryIntentServices(Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE), 0).isNotEmpty()
    }.getOrDefault(false)

    private fun start(text: String, id: String) {
        if (closed) return
        current?.let { old ->
            if (old == id) return
            current = null
            onDone(old, false) // replaced by this reply
        }
        current = id
        val engine = tts
        if (engine != null && ready) { say(engine, text, id); return }
        pending = text to id
        if (engine == null) tts = TextToSpeech(app) { status -> main.post { onInit(status) } }
    }

    private fun onInit(status: Int) {
        val engine = tts ?: return
        if (closed) return
        if (status != TextToSpeech.SUCCESS) {
            Log.w(TAG, "text-to-speech engine failed to start ($status)")
            engine.shutdown()
            tts = null
            pending?.let { (_, id) -> pending = null; finish(id, false) }
            return
        }
        ready = true
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) {}
            override fun onDone(utteranceId: String) { main.post { finish(utteranceId, true) } }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String) { main.post { finish(utteranceId, false) } }
            override fun onError(utteranceId: String, errorCode: Int) { main.post { finish(utteranceId, false) } }
            override fun onStop(utteranceId: String, interrupted: Boolean) { main.post { finish(utteranceId, false) } }
        })
        pending?.let { (text, id) -> pending = null; if (current == id) say(engine, text, id) }
    }

    private fun say(engine: TextToSpeech, text: String, id: String) {
        val words = text.take(TextToSpeech.getMaxSpeechInputLength() - 1)
        // QUEUE_FLUSH ends a reply that is still being said; its late callbacks find [current] moved on
        if (engine.speak(words, TextToSpeech.QUEUE_FLUSH, Bundle(), id) != TextToSpeech.SUCCESS) finish(id, false)
    }

    private fun finish(id: String, ok: Boolean) {
        if (current != id) return
        current = null
        if (active == id) active = null
        if (!closed) onDone(id, ok)
    }

    private companion object { const val TAG = "PhoneBoxSpeaker" }
}
