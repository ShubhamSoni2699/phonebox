package net.oxog.phonebox.deskpanel.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeReplyCacheTest {
    private val base = WakeReplyCache.key("laptop", "af_heart", 1f, 1f, "Yes?")

    @Test fun theKeyIs32HexCharactersAndStable() {
        assertEquals(32, base.length)
        assertTrue(base.all { it in '0'..'9' || it in 'a'..'f' })
        assertEquals(base, WakeReplyCache.key("laptop", "af_heart", 1f, 1f, "Yes?"))
    }

    @Test fun theKeyChangesWithEachInput() {
        val others = listOf(
            WakeReplyCache.key("phone", "af_heart", 1f, 1f, "Yes?"),
            WakeReplyCache.key("laptop", "bm_george", 1f, 1f, "Yes?"),
            WakeReplyCache.key("laptop", "af_heart", 1.1f, 1f, "Yes?"),
            WakeReplyCache.key("laptop", "af_heart", 1f, 1.2f, "Yes?"),
            WakeReplyCache.key("laptop", "af_heart", 1f, 1f, "Mm-hmm?"),
            // the parts cannot run into each other
            WakeReplyCache.key("laptopa", "f_heart", 1f, 1f, "Yes?"),
        )
        for (k in others) assertNotEquals(base, k)
        assertEquals(others.size, others.toSet().size)
    }
}
