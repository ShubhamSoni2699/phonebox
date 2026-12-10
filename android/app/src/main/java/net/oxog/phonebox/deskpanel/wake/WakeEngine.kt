package net.oxog.phonebox.deskpanel.wake

import java.io.Closeable

/** A keyword spotter. [accept] gets one chunk of samples in -1..1 and returns the detected keyword or null. */
interface WakeEngine : Closeable {
    fun accept(samples: FloatArray): String?
    fun reset()
}

/** A microphone. [open] returns false when another app holds the microphone. [read] returns the sample count or <= 0 on failure. */
interface AudioSource : Closeable {
    fun open(): Boolean
    fun read(buffer: ShortArray): Int
}
