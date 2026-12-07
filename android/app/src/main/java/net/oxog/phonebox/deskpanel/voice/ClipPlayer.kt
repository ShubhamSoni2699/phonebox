package net.oxog.phonebox.deskpanel.voice

/** Plays one saved clip (a wake reply) on its own thread; [onEnd] runs on that thread unless [cancel] came first. */
class ClipPlayer(private val clip: PcmFormat.Wav, private val onEnd: (ok: Boolean) -> Unit) {
    @Volatile private var cancelled = false
    @Volatile private var out: PcmOut? = null

    fun start() = Thread(::run, "voice-clip").apply { isDaemon = true }.start()

    fun cancel() {
        cancelled = true
        out?.cancel()
    }

    private fun run() {
        var ok = false
        var player: PcmOut? = null
        try {
            player = PcmOut(clip.rate).also { out = it }
            if (!cancelled) {
                player.write(clip.bytes, clip.offset, clip.length)
                ok = player.drain()
            }
        } catch (e: Exception) {
            ok = false
        } finally {
            player?.release()
        }
        if (!cancelled) onEnd(ok)
    }
}
