package net.oxog.phonebox.deskpanel.voice

/** The two audio formats the phone plays itself: the laptop voice's raw PCM and the WAV clips of the phone's engine. */
object PcmFormat {
    const val DEFAULT_RATE = 24000

    /** The sample rate in "audio/L16; rate=24000; channels=1"; [DEFAULT_RATE] when it is missing or odd. */
    fun rateOf(contentType: String?): Int {
        val rate = contentType?.split(';')?.map { it.trim() }
            ?.firstOrNull { it.startsWith("rate=", ignoreCase = true) }?.substringAfter('=')?.trim()?.toIntOrNull()
        return if (rate != null && rate in 8000..48000) rate else DEFAULT_RATE
    }

    /** Where the samples of a WAV file are: [bytes] from [offset], [length] bytes of mono 16-bit PCM at [rate]. */
    class Wav(val bytes: ByteArray, val rate: Int, val offset: Int, val length: Int)

    /** A mono 16-bit PCM WAV file (what Android's synthesizeToFile writes), else null. */
    fun wav(bytes: ByteArray): Wav? {
        if (bytes.size < 12 || String(bytes, 0, 4, Charsets.US_ASCII) != "RIFF" || String(bytes, 8, 4, Charsets.US_ASCII) != "WAVE") return null
        var at = 12
        var rate = 0
        var ok = false
        while (at + 8 <= bytes.size) {
            val id = String(bytes, at, 4, Charsets.US_ASCII)
            val size = int32(bytes, at + 4)
            val body = at + 8
            if (size < 0) return null
            when (id) {
                "fmt " -> {
                    if (size < 16 || body + 16 > bytes.size) return null
                    val format = int16(bytes, body)
                    val channels = int16(bytes, body + 2)
                    rate = int32(bytes, body + 4)
                    val bits = int16(bytes, body + 14)
                    ok = format == 1 && channels == 1 && bits == 16 && rate in 8000..48000
                }
                "data" -> {
                    if (!ok) return null
                    val length = minOf(size, bytes.size - body).let { it - it % 2 }
                    return Wav(bytes, rate, body, length)
                }
            }
            at = body + size + (size and 1) // chunks are padded to an even size
        }
        return null
    }

    /** Mono 16-bit [pcm] at [rate] as a WAV file (a last odd byte is dropped). */
    fun toWav(pcm: ByteArray, rate: Int): ByteArray {
        val length = pcm.size - pcm.size % 2
        val out = ByteArray(44 + length)
        fun put(at: Int, text: String) = text.toByteArray(Charsets.US_ASCII).copyInto(out, at)
        fun put16(at: Int, v: Int) { out[at] = v.toByte(); out[at + 1] = (v shr 8).toByte() }
        fun put32(at: Int, v: Int) { put16(at, v and 0xFFFF); put16(at + 2, v ushr 16) }
        put(0, "RIFF"); put32(4, 36 + length); put(8, "WAVE")
        put(12, "fmt "); put32(16, 16); put16(20, 1); put16(22, 1); put32(24, rate); put32(28, rate * 2); put16(32, 2); put16(34, 16)
        put(36, "data"); put32(40, length)
        pcm.copyInto(out, 44, 0, length)
        return out
    }

    private fun int16(b: ByteArray, at: Int): Int = (b[at].toInt() and 0xFF) or ((b[at + 1].toInt() and 0xFF) shl 8)
    private fun int32(b: ByteArray, at: Int): Int = int16(b, at) or (int16(b, at + 2) shl 16)
}
