package net.oxog.phonebox.deskpanel.wake

import android.content.Context
import android.util.Log
import net.oxog.phonebox.deskpanel.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import java.io.File
import java.io.IOException
import java.util.zip.ZipInputStream

/** Evaluate the complete utterance after its trailing pause to reject similar-sounding words. */
class DexterWakeEngine private constructor(
    private val model: Model,
    private val recognizer: Recognizer,
    private val phrase: String,
    private val confidence: Double,
) : WakeEngine {
    private val pcm = ShortArray(WakeListener.CHUNK)

    override fun accept(samples: FloatArray): String? {
        for (i in samples.indices) pcm[i] = (samples[i] * 32768).toInt().coerceIn(-32768, 32767).toShort()
        if (!recognizer.acceptWaveForm(pcm, samples.size)) return null
        val result = JSONObject(recognizer.result)
        if (result.optString("text") != phrase) return null
        val words = result.optJSONArray("result") ?: return null
        if (words.length() == 0) return null
        for (i in 0 until words.length()) {
            if (words.getJSONObject(i).optDouble("conf", 0.0) < confidence) return null
        }
        return phrase
    }

    override fun reset() = recognizer.reset()

    override fun close() {
        recognizer.close()
        model.close()
    }

    companion object {
        // Alternatives allow acoustically similar words and unrelated speech to be rejected.
        private val alternatives = listOf("doctor", "texture", "text her", "dexterous", "dextrose", "extra", "[unk]")

        fun create(context: Context, id: String, sensitivity: Sensitivity): DexterWakeEngine? {
            val phrase = if (id == "hey-dexter") "hey dexter" else "dexter"
            val threshold = when (sensitivity) {
                Sensitivity.LOW -> 0.90
                Sensitivity.NORMAL -> 0.75
                Sensitivity.HIGH -> 0.55
            }
            return try {
                val model = Model(modelDirectory(context).path)
                try {
                    val grammar = JSONArray(listOf(phrase) + alternatives).toString()
                    val recognizer = Recognizer(model, WakeListener.SAMPLE_RATE.toFloat(), grammar)
                    recognizer.setWords(true)
                    DexterWakeEngine(model, recognizer, phrase, threshold)
                } catch (t: Throwable) {
                    model.close()
                    throw t
                }
            } catch (e: Exception) {
                Log.w("PhoneBoxWake", "Cannot open the Dexter recognizer", e)
                null
            } catch (e: LinkageError) {
                Log.w("PhoneBoxWake", "Cannot load the Dexter recognizer", e)
                null
            }
        }

        // Vosk requires files. Publish the versioned directory only after extraction completes.
        @Synchronized
        private fun modelDirectory(context: Context): File {
            val dir = File(context.noBackupFilesDir, "dexter-" + BuildConfig.DEXTER_MODEL_SHA256)
            if (dir.isDirectory) return dir
            val staging = File(dir.parentFile, dir.name + ".part")
            staging.deleteRecursively()
            if (!staging.mkdirs()) throw IOException("Cannot create model directory")
            ZipInputStream(context.assets.open("dexter-model.zip").buffered()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    if (entry.isDirectory) continue
                    val file = File(staging, entry.name.substringAfter('/')).canonicalFile
                    require(file.path.startsWith(staging.canonicalPath + File.separator))
                    file.parentFile?.mkdirs()
                    file.outputStream().buffered().use { zip.copyTo(it) }
                }
            }
            if (!staging.renameTo(dir)) throw IOException("Cannot publish Dexter model")
            return dir
        }
    }
}
