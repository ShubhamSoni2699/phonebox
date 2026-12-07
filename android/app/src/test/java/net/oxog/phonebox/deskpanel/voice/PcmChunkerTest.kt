package net.oxog.phonebox.deskpanel.voice

import org.junit.Assert.assertArrayEquals
import org.junit.Test

class PcmChunkerTest {
    @Test fun anOddByteWaitsForTheNextRead() {
        val c = PcmChunker()
        assertArrayEquals(byteArrayOf(1, 2), c.feed(byteArrayOf(1, 2, 3), 3))
        assertArrayEquals(byteArrayOf(3, 4), c.feed(byteArrayOf(4), 1))
    }

    @Test fun onlyTheFilledPartOfTheBufferCounts() {
        val c = PcmChunker()
        assertArrayEquals(byteArrayOf(5, 6), c.feed(byteArrayOf(5, 6, 99, 99), 2))
        assertArrayEquals(byteArrayOf(), c.feed(byteArrayOf(7, 99), 1))
        assertArrayEquals(byteArrayOf(), c.feed(byteArrayOf(), 0))
        assertArrayEquals(byteArrayOf(7, 8, 9, 10), c.feed(byteArrayOf(8, 9, 10), 3))
    }
}
