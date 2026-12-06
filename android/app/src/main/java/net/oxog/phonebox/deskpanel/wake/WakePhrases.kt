package net.oxog.phonebox.deskpanel.wake

import java.util.Locale

/** The phrase presets and their keyword lines for the sherpa-onnx keyword spotter. */
object WakePhrases {
    private const val DEFAULT = "dexter"

    // Tokens come from `sherpa-onnx-cli text2token` on the gigaspeech 3.3M model; keyword is the @ tag.
    private class Preset(val tokens: String, val keyword: String)

    private val presets = linkedMapOf(
        "dexter" to Preset("▁DE X TER", "DEXTER"),
        "hey-dexter" to Preset("▁HE Y ▁DE X TER", "HEY_DEXTER"),
        "hey-jarvis" to Preset("▁HE Y ▁JA R VI S", "HEY_JARVIS"),
    )

    val ids: List<String> = presets.keys.toList()

    fun normalize(id: String?): String = if (id != null && id in presets) id else DEFAULT

    fun keywordLine(id: String, s: Sensitivity): String {
        val p = presets.getValue(normalize(id))
        return String.format(Locale.ROOT, "%s :%s #%s @%s", p.tokens, s.boost, s.threshold, p.keyword)
    }
}
