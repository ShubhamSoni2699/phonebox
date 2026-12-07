package net.oxog.phonebox.deskpanel.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class PcmFormatTest {
    @Test fun theRateComesFromTheContentType() {
        assertEquals(24000, PcmFormat.rateOf("audio/L16; rate=24000; channels=1"))
        assertEquals(22050, PcmFormat.rateOf("audio/L16;rate=22050"))
        assertEquals(24000, PcmFormat.rateOf("audio/L16"))             // the default
        assertEquals(24000, PcmFormat.rateOf(null))
        assertEquals(24000, PcmFormat.rateOf("audio/L16; rate=99999999")) // out of range
    }

    private fun wav(rate: Int, bits: Int, channels: Int, data: ByteArray, extraChunk: Boolean = false): ByteArray {
        val extra = if (extraChunk) 8 + 4 else 0
        val b = ByteBuffer.allocate(44 + extra + data.size).order(ByteOrder.LITTLE_ENDIAN)
        b.put("RIFF".toByteArray()).putInt(36 + extra + data.size).put("WAVE".toByteArray())
        b.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(channels.toShort()).putInt(rate)
            .putInt(rate * channels * bits / 8).putShort((channels * bits / 8).toShort()).putShort(bits.toShort())
        if (extraChunk) b.put("LIST".toByteArray()).putInt(4).put("INFO".toByteArray())
        b.put("data".toByteArray()).putInt(data.size).put(data)
        return b.array()
    }

    @Test fun aWavGivesItsRateAndItsSamples() {
        val w = PcmFormat.wav(wav(22050, 16, 1, byteArrayOf(1, 2, 3, 4), extraChunk = true))!!
        assertEquals(22050, w.rate)
        assertEquals(listOf<Byte>(1, 2, 3, 4), w.bytes.copyOfRange(w.offset, w.offset + w.length).toList())
    }

    @Test fun onlyMono16BitPcmPlays() {
        assertNull(PcmFormat.wav(wav(22050, 8, 1, byteArrayOf(1, 2))))
        assertNull(PcmFormat.wav(wav(22050, 16, 2, byteArrayOf(1, 2, 3, 4))))
        assertNull(PcmFormat.wav(ByteArray(10)))
        assertNull(PcmFormat.wav("RIFF....WAVEjunk".toByteArray()))
    }

    @Test fun pcmBecomesAWavThatReadsBack() {
        val pcm = byteArrayOf(1, 2, 3, 4, 5, 6)
        val bytes = PcmFormat.toWav(pcm, 24000)
        assertEquals(44 + 6, bytes.size)
        val w = PcmFormat.wav(bytes)!!
        assertEquals(24000, w.rate)
        assertEquals(pcm.toList(), bytes.copyOfRange(w.offset, w.offset + w.length).toList())
        assertEquals(PcmFormat.toWav(byteArrayOf(1, 2), 24000).size, PcmFormat.toWav(byteArrayOf(1, 2, 3), 24000).size) // whole samples only
    }

    @Test fun aCutDataChunkPlaysWhatIsThere() {
        val full = wav(16000, 16, 1, byteArrayOf(1, 2, 3, 4, 5, 6))
        val w = PcmFormat.wav(full.copyOf(full.size - 3))!!   // the engine stopped writing early
        assertEquals(2, w.length)                               // whole samples only
    }
}
