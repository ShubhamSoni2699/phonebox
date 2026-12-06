package net.oxog.phonebox.deskpanel.wake

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class WakeListenerTest {
    private class FakeAudio(var fail: Boolean = false) : AudioSource {
        var opens = 0
        var closed = false
        override fun open(): Boolean { opens++; closed = false; return !fail }
        override fun read(buffer: ShortArray): Int = buffer.size
        override fun close() { closed = true }
    }

    private class FakeEngine(val keyword: String) : WakeEngine {
        var chunks = 0
        var resets = 0
        var closed = false
        override fun accept(samples: FloatArray): String? = if (++chunks == 3) keyword else null
        override fun reset() { resets++; chunks = 0 }
        override fun close() { closed = true }
    }

    private lateinit var audio: FakeAudio
    private val engines = mutableListOf<FakeEngine>()
    private val states = mutableListOf<WakeState>()
    private val detected = mutableListOf<String>()
    private var now = 0L
    private var engineAvailable = true
    private var onDetectedHook: () -> Unit = {}
    private lateinit var l: WakeListener
    private val inputs = WakeInputs(enabled = true, micGranted = true, online = true, resumed = true)

    @Before fun setUp() {
        audio = FakeAudio()
        l = WakeListener(
            engine = { i ->
                if (!engineAvailable) null
                else FakeEngine(if (i.phrase == "hey-dexter") "@HEY_DEXTER" else "@DEXTER").also { engines += it }
            },
            audio = { audio },
            clock = { now },
            onDetected = { detected += it; onDetectedHook() },
            onState = { states += it },
        )
    }

    private fun detect() {
        l.update(inputs)
        repeat(3) { l.step() }
    }

    @Test fun detectionClosesTheMicrophoneBeforeTheCallback() {
        var closedInCallback = false
        onDetectedHook = { closedInCallback = audio.closed }
        detect()
        assertEquals(1, detected.size)
        assertTrue(closedInCallback)
    }

    @Test fun noListeningWhileHeld() {
        detect()
        assertFalse(l.step())
        assertEquals(1, audio.opens)
        assertEquals(WakeState.BUSY, states.last())
    }

    @Test fun rearmsOneAndAHalfSecondsAfterRelease() {
        detect(); l.release()
        now += 1_499; l.update(inputs); assertFalse(l.step())
        now += 1; l.update(inputs); assertTrue(l.step()); assertEquals(2, audio.opens)
    }

    @Test fun rearmsNinetySecondsAfterDetectionWithoutRelease() {
        detect()
        now += 89_999; l.update(inputs); assertFalse(l.step())
        now += 1; l.update(inputs); assertTrue(l.step())
    }

    @Test fun nextCheckAtShowsTheRearmTime() {
        l.update(inputs); assertNull(l.nextCheckAt())
        detect(); assertEquals(90_000L, l.nextCheckAt())
        now = 10; l.release(); assertEquals(1_510L, l.nextCheckAt())
    }

    @Test fun privacyStopsWithinOneChunk() {
        l.update(inputs); assertTrue(l.step()); assertEquals(1, audio.opens)
        l.update(inputs.copy(privacy = true)); assertFalse(l.step()); assertTrue(audio.closed)
        assertEquals(WakeState.PRIVACY, states.last())
    }

    @Test fun privacyDropsAnUnfinishedPhraseBeforeListeningAgain() {
        l.update(inputs)
        repeat(2) { l.step() }
        l.update(inputs.copy(privacy = true))
        l.update(inputs)
        l.step()
        assertTrue(detected.isEmpty())
    }

    @Test fun busyMicrophoneRetriesAfterThirtySeconds() {
        audio.fail = true; l.update(inputs); assertEquals(WakeState.MIC_BUSY, states.last())
        assertEquals(30_000L, l.nextCheckAt())
        now += 29_999; l.update(inputs); assertEquals(1, audio.opens)
        now += 1; l.update(inputs); assertEquals(2, audio.opens)
    }

    @Test fun unsupportedEngineNeverOpensTheMicrophone() {
        engineAvailable = false
        l.update(inputs)
        assertEquals(WakeState.UNSUPPORTED, states.last())
        assertFalse(l.step())
        assertEquals(0, audio.opens)
    }

    @Test fun engineIsResetAfterADetection() {
        detect()
        assertEquals(1, engines[0].resets)
    }

    @Test fun aNewPhraseMakesANewEngine() {
        l.update(inputs); assertTrue(l.step()); assertEquals(1, audio.opens)
        l.update(inputs.copy(phrase = "hey-dexter")); assertEquals(2, engines.size); assertTrue(engines[0].closed)
    }

    @Test fun aNewSensitivityMakesANewEngine() {
        l.update(inputs)
        l.update(inputs.copy(sensitivity = Sensitivity.HIGH))
        assertEquals(2, engines.size); assertTrue(engines[0].closed)
    }

    @Test fun detectionReportsThePhraseId() {
        l.update(inputs.copy(phrase = "hey-dexter"))
        repeat(3) { l.step() }
        assertEquals(listOf("hey-dexter"), detected)
    }

    @Test fun closeReleasesTheMicrophoneAndEngine() {
        l.update(inputs); assertTrue(l.step()); l.close()
        assertTrue(audio.closed); assertTrue(engines[0].closed)
        assertFalse(l.step())
    }
}
