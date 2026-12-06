package net.oxog.phonebox.deskpanel.wake

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

class WakeLoopTest {
    private val armed = WakeInputs(enabled = true, micGranted = true, online = true, resumed = true)
    private val threads = CopyOnWriteArraySet<String>()
    private val opened = Semaphore(0)
    private val closedMic = Semaphore(0)
    private val detected = Semaphore(0)
    private val failed = Semaphore(0)

    /** A microphone in real time: each chunk takes 100 ms. */
    private inner class Mic : AudioSource {
        @Volatile var open = false
        @Volatile var failRead = false
        @Volatile var closedAt = 0L
        override fun open(): Boolean { threads += Thread.currentThread().name; open = true; opened.release(); return true }
        override fun read(buffer: ShortArray): Int {
            threads += Thread.currentThread().name
            if (failRead) throw IllegalStateException("read failed")
            Thread.sleep(100)
            return buffer.size
        }
        override fun close() { threads += Thread.currentThread().name; open = false; closedAt = System.nanoTime(); closedMic.release() }
    }

    private inner class Engine : WakeEngine {
        @Volatile var detectNext = false
        @Volatile var fail = false
        @Volatile var closed = false
        override fun accept(samples: FloatArray): String? {
            threads += Thread.currentThread().name
            if (fail) throw IllegalStateException("decode failed")
            if (detectNext) { detectNext = false; return "DEXTER" }
            return null
        }
        override fun reset() { threads += Thread.currentThread().name }
        override fun close() { threads += Thread.currentThread().name; closed = true }
    }

    private val mic = Mic()
    private val engine = Engine()
    private val states = CopyOnWriteArraySet<WakeState>()
    private val loop = WakeLoop(
        engine = { threads += Thread.currentThread().name; engine },
        audio = { mic },
        clock = { System.nanoTime() / 1_000_000 },
        onDetected = { detected.release() },
        onState = { states += it },
        onError = { failed.release() },
    )

    @After fun tearDown() = loop.close()

    private fun arm() {
        loop.start()
        loop.change { armed }
        assertTrue("the microphone opens", opened.tryAcquire(2, TimeUnit.SECONDS))
    }

    @Test fun everyCallRunsOnTheWakeThread() {
        arm()
        Thread.sleep(250)
        loop.close()
        assertTrue(closedMic.tryAcquire(1, TimeUnit.SECONDS))
        waitFor { engine.closed }
        assertEquals(setOf("wake"), threads.toSet())
    }

    @Test fun privacyClosesTheMicrophoneWithin200Milliseconds() {
        arm()
        Thread.sleep(150) // in the middle of a chunk
        val at = System.nanoTime()
        loop.privacyChanged(true)
        assertTrue(closedMic.tryAcquire(1, TimeUnit.SECONDS))
        val ms = (mic.closedAt - at) / 1_000_000
        assertTrue("closed after $ms ms", ms < 200)
        assertFalse(mic.open)
        waitFor { loop.state == WakeState.PRIVACY }
    }

    @Test fun privacyOnThenOffClosesTheOriginalCapture() {
        arm()
        loop.privacyChanged(true)
        loop.privacyChanged(false)
        assertTrue(closedMic.tryAcquire(1, TimeUnit.SECONDS))
        assertTrue(opened.tryAcquire(1, TimeUnit.SECONDS))
    }

    @Test fun anEngineExceptionClosesTheMicrophoneAndLeavesUnsupported() {
        arm()
        engine.fail = true
        assertTrue(failed.tryAcquire(1, TimeUnit.SECONDS))
        waitFor { loop.state == WakeState.UNSUPPORTED }
        assertFalse(mic.open)
        assertTrue(engine.closed)
        // the loop has ended: nothing opens the microphone again
        loop.change { it.copy(sensitivity = Sensitivity.HIGH) }
        assertFalse(opened.tryAcquire(300, TimeUnit.MILLISECONDS))
        assertEquals(WakeState.UNSUPPORTED, loop.state)
    }

    @Test fun aMicrophoneExceptionClosesTheMicrophoneAndLeavesUnsupported() {
        arm()
        mic.failRead = true
        assertTrue(failed.tryAcquire(1, TimeUnit.SECONDS))
        waitFor { loop.state == WakeState.UNSUPPORTED }
        assertFalse(mic.open)
        assertTrue(engine.closed)
    }

    @Test fun rearmsAfterTheReleaseWithoutAnotherChange() {
        arm()
        engine.detectNext = true
        assertTrue(detected.tryAcquire(1, TimeUnit.SECONDS))
        assertFalse(mic.open)
        assertEquals(WakeState.BUSY, loop.state)
        loop.release()
        assertTrue("listens again 1.5 s after the release", opened.tryAcquire(WakeListener.REARM_MS + 1_000, TimeUnit.MILLISECONDS))
        waitFor { loop.state == WakeState.ARMED }
    }

    @Test fun closeClosesTheMicrophoneAndTheEngine() {
        arm()
        loop.close()
        assertTrue(closedMic.tryAcquire(1, TimeUnit.SECONDS))
        assertFalse(mic.open)
        waitFor { engine.closed }
    }

    private fun waitFor(condition: () -> Boolean) {
        val until = System.nanoTime() + 2_000_000_000L
        while (!condition()) {
            assertTrue("timed out", System.nanoTime() < until)
            Thread.sleep(10)
        }
    }
}
