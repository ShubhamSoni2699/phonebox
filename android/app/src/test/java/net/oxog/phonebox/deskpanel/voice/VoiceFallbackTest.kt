package net.oxog.phonebox.deskpanel.voice

import net.oxog.phonebox.deskpanel.voice.VoiceFallback.Outcome
import org.junit.Assert.assertEquals
import org.junit.Test

class VoiceFallbackTest {
    @Test fun audioOnlyWhenTheAgentAnswers200() {
        assertEquals(Outcome.AUDIO, VoiceFallback.onAnswer(200))
    }

    // not downloaded, still downloading, an older agent, a broken model, no answer: the phone speaks at once
    @Test fun anyOtherAnswerFallsBackAtOnce() {
        for (code in listOf(503, 404, 409, 500, 400, 403)) assertEquals("$code", Outcome.FALLBACK, VoiceFallback.onAnswer(code))
        assertEquals(Outcome.FALLBACK, VoiceFallback.onAnswer(null))
    }

    @Test fun noAudioAfter2500msFallsBack() {
        assertEquals(2500L, VoiceFallback.FIRST_AUDIO_MS)
        assertEquals(Outcome.FALLBACK, VoiceFallback.onWait(2500, gotAudio = false))
        assertEquals(Outcome.FALLBACK, VoiceFallback.onWait(9000, gotAudio = false))
    }

    @Test fun audioInTimeKeepsTheLaptopVoice() {
        assertEquals(Outcome.AUDIO, VoiceFallback.onWait(100, gotAudio = true))
        assertEquals(Outcome.AUDIO, VoiceFallback.onWait(2499, gotAudio = false)) // still waiting
        assertEquals(Outcome.AUDIO, VoiceFallback.onWait(6000, gotAudio = true))  // a long reply that started in time
    }
}
