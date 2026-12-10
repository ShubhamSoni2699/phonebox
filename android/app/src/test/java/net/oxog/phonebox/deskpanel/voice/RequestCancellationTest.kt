package net.oxog.phonebox.deskpanel.voice

import java.io.InterruptedIOException
import java.net.HttpURLConnection
import java.net.URL
import org.junit.Assert.*
import org.junit.Test

class RequestCancellationTest {
    @Test fun stoppingBeforeHeadersDisconnectsTheActiveRequestAndPreventsRetry() {
        val request = RequestCancellation()
        val connection = object : HttpURLConnection(URL("https://localhost")) {
            var disconnected = false
            override fun disconnect() { disconnected = true }
            override fun connect() {}
            override fun usingProxy() = false
        }
        request.attach(connection)
        request.cancel()
        assertTrue(connection.disconnected)
        assertThrows(InterruptedIOException::class.java) { request.attach(connection) }
    }
}
