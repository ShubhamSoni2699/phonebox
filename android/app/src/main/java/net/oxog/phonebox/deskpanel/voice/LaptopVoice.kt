package net.oxog.phonebox.deskpanel.voice

import net.oxog.phonebox.deskpanel.AgentLink
import org.json.JSONObject

/**
 * One reply in the laptop voice: it posts the text to the agent and plays the PCM as it arrives, on its own thread.
 * [Events] run on that thread, in this order: [Events.onAnswer] (the agent's status, null when the request failed),
 * then for a 200 [Events.onFirstAudio] when sound starts, and [Events.onEnd] (ok false: the stream broke or was empty).
 * Nothing is reported after [cancel].
 */
class LaptopVoice(
    private val link: AgentLink,
    private val text: String,
    private val voice: String,
    private val speed: Float,
    private val events: Events,
) {
    interface Events {
        fun onAnswer(code: Int?)
        fun onFirstAudio()
        fun onEnd(ok: Boolean)
    }

    private val cancellation = RequestCancellation()
    private val cancelled get() = cancellation.cancelled
    @Volatile private var body: java.io.InputStream? = null
    @Volatile private var out: PcmOut? = null

    fun start() = Thread(::run, "laptop-voice").apply { isDaemon = true }.start()

    fun cancel() {
        cancellation.cancel()
        out?.cancel()
        runCatching { body?.close() } // ends a blocked read
    }

    private fun run() {
        val payload = JSONObject().put("text", text).put("voice", voice).put("speed", speed.toDouble()).toString().toByteArray()
        val reply = try {
            link.request("POST", PATH, payload, "application/json", readTimeoutMs = READ_TIMEOUT_MS, cancellation = cancellation)
        } catch (e: Exception) { null }
        if (cancelled) { runCatching { reply?.body?.close() }; return }
        val code = reply?.code?.takeUnless { reply.transportUnknown }
        events.onAnswer(code)
        if (reply == null || code != 200) { runCatching { reply?.body?.close() }; return }
        body = reply.body
        var heard = false
        var ok = false
        var player: PcmOut? = null
        try {
            val chunker = PcmChunker()
            val buffer = ByteArray(8192)
            while (!cancelled) {
                val n = reply.body.read(buffer)
                if (n < 0) { ok = true; break }
                val pcm = chunker.feed(buffer, n)
                if (pcm.isEmpty()) continue
                val p = player ?: PcmOut(PcmFormat.rateOf(reply.contentType)).also { player = it; out = it }
                p.write(pcm)
                if (!heard) { heard = true; if (!cancelled) events.onFirstAudio() }
            }
            if (ok && player != null) ok = player!!.drain()
        } catch (e: Exception) {
            ok = false // a break in the stream after the audio started: the reply ends here
        } finally {
            runCatching { reply.body.close() }
            player?.release()
        }
        if (!cancelled) events.onEnd(ok && heard)
    }

    companion object {
        const val PATH = "/api/panel-home/voice/speak"
        private const val READ_TIMEOUT_MS = 15000
    }
}
