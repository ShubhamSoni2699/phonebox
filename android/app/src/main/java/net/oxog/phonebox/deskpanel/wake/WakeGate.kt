package net.oxog.phonebox.deskpanel.wake

/** Why the wake-word listener does or does not listen. `js` is the name the panel receives. */
enum class WakeState(val js: String) {
    ARMED("armed"), OFF("off"), PRIVACY("privacy"), OFFLINE("offline"),
    BUSY("busy"), MIC_BUSY("mic-busy"), NO_PERMISSION("no-permission"), UNSUPPORTED("unsupported"),
}

enum class Sensitivity(val threshold: Double, val boost: Double) {
    LOW(0.35, 1.0), NORMAL(0.25, 1.5), HIGH(0.15, 2.0),
}

data class WakeInputs(
    val enabled: Boolean = false,
    val phrase: String = "dexter",
    val sensitivity: Sensitivity = Sensitivity.NORMAL,
    val privacy: Boolean = false,
    val micGranted: Boolean = false,
    val supported: Boolean = true,
    val online: Boolean = false,
    val resumed: Boolean = false,
    val dictating: Boolean = false,
    val recording: Boolean = false,
    val speaking: Boolean = false,
)

object WakeGate {
    /** The listener reads audio only when this returns [WakeState.ARMED]. */
    fun state(i: WakeInputs, held: Boolean, micBusy: Boolean): WakeState = when {
        !i.enabled -> WakeState.OFF
        !i.supported -> WakeState.UNSUPPORTED
        i.privacy -> WakeState.PRIVACY
        !i.micGranted -> WakeState.NO_PERMISSION
        !i.online -> WakeState.OFFLINE
        !i.resumed -> WakeState.OFF
        i.dictating || i.recording || i.speaking || held -> WakeState.BUSY
        micBusy -> WakeState.MIC_BUSY
        else -> WakeState.ARMED
    }
}
