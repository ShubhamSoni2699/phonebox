package net.oxog.phonebox.deskpanel

import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.service.quicksettings.TileService
import org.json.JSONArray

/** One [MicGate] for the whole process, kept in the app's preferences. */
object MicGates {
    private const val PREFS = "mic-privacy"
    @Volatile private var gate: MicGate? = null

    fun of(context: Context): MicGate = gate ?: synchronized(this) {
        gate ?: MicGate(PrefsStore(context.applicationContext)).also { gate = it; refreshTile(context.applicationContext, it) }
    }

    /** Keeps the Quick Settings tile in step when the panel, the laptop or the tile itself flips the switch. */
    private fun refreshTile(app: Context, gate: MicGate) {
        // Tiles exist from Android 7.0 (the tile service is disabled below that)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N)
            gate.addListener { TileService.requestListeningState(app, ComponentName(app, MicPrivacyTile::class.java)) }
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
