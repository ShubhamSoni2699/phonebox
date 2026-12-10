package net.oxog.phonebox.deskpanel

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The WebView records sound (the Intercom recorder's getUserMedia) only while the app holds MODIFY_AUDIO_SETTINGS as
 * well as RECORD_AUDIO. Without it Chromium logs "Requires MODIFY_AUDIO_SETTINGS and RECORD_AUDIO. No audio device will
 * be available for recording", and getUserMedia fails with NotReadableError although no other app uses the microphone.
 */
class ManifestTest {
    // Gradle runs unit tests in the module's folder
    private val manifest = File("src/main/AndroidManifest.xml").readText()

    private fun declares(permission: String) =
        Regex("""<uses-permission\s+android:name="android\.permission\.$permission"\s*/>""").containsMatchIn(manifest)

    @Test
    fun theWebViewMayRecordSound() {
        assertTrue(declares("RECORD_AUDIO"))
        assertTrue("the WebView records only with MODIFY_AUDIO_SETTINGS as well", declares("MODIFY_AUDIO_SETTINGS"))
    }

    @Test
    fun micPrivacyTileIsDeclared() {
        val tile = Regex("""<service[^>]*android:name="\.MicPrivacyTile"[^>]*>""").find(manifest)!!.value
        assertTrue(tile.contains("""android:permission="android.permission.BIND_QUICK_SETTINGS_TILE""""))
        assertTrue(tile.contains("""android:enabled="@bool/quick_settings_tile""""))
    }
}
