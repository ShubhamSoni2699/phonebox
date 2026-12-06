package net.oxog.phonebox.deskpanel

import java.util.concurrent.CopyOnWriteArrayList

/** Where the privacy switch is kept between runs. */
interface PrivacyStore {
    fun load(): Boolean
    fun save(on: Boolean)
    /** The id of the last laptop request that the gate accepted, or null. */
    fun lastRequest(): String?
    fun saveRequest(id: String)
}

/**
 * The one microphone privacy switch of the phone. Every path that opens the microphone asks [canOpen] first.
 * Privacy on = the microphone stays closed. The laptop can only turn privacy on, and one laptop request id works once.
 */
class MicGate(private val store: PrivacyStore) {
    enum class Source { PANEL, TILE, LAPTOP }

    @Volatile var on: Boolean = store.load()
        private set
    private val listeners = CopyOnWriteArrayList<(Boolean) -> Unit>()

    fun canOpen(): Boolean = !on

    /** Returns true when the state changed. A blank [request] means none. Listeners run on the caller's thread. */
    @Synchronized
    fun set(on: Boolean, source: Source, request: String? = null): Boolean {
        val id = request?.takeIf { it.isNotBlank() }
        if (source == Source.LAPTOP) {
            if (!on) return false
            if (id != null) {
                if (id == store.lastRequest()) return false
                store.saveRequest(id)
            }
        }
        if (this.on == on) return false
        this.on = on
        store.save(on)
        listeners.forEach { it(on) }
        return true
    }

    /** Returns the function that removes the listener. */
    fun addListener(listener: (Boolean) -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }
}
