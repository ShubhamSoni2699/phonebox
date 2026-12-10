package net.oxog.phonebox.deskpanel.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VoiceSettingsTest {
    private fun parse(json: String) = VoiceSettings.parse(json)!!

    @Test fun emptyJsonGivesTheDefaults() {
        val s = parse("{}")
        assertEquals("laptop", s.voice)
        assertEquals("af_heart", s.laptopVoice)
        assertEquals(1f, s.laptopSpeed)
        assertEquals("", s.phoneEngine)
        assertEquals("", s.phoneVoice)
        assertEquals(1f, s.phoneSpeed)
        assertEquals(1f, s.phonePitch)
        assertEquals(listOf("Yes?", "Mm-hmm?", "I'm listening."), s.wakeReplies)
        assertEquals(VoiceSettings(), s)
    }

    @Test fun knownValuesStay() {
        val s = parse("""{"voice":"phone","laptopVoice":"bm_george","laptopSpeed":1.2,"phoneEngine":"com.google.android.tts",
            "phoneVoice":"en-gb-x-rjs-local","phoneSpeed":1.5,"phonePitch":0.8,"wakeReplies":["Go ahead."]}""")
        assertEquals(VoiceSettings("phone", "bm_george", 1.2f, "com.google.android.tts", "en-gb-x-rjs-local", 1.5f, 0.8f, listOf("Go ahead.")), s)
    }

    @Test fun valuesAreClampedLikeTheAgentDoes() {
        assertEquals(1.3f, parse("""{"laptopSpeed":3}""").laptopSpeed)
        assertEquals(0.8f, parse("""{"laptopSpeed":0.1}""").laptopSpeed)
        assertEquals(2f, parse("""{"phoneSpeed":9}""").phoneSpeed)
        assertEquals(0.5f, parse("""{"phonePitch":0}""").phonePitch)
        assertEquals("laptop", parse("""{"voice":"cloud"}""").voice)
        assertEquals("af_heart", parse("""{"laptopVoice":"../etc"}""").laptopVoice)
        assertEquals("", parse("""{"phoneEngine":"com.evil;rm -rf"}""").phoneEngine)
        assertEquals(200, parse("""{"phoneVoice":"${"v".repeat(300)}"}""").phoneVoice.length)
    }

    @Test fun wakeRepliesAreCappedAndNeverEmpty() {
        val twelve = (0 until 12).joinToString(",") { "\"Reply $it\"" }
        assertEquals(10, parse("""{"wakeReplies":[$twelve]}""").wakeReplies.size)
        assertEquals("a".repeat(40), parse("""{"wakeReplies":["${"a".repeat(60)}"]}""").wakeReplies.single())
        assertEquals(VoiceSettings.DEFAULT_REPLIES, parse("""{"wakeReplies":[]}""").wakeReplies)
        assertEquals(VoiceSettings.DEFAULT_REPLIES, parse("""{"wakeReplies":["  ",""]}""").wakeReplies)
        assertEquals(listOf("Hi"), parse("""{"wakeReplies":["  Hi  ", 7, null]}""").wakeReplies)
    }

    @Test fun brokenJsonIsNull() {
        assertNull(VoiceSettings.parse("{not json"))
        assertNull(VoiceSettings.parse("[1,2]"))
    }
}
