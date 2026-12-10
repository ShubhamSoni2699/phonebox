package net.oxog.phonebox.deskpanel

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import net.oxog.phonebox.deskpanel.voice.ClipPlayer
import net.oxog.phonebox.deskpanel.voice.LaptopVoice
import net.oxog.phonebox.deskpanel.voice.PcmFormat
import net.oxog.phonebox.deskpanel.voice.SpeechFocus
import net.oxog.phonebox.deskpanel.voice.VoiceFallback
import net.oxog.phonebox.deskpanel.voice.VoiceSettings
import net.oxog.phonebox.deskpanel.voice.WakeReplyCache
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.Collections

/**
 * Says the voice assistant's replies aloud. One reply at a time: a new reply replaces the one being said. [onDone]
 * runs on the main thread with the reply's id when it ends (ok false: it was stopped, replaced or failed). The text
 * is never logged.
 *
 * With the laptop voice chosen ([configure]), the agent makes the audio ([LaptopVoice]); when it does not answer 200,
 * or no audio arrives within [VoiceFallback.FIRST_AUDIO_MS], the phone's own text-to-speech engine says the same
 * reply. The phone's engine, voice, speed and pitch come from the settings too. While a reply plays, other sound on
 * the phone ducks ([SpeechFocus]).
 *
 * [speakCue] says a short wake reply ("Yes?") from a clip saved in [cacheDir] when there is one, else live with the
 * phone's voice, and then saves the clip in the background for the next time.
 *
 * [speak], [speakCue], [stop] and [configure] may be called from any thread (the WebView's bridge thread); the work runs
 * on the main thread in call order, so a stop always ends the reply that was being said when it was called.
 * [report] gets the phone's engines and voices as JSON each time an engine starts, for the lists in Settings.
 */
