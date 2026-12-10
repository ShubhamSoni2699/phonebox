package net.oxog.phonebox.deskpanel.wake

import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Runs one [WakeListener] on a thread of its own, named "wake": every call into the listener, the engine and the
 * microphone happens there. Other threads post work with [change], [release] and [close]; the thread does it between
 * two chunks of audio, so privacy on or a paused panel closes the microphone within one chunk (100 ms). While the
 * listener does not listen, the thread sleeps until new work or the listener's next timer.
 *
 * An exception from the engine or the microphone ends the thread: [onError] gets it, the listener and the microphone
 * close, and the state stays [WakeState.UNSUPPORTED].
 */
class WakeLoop(
    engine: (WakeInputs) -> WakeEngine?,
    audio: () -> AudioSource,
    private val clock: () -> Long,
    onDetected: (String) -> Unit,
    private val onState: (WakeState) -> Unit,
    private val onError: (Throwable) -> Unit,
) {
    /** The listener's last state. Any thread can read it. */
    @Volatile var state: WakeState = WakeState.OFF
        private set
    @Volatile private var ended = false
    private val work = LinkedBlockingQueue<() -> Unit>()
    private val thread = Thread(::loop, "wake")

    // the wake thread only
    private var inputs = WakeInputs()
    private var stopping = false
    private var mic: AudioSource? = null
    private val listener = WakeListener(engine, { audio().also { mic = it } }, clock, onDetected, ::emit)

    fun start() = thread.start()

    /** Changes the inputs: [f] runs on the wake thread and gets the inputs as they are then. */
    fun change(f: (WakeInputs) -> WakeInputs) = post { inputs = f(inputs); listener.update(inputs) }

    /** Capture the transition now, even if the gate changes again before the next audio chunk. */
    fun privacyChanged(on: Boolean) = change { it.copy(privacy = on) }

    /** The panel ended the turn: listen again after [WakeListener.REARM_MS]. */
    fun release() = post { listener.release() }

    /** Closes the microphone and the engine, and ends the thread. */
    fun close() {
        post { stopping = true }
        ended = true
    }

    private fun post(task: () -> Unit) {
        if (!ended) work.add(task)
    }

    private fun emit(s: WakeState) {
        state = s
        onState(s)
    }

    private fun loop() {
        var failed = false
        try {
            while (true) {
                while (true) {
                    val task = work.poll() ?: break
                    task()
                }
                if (stopping) return
                if (listener.step()) continue
                val next = listener.nextCheckAt()
                val task = if (next == null) work.take() else work.poll(maxOf(0L, next - clock()), TimeUnit.MILLISECONDS)
                // no work in time: the timer is due (listen again after a hold, try a busy microphone again)
                if (task != null) task() else listener.update(inputs)
            }
        } catch (e: InterruptedException) {
            Unit // nothing interrupts the thread; if something does, it stops like close()
        } catch (t: Throwable) {
            failed = true
            runCatching { onError(t) }
        } finally {
            ended = true
            runCatching { listener.close() }
            runCatching { mic?.close() }
            if (failed) runCatching { emit(WakeState.UNSUPPORTED) }
        }
    }
}
