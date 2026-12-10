package net.oxog.phonebox.deskpanel.wake

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.util.Log
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import net.oxog.phonebox.deskpanel.BuildConfig
import java.io.File
import java.io.IOException

/**
 * The sherpa-onnx keyword spotter, on one thread. The model is in the APK under assets/kws/. sherpa-onnx adds the
 * phrases of createStream(keywords) to the phrases of its keywords file, and with an AssetManager it reads that file
 * from the assets too; so the one phrase in use goes in a keywords file of its own in cacheDir, and the spotter reads
 * the model from a copy in noBackupFilesDir.
 */
class SherpaWakeEngine private constructor(private val spotter: KeywordSpotter) : WakeEngine {
    private var stream: OnlineStream = spotter.createStream()

    override fun accept(samples: FloatArray): String? {
        stream.acceptWaveform(samples, WakeListener.SAMPLE_RATE)
        while (spotter.isReady(stream)) {
            spotter.decode(stream)
            val keyword = spotter.getResult(stream).keyword
            if (keyword.isNotEmpty()) {
                spotter.reset(stream) // sherpa-onnx: reset the stream right after a detection
                return keyword
            }
        }
        return null
    }

    /** Drops the audio heard so far: the next phrase starts on a new stream. */
    override fun reset() {
        stream.release()
        stream = spotter.createStream()
    }

    override fun close() {
        stream.release()
        spotter.release()
    }

    companion object {
        private const val TAG = "PhoneBoxWake"
        /** The minSdkVersion of the sherpa-onnx 2.0.3 AAR. Task 0B may raise it to the lowest API level that works. */
        const val MIN_SDK = 21
        private const val ENCODER = "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx"
        private const val DECODER = "decoder-epoch-12-avg-2-chunk-16-left-64.onnx"
        private const val JOINER = "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx"
        private const val TOKENS = "tokens.txt"
        private val MODEL = listOf(ENCODER, DECODER, JOINER, TOKENS)

        /**
         * The spotter for [phrase] (a [WakePhrases] id) at [s]. Null if the native library does not load (the first
         * native call throws, for example UnsatisfiedLinkError), the phone's Android is older than [MIN_SDK], or the
         * model cannot be read. Call it on the wake thread: the first call copies the model (about 6 MB).
         */
        @SuppressLint("ObsoleteSdkInt") // MIN_SDK is the app's minSdk today; the check stays for a higher one
        fun create(context: Context, phrase: String, s: Sensitivity): SherpaWakeEngine? {
            if (Build.VERSION.SDK_INT < MIN_SDK) return null
            return try {
                // one copy of the model and one keywords file for the whole process
                synchronized(this) {
                    val dir = model(context)
                    val keywords = File(context.cacheDir, "wake-keywords.txt")
                    keywords.writeText(WakePhrases.keywordLine(phrase, s) + "\n")
                    val spotter = KeywordSpotter(config = config(dir, keywords))
                    try {
                        SherpaWakeEngine(spotter)
                    } catch (t: Throwable) {
                        spotter.release()
                        throw t
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "keyword spotter unavailable: $t")
                null
            }
        }

        /** Copies the model out of the APK when the model of this build ([BuildConfig.KWS_MODEL_SHA256]) is not there yet. */
        private fun model(context: Context): File {
            val dir = File(context.noBackupFilesDir, "kws")
            val stamp = File(dir, "model.sha256")
            if (stamp.isFile && stamp.readText() == BuildConfig.KWS_MODEL_SHA256 && MODEL.all { File(dir, it).isFile }) return dir
            if (!dir.isDirectory && !dir.mkdirs()) throw IOException("cannot make $dir")
            stamp.delete()
            for (name in MODEL) {
                val part = File(dir, "$name.part")
                context.assets.open("kws/$name").use { input -> part.outputStream().use { input.copyTo(it) } }
                if (!part.renameTo(File(dir, name))) throw IOException("cannot write ${File(dir, name)}")
            }
            stamp.writeText(BuildConfig.KWS_MODEL_SHA256)
            return dir
        }

        private fun config(dir: File, keywords: File) = KeywordSpotterConfig(
            featConfig = FeatureConfig(sampleRate = WakeListener.SAMPLE_RATE, featureDim = 80),
            modelConfig = OnlineModelConfig(
                transducer = OnlineTransducerModelConfig(
                    encoder = File(dir, ENCODER).path,
                    decoder = File(dir, DECODER).path,
                    joiner = File(dir, JOINER).path,
                ),
                tokens = File(dir, TOKENS).path,
                numThreads = 1,
                modelType = "zipformer2",
            ),
            keywordsFile = keywords.path,
        )
    }
}
