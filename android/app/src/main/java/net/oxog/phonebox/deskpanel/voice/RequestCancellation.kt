package net.oxog.phonebox.deskpanel.voice

import java.io.InterruptedIOException
import java.net.HttpURLConnection

/** Disconnects the current transport even while the agent is still producing the first audio. */
class RequestCancellation {
    private var connection: HttpURLConnection? = null
    @Volatile var cancelled = false
        private set

    @Synchronized fun attach(next: HttpURLConnection) {
        if (cancelled) throw InterruptedIOException("Speech request cancelled")
        connection = next
    }

    fun cancel() {
        val active = synchronized(this) {
            cancelled = true
            connection.also { connection = null }
        }
        active?.disconnect()
    }
}
