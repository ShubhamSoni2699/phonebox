package net.oxog.phonebox.deskpanel

import net.oxog.phonebox.deskpanel.MicGate.Source.LAPTOP
import net.oxog.phonebox.deskpanel.MicGate.Source.PANEL
import net.oxog.phonebox.deskpanel.MicGate.Source.TILE
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicGateTest {
    private class FakeStore : PrivacyStore {
        var on = false
        val requests = mutableListOf<String>()
        override fun load() = on
        override fun save(on: Boolean) { this.on = on }
        override fun hasRequest(id: String) = id in requests
        override fun saveRequest(id: String) { requests += id; while (requests.size > MicGate.REMEMBERED_REQUESTS) requests.removeAt(0) }
    }

    private val store = FakeStore()
    private val seen = mutableListOf<Boolean>()

    @Test fun offByDefault() { val g = MicGate(store); assertFalse(g.on); assertTrue(g.canOpen()) }

    @Test fun turningOnNotifiesOnceAndPersists() {
        val g = MicGate(store)
        g.addListener { seen += it }
        assertTrue(g.set(true, PANEL)); assertFalse(g.set(true, PANEL))
        assertEquals(listOf(true), seen); assertTrue(store.load()); assertFalse(g.canOpen())
    }

    @Test fun laptopCanOnlyTurnPrivacyOn() {
        val g = MicGate(store)
        g.set(true, PANEL); assertFalse(g.set(false, LAPTOP, "r1")); assertTrue(g.on)
    }

    @Test fun replayedLaptopRequestIsIgnored() {
        val g = MicGate(store)
        assertTrue(g.set(true, LAPTOP, "r1")); g.set(false, PANEL); assertFalse(g.set(true, LAPTOP, "r1")); assertFalse(g.on)
    }

    @Test fun olderReplayedLaptopRequestIsIgnored() {
        val g = MicGate(store)
        assertTrue(g.set(true, LAPTOP, "r1")); g.set(false, PANEL)
        assertTrue(g.set(true, LAPTOP, "r2")); g.set(false, PANEL)
        assertFalse(g.set(true, LAPTOP, "r1")); assertFalse(g.on)
    }

    @Test fun laptopRequestNeedsAnId() {
        val g = MicGate(store)
        assertFalse(g.set(true, LAPTOP, "")); assertFalse(g.set(true, LAPTOP)); assertFalse(g.on)
    }

    @Test fun stateSurvivesANewGate() { MicGate(store).set(true, TILE); assertTrue(MicGate(store).on) }

    @Test fun removedListenerIsNotCalled() {
        val g = MicGate(store)
        val remove = g.addListener { seen += it }
        remove(); g.set(true, PANEL)
        assertTrue(seen.isEmpty())
    }
}
