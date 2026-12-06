package net.oxog.phonebox.deskpanel.wake

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class WakePhrasesTest {
    @Test fun normalLineForDexter() =
        assertEquals("▁DE X TER :1.5 #0.25 @DEXTER", WakePhrases.keywordLine("dexter", Sensitivity.NORMAL))

    @Test fun otherPhrasesAndSensitivities() {
        assertEquals("▁HE Y ▁DE X TER :1.0 #0.35 @HEY_DEXTER", WakePhrases.keywordLine("hey-dexter", Sensitivity.LOW))
        assertEquals("▁HE Y ▁JA R VI S :2.0 #0.15 @HEY_JARVIS", WakePhrases.keywordLine("hey-jarvis", Sensitivity.HIGH))
    }

    @Test fun idsListThePresets() = assertEquals(listOf("dexter", "hey-dexter", "hey-jarvis"), WakePhrases.ids)

    @Test fun unknownPhraseFallsBack() {
        assertEquals("dexter", WakePhrases.normalize("computer"))
        assertEquals("dexter", WakePhrases.normalize(null))
        assertEquals("hey-jarvis", WakePhrases.normalize("hey-jarvis"))
        assertEquals(
            WakePhrases.keywordLine("dexter", Sensitivity.NORMAL),
            WakePhrases.keywordLine("computer", Sensitivity.NORMAL),
        )
    }

    @Test fun numbersUseADotInEveryLocale() {
        val saved = Locale.getDefault()
        try {
            Locale.setDefault(Locale.GERMANY)
            assertTrue(WakePhrases.keywordLine("dexter", Sensitivity.NORMAL).contains(":1.5 #0.25"))
        } finally {
            Locale.setDefault(saved)
        }
    }
}
