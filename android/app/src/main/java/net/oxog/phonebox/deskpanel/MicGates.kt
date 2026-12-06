package net.oxog.phonebox.deskpanel

import android.content.Context

/** One [MicGate] for the whole process, kept in the app's preferences. */
object MicGates {
    private const val PREFS = "mic-privacy"
    @Volatile private var gate: MicGate? = null

    fun of(context: Context): MicGate = gate ?: synchronized(this) {
        gate ?: MicGate(PrefsStore(context.applicationContext)).also { gate = it }
    }

    private class PrefsStore(context: Context) : PrivacyStore {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        override fun load() = prefs.getBoolean("on", false)
        // commit(): the switch must survive a process kill right after it turns on
        override fun save(on: Boolean) { prefs.edit().putBoolean("on", on).commit() }
        override fun lastRequest(): String? = prefs.getString("request", null)
        override fun saveRequest(id: String) { prefs.edit().putString("request", id).commit() }
    }
}
