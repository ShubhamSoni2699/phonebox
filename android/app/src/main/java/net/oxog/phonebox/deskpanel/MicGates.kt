package net.oxog.phonebox.deskpanel

import android.content.Context
import org.json.JSONArray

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
        private fun requests(): List<String> = runCatching {
            JSONArray(prefs.getString("requests", "[]")).let { a -> List(a.length()) { a.getString(it) } }
        }.getOrDefault(emptyList())
        override fun hasRequest(id: String) = id in requests()
        override fun saveRequest(id: String) {
            val kept = (requests() + id).takeLast(MicGate.REMEMBERED_REQUESTS)
            prefs.edit().putString("requests", JSONArray(kept).toString()).commit()
        }
    }
}
