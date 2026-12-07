package net.oxog.phonebox.deskpanel.voice

import org.json.JSONException
import org.json.JSONObject

/**
 * The voice settings the panel sends with bridge.setVoice (Settings › Voice assistant): which voice speaks, the
 * laptop voice and its speed, the phone's engine, voice, speed and pitch, and the wake replies. [parse] clamps each
 * value the way the agent does, so a hand-edited config cannot reach the engines out of range.
 */
data class VoiceSettings(
    val voice: String = "laptop",
    val laptopVoice: String = "af_heart",
    val laptopSpeed: Float = 1f,
    val phoneEngine: String = "",
    val phoneVoice: String = "",
    val phoneSpeed: Float = 1f,
    val phonePitch: Float = 1f,
    val wakeReplies: List<String> = DEFAULT_REPLIES,
) {
    /** The laptop voice speaks first (the phone's voice is the fallback). */
    val laptop: Boolean get() = voice == "laptop"

    companion object {
        val DEFAULT_REPLIES = listOf("Yes?", "Mm-hmm?", "I'm listening.")
        private const val MAX_REPLIES = 10
        private const val MAX_REPLY_LENGTH = 40
        private const val MAX_VOICE_NAME = 200
        private val VOICE_ID = Regex("^[a-z]{2}_[a-z]{1,30}$")      // a Kokoro voice id such as af_heart
        private val ENGINE = Regex("^[a-zA-Z0-9_.]{0,200}$")      // an Android package name

        /** Null when [json] is not a JSON object. */
        fun parse(json: String): VoiceSettings? {
            val o = try { JSONObject(json) } catch (e: JSONException) { return null }
            val laptopVoice = text(o, "laptopVoice").takeIf { VOICE_ID.matches(it) } ?: "af_heart"
            val engine = text(o, "phoneEngine").takeIf { ENGINE.matches(it) } ?: ""
            val replies = o.optJSONArray("wakeReplies")?.let { a ->
                (0 until a.length()).mapNotNull { a.opt(it) as? String }
                    .map { clean(it).let { r -> if (r.length > MAX_REPLY_LENGTH) r.take(MAX_REPLY_LENGTH).trimEnd() else r } }
                    .filter { it.isNotEmpty() }
                    .take(MAX_REPLIES)
            }.orEmpty()
            return VoiceSettings(
                voice = if (text(o, "voice").lowercase() == "phone") "phone" else "laptop",
                laptopVoice = laptopVoice,
                laptopSpeed = number(o, "laptopSpeed", 0.8f, 1.3f),
                phoneEngine = engine,
                phoneVoice = clean(text(o, "phoneVoice")).take(MAX_VOICE_NAME),
                phoneSpeed = number(o, "phoneSpeed", 0.5f, 2f),
                phonePitch = number(o, "phonePitch", 0.5f, 2f),
                wakeReplies = replies.ifEmpty { DEFAULT_REPLIES },
            )
        }

        // Android's optString turns a JSON null into "null"; a string or nothing
        private fun text(o: JSONObject, key: String): String = ((o.opt(key) as? String) ?: "").trim()

        private fun clean(s: String): String = s.filterNot { it.isISOControl() }.trim()

        private fun number(o: JSONObject, key: String, min: Float, max: Float): Float {
            val v = (o.opt(key) as? Number)?.toDouble() ?: return 1f
            return if (v.isFinite()) v.toFloat().coerceIn(min, max) else 1f
        }
    }
}
