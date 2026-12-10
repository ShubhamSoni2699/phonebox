package net.oxog.phonebox.deskpanel.voice

import java.security.MessageDigest
import java.util.Locale

/**
 * The file name of a wake reply's audio in the app's cache: one copy for each source (laptop or phone), voice, speed,
 * pitch and phrase, so a change of any of them makes a new clip instead of playing an old one.
 */
object WakeReplyCache {
    fun key(source: String, voice: String, speed: Float, pitch: Float, text: String): String {
        val parts = listOf(source, voice, String.format(Locale.ROOT, "%.3f", speed), String.format(Locale.ROOT, "%.3f", pitch), text)
        val digest = MessageDigest.getInstance("SHA-256").digest(parts.joinToString("\u0000").toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(32)
    }
}
