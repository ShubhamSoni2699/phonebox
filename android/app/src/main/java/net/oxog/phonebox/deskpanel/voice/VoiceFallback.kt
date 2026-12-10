package net.oxog.phonebox.deskpanel.voice

/**
 * When the phone's own voice takes over from the laptop voice: at once when the agent does not answer 200 (the model
 * is missing or still downloading, an older agent without the route, an error, no connection), and when no audio has
 * arrived [FIRST_AUDIO_MS] after the request. A stream that breaks after its audio started is not a fallback: the
 * reply ends there.
 */
object VoiceFallback {
    const val FIRST_AUDIO_MS = 2500L

    enum class Outcome { AUDIO, FALLBACK }

    /** [code]: the agent's HTTP status, null when the request failed. */
    fun onAnswer(code: Int?): Outcome = if (code == 200) Outcome.AUDIO else Outcome.FALLBACK

    /** AUDIO: keep the laptop voice (its audio started, or there is still time for it). */
    fun onWait(elapsedMs: Long, gotAudio: Boolean): Outcome =
        if (!gotAudio && elapsedMs >= FIRST_AUDIO_MS) Outcome.FALLBACK else Outcome.AUDIO
}
