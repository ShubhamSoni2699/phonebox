package net.oxog.phonebox.deskpanel.wake

/**
 * The listen loop. The caller owns the thread: call [update] when an input changes, [step] in a loop
 * while it returns true, and wake up at [nextCheckAt]. Not thread-safe; use one thread.
 */
class WakeListener(
    private val engine: (WakeInputs) -> WakeEngine?,
    private val audio: () -> AudioSource,
    private val clock: () -> Long,
    private val onDetected: (String) -> Unit,
    private val onState: (WakeState) -> Unit,
) {
    private var inputs = WakeInputs()
    private var eng: WakeEngine? = null
    private var engKey: Pair<String, Sensitivity>? = null
    private var engFailedKey: Pair<String, Sensitivity>? = null
    private var source: AudioSource? = null
    private var heldUntil = 0L          // 0 = not held
    private var busyUntil = 0L          // 0 = microphone not busy
    private var state: WakeState? = null
    private var closed = false
    private val shorts = ShortArray(CHUNK)
    private val floats = FloatArray(CHUNK)

    fun update(inputs: WakeInputs) {
        this.inputs = inputs
        evaluate()
    }

    /** The panel ended the turn: listen again after [REARM_MS]. */
    fun release() {
        if (heldUntil != 0L) heldUntil = clock() + REARM_MS
        evaluate()
    }

    /** Reads and checks one chunk. Returns false when the listener is not listening. */
    fun step(): Boolean {
        val src = source ?: return false
        val e = eng ?: return false
        val n = src.read(shorts)
        if (n <= 0) {
            micFailed()
            return false
        }
        for (i in 0 until n) floats[i] = shorts[i] / 32768f
        if (e.accept(if (n == CHUNK) floats else floats.copyOf(n)) == null) return true
        // The microphone closes before anything else runs on the detection.
        closeSource()
        heldUntil = clock() + HOLD_MAX_MS
        emit(WakeState.BUSY)
        onDetected(inputs.phrase)
        return true
    }

    /** The time of the next re-arm or retry, or null when no timer runs. */
    fun nextCheckAt(): Long? = when {
        heldUntil != 0L -> heldUntil
        busyUntil != 0L -> busyUntil
        else -> null
    }

    fun close() {
        closed = true
        closeSource()
        closeEngine()
        heldUntil = 0L
        busyUntil = 0L
    }

    private fun evaluate() {
        if (closed) return
        val now = clock()
        if (heldUntil != 0L && now >= heldUntil) heldUntil = 0L
        if (busyUntil != 0L && now >= busyUntil) busyUntil = 0L
        val key = inputs.phrase to inputs.sensitivity
        if (eng != null && key != engKey) closeEngine()
        if (engFailedKey != key) engFailedKey = null
        var next = WakeGate.state(inputs, held = heldUntil != 0L, micBusy = busyUntil != 0L)
        if (next == WakeState.ARMED) next = arm(key)
        if (next != WakeState.ARMED) closeSource()
        emit(next)
    }

    /** Makes the engine and the microphone ready. Returns ARMED, UNSUPPORTED or MIC_BUSY. */
    private fun arm(key: Pair<String, Sensitivity>): WakeState {
        if (eng == null) {
            if (engFailedKey == key) return WakeState.UNSUPPORTED
            eng = engine(inputs)
            if (eng == null) {
                engFailedKey = key
                return WakeState.UNSUPPORTED
            }
            engKey = key
            engFailedKey = null
        }
        if (source == null) {
            val s = audio()
            if (!s.open()) {
                s.close()
                busyUntil = clock() + BUSY_RETRY_MS
                return WakeState.MIC_BUSY
            }
            source = s
        }
        return WakeState.ARMED
    }

    private fun micFailed() {
        closeSource()
        busyUntil = clock() + BUSY_RETRY_MS
        emit(WakeState.MIC_BUSY)
    }

    private fun closeSource() {
        val active = source ?: return
        active.close()
        source = null
        // An utterance awaiting its trailing silence must not fire after privacy or pause ends.
        if (!closed) eng?.reset()
    }

    private fun closeEngine() {
        eng?.close()
        eng = null
        engKey = null
    }

    private fun emit(s: WakeState) {
        if (s == state) return
        state = s
        onState(s)
    }

    companion object {
        const val SAMPLE_RATE = 16_000
        const val CHUNK = 1_600
        const val REARM_MS = 1_500L
        const val HOLD_MAX_MS = 90_000L
        const val BUSY_RETRY_MS = 30_000L
    }
}
