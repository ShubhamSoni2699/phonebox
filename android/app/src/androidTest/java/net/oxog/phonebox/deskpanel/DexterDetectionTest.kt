package net.oxog.phonebox.deskpanel

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import net.oxog.phonebox.deskpanel.wake.DexterWakeEngine
import net.oxog.phonebox.deskpanel.wake.Sensitivity
import net.oxog.phonebox.deskpanel.wake.WakeListener
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(AndroidJUnit4::class)
class DexterDetectionTest {
    private val app = InstrumentationRegistry.getInstrumentation()

    // Synthetic eSpeak NG en-us, 155 wpm, mono 16 kHz signed little-endian PCM.
    private fun replay(engine: DexterWakeEngine, clip: String): List<String> {
        val bytes = app.context.assets.open("wake/$clip.pcm").use { it.readBytes() }
        val pcm = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        val hits = mutableListOf<String>()
        val silence = FloatArray(WakeListener.CHUNK)
        repeat(5) { engine.accept(silence)?.let(hits::add) }
        while (pcm.hasRemaining()) {
            val samples = FloatArray(minOf(WakeListener.CHUNK, pcm.remaining())) { pcm.get() / 32768f }
            engine.accept(samples)?.let(hits::add)
        }
        repeat(18) { engine.accept(silence)?.let(hits::add) }
        engine.reset()
        return hits
    }

    @Test fun recognizesEachConfiguredPhraseAndRejectsSimilarSpeech() {
        for (id in listOf("dexter", "hey-dexter")) {
            checkNotNull(DexterWakeEngine.create(app.targetContext, id, Sensitivity.NORMAL)).use { engine ->
                assertEquals(emptyList<String>(), replay(engine, "texture"))
                if (id == "hey-dexter") assertEquals(emptyList<String>(), replay(engine, "dexter"))
                assertEquals(listOf(id.replace('-', ' ')), replay(engine, id))
            }
        }
    }
}
