package net.oxog.phonebox.deskpanel.wake

import org.junit.Assert.assertEquals
import org.junit.Test

class WakeGateTest {
    private val ready = WakeInputs(enabled = true, micGranted = true, online = true, resumed = true)

    private fun state(i: WakeInputs, held: Boolean = false, micBusy: Boolean = false) =
        WakeGate.state(i, held, micBusy)

    @Test fun armedWhenNothingBlocks() = assertEquals(WakeState.ARMED, state(ready))

    @Test fun privacyWinsOverOffline() =
        assertEquals(WakeState.PRIVACY, state(ready.copy(privacy = true, online = false)))

    @Test fun offWinsOverPrivacy() =
        assertEquals(WakeState.OFF, state(ready.copy(enabled = false, privacy = true)))

    @Test fun aSpokenReplyBlocks() = assertEquals(WakeState.BUSY, state(ready.copy(speaking = true)))

    @Test fun aHeldWakeBlocks() = assertEquals(WakeState.BUSY, state(ready, held = true))

    @Test fun pausedPanelIsOff() = assertEquals(WakeState.OFF, state(ready.copy(resumed = false)))

    @Test fun busyMicrophone() = assertEquals(WakeState.MIC_BUSY, state(ready, micBusy = true))

    @Test fun unsupportedWinsOverPrivacy() =
        assertEquals(WakeState.UNSUPPORTED, state(ready.copy(supported = false, privacy = true)))

    @Test fun missingPermissionAndOfflineAreReported() {
        assertEquals(WakeState.NO_PERMISSION, state(ready.copy(micGranted = false, online = false)))
        assertEquals(WakeState.OFFLINE, state(ready.copy(online = false)))
    }
}