class Speaker(
    context: Context,
    private val link: AgentLink,
    cacheDir: File,
    private val report: (json: String) -> Unit,
    private val onDone: (id: String, ok: Boolean) -> Unit,
) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val clips = File(cacheDir, "wake-replies")
    private val focus = SpeechFocus(app)
    private val savingClips: MutableSet<String> = Collections.synchronizedSet(HashSet())
    @Volatile private var active: String? = null   // the reply asked for last that has not ended yet
    @Volatile private var closed = false
    @Volatile private var settings = VoiceSettings()
    // main thread only
    private var tts: TextToSpeech? = null
    private var ttsEngine: String? = null          // the package the engine was made with ("" = the phone's default)
    private var ready = false
    private var current: String? = null            // the reply being said, or waiting for the engine
    private var pending: Pair<String, String>? = null   // text and id, said when the engine is ready
    private var saying = false                     // the phone's engine is saying [current]
    private var laptop: LaptopVoice? = null
    private var gotAudio = false
    private var firstAudioTimer: Runnable? = null
    private var clip: ClipPlayer? = null
    private val phoneClips = HashMap<String, Pair<File, File>>() // utterance id → (part file, clip file)
    private var pendingPhoneClip: Pair<String, File>? = null      // saved when the engine is ready
    private val badClips = HashSet<String>()       // clips the engine wrote in a format the phone cannot play

    /** True from [speak] or [speakCue] until the reply ends. */
    val speaking: Boolean get() = active != null

    /** The voice settings from the panel. The first call starts the phone's engine, to list its voices. */
    fun configure(voice: VoiceSettings) {
        if (closed) return
        settings = voice
        main.post {
            if (closed || !hasEngine()) return@post
            // a new engine waits for the reply being said to end; the next reply uses it
            if (tts == null || (ttsEngine != enginePackage() && current == null)) engine()
        }
    }

    /** Starts to say [text]. False when no voice can say it (or the speaker is closed). */
    fun speak(text: String, id: String): Boolean {
        if (closed || text.isBlank() || id.isEmpty()) return false
        if (!settings.laptop && !hasEngine()) return false
        active = id
        main.post { startReply(text, id) }
        return true
    }

    /**
     * Says a short wake reply. False when it cannot be said (no saved clip and no engine on the phone); then the
     * panel goes on without it.
     */
    fun speakCue(text: String, id: String): Boolean {
        val phrase = text.trim()
        if (closed || phrase.isEmpty() || id.isEmpty()) return false
        val s = settings
        val file = clipFile(s, phrase)
        if (!file.isFile && !hasEngine()) {
            if (s.laptop) saveLaptopClip(s, phrase, file)
            return false
        }
        active = id
        main.post { startCue(phrase, id, s, file) }
        return true
    }

    /** Stops the reply being said. Its [onDone] gets ok false. */
    fun stop() {
        val id = active ?: return
        main.post {
            if (current != id) return@post
            halt()
            finish(id, false)
        }
    }

    fun close() {
        closed = true
        active = null
        main.post {
            halt()
            current = null
            focus.abandon()
            dropPhoneClips()
            tts?.shutdown()
            tts = null
        }
    }

    // ---- the reply ----

    private fun startReply(text: String, id: String) {
        if (!begin(id)) return
        if (settings.laptop) startLaptop(text, id) else startPhone(text, id)
    }

    /** Makes [id] the reply being said; the one before it ends as replaced. False: [id] is already being said. */
    private fun begin(id: String): Boolean {
        if (closed) return false
        current?.let { old ->
            if (old == id) return false
            halt()
            current = null
            onDone(old, false) // replaced by this reply
        }
        current = id
        focus.request()
        return true
    }

    private fun startLaptop(text: String, id: String) {
        val s = settings
        gotAudio = false
        lateinit var voice: LaptopVoice
        voice = LaptopVoice(link, text, s.laptopVoice, s.laptopSpeed, object : LaptopVoice.Events {
            override fun onAnswer(code: Int?) {
                main.post { if (laptop === voice && VoiceFallback.onAnswer(code) == VoiceFallback.Outcome.FALLBACK) fallBack(text, id) }
            }
            override fun onFirstAudio() {
                main.post { if (laptop === voice) { gotAudio = true; cancelTimer() } }
            }
            override fun onEnd(ok: Boolean) {
                main.post {
                    if (laptop !== voice) return@post
                    if (!gotAudio) { fallBack(text, id); return@post } // 200 but no sound: the phone says it
                    laptop = null
                    finish(id, ok)
                }
            }
        })
        laptop = voice
        val startedAt = SystemClock.elapsedRealtime()
        val timer = Runnable {
            if (laptop === voice && VoiceFallback.onWait(SystemClock.elapsedRealtime() - startedAt, gotAudio) == VoiceFallback.Outcome.FALLBACK)
                fallBack(text, id)
        }
        firstAudioTimer = timer
        main.postDelayed(timer, VoiceFallback.FIRST_AUDIO_MS)
        voice.start()
    }

    /** The laptop voice did not start in time: the phone's voice says the same reply, with the same id. */
    private fun fallBack(text: String, id: String) {
        if (current != id) return
        laptop?.cancel()
        laptop = null
        cancelTimer()
        startPhone(text, id)
    }

    private fun startPhone(text: String, id: String) {
        if (!hasEngine()) { finish(id, false); return }
        val engine = engine()
        if (ready) say(engine, text, id) else pending = text to id
    }

    private fun cancelTimer() {
        firstAudioTimer?.let { main.removeCallbacks(it) }
        firstAudioTimer = null
    }

    /** Ends every sound of the reply being said, without reporting it. */
    private fun halt() {
        laptop?.cancel()
        laptop = null
        cancelTimer()
        clip?.cancel()
        clip = null
        pending = null
        if (saying) { saying = false; tts?.stop() }
    }

    private fun finish(id: String, ok: Boolean) {
        if (current != id) return
        current = null
        saying = false
        laptop?.cancel()
        laptop = null
        cancelTimer()
        clip = null
        if (active == id) active = null
        focus.abandon()
        if (!closed) onDone(id, ok)
    }

    // ---- the phone's engine ----

    private fun installedEngines(): Set<String> = runCatching {
        app.packageManager.queryIntentServices(Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE), 0)
            .mapNotNull { it.serviceInfo?.packageName }.toSet()
    }.getOrDefault(emptySet())

    private fun hasEngine(): Boolean = installedEngines().isNotEmpty()

    /** The chosen engine when it is installed, else Google's, else "" (the phone's default). */
    private fun enginePackage(): String {
        val installed = installedEngines()
        val chosen = settings.phoneEngine
        return when {
            chosen.isNotEmpty() && chosen in installed -> chosen
            GOOGLE_TTS in installed -> GOOGLE_TTS
            else -> ""
        }
    }

    /** The engine for the current settings: started (or restarted with another package) here when needed. */
    private fun engine(): TextToSpeech {
        val want = enginePackage()
        tts?.let { if (ttsEngine == want) return it }
        tts?.shutdown() // the settings chose another engine
        dropPhoneClips()
        ready = false
        ttsEngine = want
        lateinit var made: TextToSpeech
        val listener = TextToSpeech.OnInitListener { status -> main.post { if (tts === made) onInit(status) } }
        made = if (want.isEmpty()) TextToSpeech(app, listener) else TextToSpeech(app, listener, want)
        tts = made
        return made
    }

    private fun onInit(status: Int) {
        val engine = tts ?: return
        if (closed) return
        if (status != TextToSpeech.SUCCESS) {
            Log.w(TAG, "text-to-speech engine failed to start ($status)")
            engine.shutdown()
            tts = null
            ttsEngine = null
            pendingPhoneClip = null
            pending?.let { (_, id) -> pending = null; finish(id, false) }
            return
        }
        ready = true
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) {}
            override fun onDone(utteranceId: String) { main.post { ended(utteranceId, true) } }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String) { main.post { ended(utteranceId, false) } }
            override fun onError(utteranceId: String, errorCode: Int) { main.post { ended(utteranceId, false) } }
            override fun onStop(utteranceId: String, interrupted: Boolean) { main.post { ended(utteranceId, false) } }
        })
        reportVoices(engine)
        pending?.let { (text, id) -> pending = null; if (current == id) say(engine, text, id) }
        pendingPhoneClip?.let { (text, file) -> pendingPhoneClip = null; savePhoneClip(text, file) }
    }

    private fun ended(utteranceId: String, ok: Boolean) {
        if (phoneClips.containsKey(utteranceId)) phoneClipDone(utteranceId, ok) else finish(utteranceId, ok)
    }

    /** The settings' speed, pitch and voice (the engine's default voice when none is chosen or it is gone). */
    private fun applyPhoneVoice(engine: TextToSpeech) {
        val s = settings
        runCatching {
            engine.setSpeechRate(s.phoneSpeed)
            engine.setPitch(s.phonePitch)
            val want = (if (s.phoneVoice.isEmpty()) null else engine.voices?.firstOrNull { it.name == s.phoneVoice }) ?: engine.defaultVoice
            if (want != null && want.name != engine.voice?.name) engine.voice = want
        }
    }

    private fun say(engine: TextToSpeech, text: String, id: String) {
        applyPhoneVoice(engine)
        val words = text.take(TextToSpeech.getMaxSpeechInputLength() - 1)
        saying = true
        // QUEUE_FLUSH ends a reply that is still being said; its late callbacks find [current] moved on
        if (engine.speak(words, TextToSpeech.QUEUE_FLUSH, Bundle(), id) != TextToSpeech.SUCCESS) finish(id, false)
    }

    private fun reportVoices(engine: TextToSpeech) {
        val engines = JSONArray()
        runCatching { engine.engines }.getOrNull().orEmpty()
            .forEach { engines.put(JSONObject().put("name", it.name).put("label", it.label ?: it.name)) }
        val used = ttsEngine?.takeIf { it.isNotEmpty() } ?: runCatching { engine.defaultEngine }.getOrNull().orEmpty()
        val voices = JSONArray()
        runCatching { engine.voices }.getOrNull().orEmpty()
            .filterNot { TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED in (it.features ?: emptySet()) }
            .sortedWith(compareBy({ it.locale?.language != "en" }, { it.name }))
            .take(MAX_REPORTED_VOICES)
            .forEach { v ->
                voices.put(JSONObject().put("name", v.name).put("locale", v.locale?.toLanguageTag() ?: "")
                    .put("engine", used).put("network", v.isNetworkConnectionRequired))
            }
        report(JSONObject().put("engines", engines).put("voices", voices).toString())
    }

    // ---- wake replies ----

    private fun clipFile(s: VoiceSettings, text: String): File {
        val key = if (s.laptop) WakeReplyCache.key("laptop", s.laptopVoice, s.laptopSpeed, 1f, text)
        else WakeReplyCache.key("phone", enginePackage() + "/" + s.phoneVoice, s.phoneSpeed, s.phonePitch, text)
        return File(clips, "$key.wav")
    }

    private fun startCue(text: String, id: String, s: VoiceSettings, file: File) {
        if (!begin(id)) return
        val saved = if (file.isFile) runCatching { PcmFormat.wav(file.readBytes()) }.getOrNull() else null
        if (saved != null) {
            lateinit var player: ClipPlayer
            player = ClipPlayer(saved) { ok -> main.post { if (clip === player) finish(id, ok) } }
            clip = player
            player.start()
            return
        }
        file.delete() // missing or unreadable: say it live, and save it for the next time
        startPhone(text, id)
        if (s.laptop) saveLaptopClip(s, text, file) else savePhoneClip(text, file)
    }

    /** Asks the agent for the wake reply in the laptop voice and saves it (in the background; a failure tries again next time). */
    private fun saveLaptopClip(s: VoiceSettings, text: String, file: File) {
        if (!savingClips.add(file.name)) return
        Thread({
            try {
                val payload = JSONObject().put("text", text).put("voice", s.laptopVoice).put("speed", s.laptopSpeed.toDouble())
                    .toString().toByteArray()
                val reply = link.request("POST", LaptopVoice.PATH, payload, "application/json", 15000)
                reply.body.use { body ->
                    if (reply.code != 200 || reply.transportUnknown) return@use
                    val pcm = readAtMost(body, MAX_CLIP_BYTES) ?: return@use
                    if (pcm.size >= 2) keepClip(file, PcmFormat.toWav(pcm, PcmFormat.rateOf(reply.contentType)))
                }
            } catch (e: Exception) {
                Unit
            } finally {
                savingClips.remove(file.name)
            }
        }, "wake-reply-save").apply { isDaemon = true }.start()
    }

    /** Has the phone's engine write the wake reply to a file, after the live one (main thread). */
    private fun savePhoneClip(text: String, file: File) {
        if (file.name in badClips) return
        val engine = tts
        if (engine == null || !ready) { pendingPhoneClip = text to file; return }
        val utterance = "clip:" + file.name
        if (phoneClips.containsKey(utterance)) return
        clips.mkdirs()
        val part = File(file.path + ".part")
        phoneClips[utterance] = part to file
        applyPhoneVoice(engine)
        if (engine.synthesizeToFile(text, Bundle(), part, utterance) != TextToSpeech.SUCCESS) {
            phoneClips.remove(utterance)
            part.delete()
        }
    }

    private fun phoneClipDone(utterance: String, ok: Boolean) {
        val (part, file) = phoneClips.remove(utterance) ?: return
        val bytes = if (ok && part.length() in 45..MAX_CLIP_BYTES.toLong()) runCatching { part.readBytes() }.getOrNull() else null
        part.delete()
        if (bytes == null) return
        if (PcmFormat.wav(bytes) == null) { badClips += file.name; return } // not mono 16-bit PCM: always live
        keepClip(file, bytes)
    }

    private fun dropPhoneClips() {
        phoneClips.values.forEach { (part, _) -> part.delete() }
        phoneClips.clear()
        pendingPhoneClip = null
    }

    /** Writes a clip whole (through a part file) and keeps only the newest [MAX_CLIPS]. */
    @Synchronized private fun keepClip(file: File, wav: ByteArray) {
        runCatching {
            clips.mkdirs()
            val part = File(file.path + ".save")
            part.writeBytes(wav)
            if (!part.renameTo(file)) part.delete()
            clips.listFiles { f -> f.name.endsWith(".wav") }.orEmpty().sortedByDescending { it.lastModified() }
                .drop(MAX_CLIPS).forEach { it.delete() }
        }
    }

    private fun readAtMost(body: InputStream, max: Int): ByteArray? {
        val out = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
            val n = body.read(buffer)
            if (n < 0) return out.toByteArray()
            out.write(buffer, 0, n)
            if (out.size() > max) return null // not a short wake reply
        }
    }

    private companion object {
        const val TAG = "PhoneBoxSpeaker"
        const val GOOGLE_TTS = "com.google.android.tts"
        const val MAX_REPORTED_VOICES = 500
        const val MAX_CLIP_BYTES = 1_000_000  // about 20 s at 24 kHz; a wake reply is under 3 s
        const val MAX_CLIPS = 40
    }
}
