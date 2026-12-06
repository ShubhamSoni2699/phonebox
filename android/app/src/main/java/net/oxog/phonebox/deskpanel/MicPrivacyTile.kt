package net.oxog.phonebox.deskpanel

import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.annotation.RequiresApi

/**
 * Quick Settings tile (Edit tiles › Mic privacy): shows whether the microphone privacy switch is on, and flips it.
 * Active = privacy on = the microphone stays closed.
 */
// RequiresApi: the app may install below Android 7, where Quick Settings tiles don't exist (like PanelTile)
@RequiresApi(Build.VERSION_CODES.N)
class MicPrivacyTile : TileService() {
    override fun onStartListening() = show()

    override fun onClick() {
        val gate = MicGates.of(this)
        gate.set(!gate.on, MicGate.Source.TILE)
        show()
    }

    private fun show() {
        qsTile?.apply {
            state = if (MicGates.of(this@MicPrivacyTile).on) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            updateTile()
        }
    }
}
