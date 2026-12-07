package net.oxog.phonebox.deskpanel.voice

/**
 * The laptop voice arrives as 16-bit PCM in reads of any length. An AudioTrack must get whole samples, so a read that
 * ends in the middle of a sample keeps its last byte for the next read.
 */
class PcmChunker {
    private var carry: Byte? = null

    /** The whole samples of the first [len] bytes of [bytes], after the byte kept from the read before. */
    fun feed(bytes: ByteArray, len: Int): ByteArray {
        val kept = carry
        val total = len + (if (kept != null) 1 else 0)
        val whole = total - total % 2
        val out = ByteArray(whole)
        var i = 0
        if (kept != null && whole > 0) out[i++] = kept
        val fromBytes = whole - i
        System.arraycopy(bytes, 0, out, i, fromBytes)
        carry = when {
            total % 2 == 0 -> null
            whole == 0 -> kept ?: bytes[0]   // one byte in all: keep it
            else -> bytes[len - 1]
        }
        return out
    }
}
