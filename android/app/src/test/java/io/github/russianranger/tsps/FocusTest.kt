package io.github.russianranger.tsps

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FocusTest {
    /**
     * Android with two screens, as far as the game notices it. Either there is one focus for both, or `each` has its own. The game
     * comes to the front for `stays` milliseconds, 0 on a device that does not let it.
     */
    private class Device(private val each: Boolean, private val stays: Long = Long.MAX_VALUE) {
        var now = 1_000L
        var onSecond = false
        var hasWindow = true
        var fronts = 0
        val said = ArrayList<String>()
        private var touches = 0
        private var finger = false
        private var lookAt = Long.MAX_VALUE
        private var backAt = Long.MAX_VALUE
        val focus = Focus({ hasWindow && (each || !onSecond) }, { touches }, ::look, ::comeToFront, said::add, { now })

        init {
            focus.inFront(true)
            focus.inUse(true)
        }

        private fun look() { lookAt = now + 250 }

        private fun comeToFront() {
            fronts++
            if (stays == 0L) return
            onSecond = false
            focus.inUse(true)
            if (stays != Long.MAX_VALUE) backAt = now + stays
        }

        /** What is on the second screen becomes the app in use. The panels' window notices it only where that brings it the focus. */
        fun toSecond() {
            if (onSecond) return
            onSecond = true
            focus.inUse(false)
            if (!each) look()
        }

        fun pass(ms: Long) = repeat((ms / 50).toInt()) {
            now += 50
            if (now >= backAt) {
                backAt = Long.MAX_VALUE
                toSecond()
            }
            if (now >= lookAt) {
                lookAt = Long.MAX_VALUE
                if (!finger && (each || onSecond)) focus.takeBack()
            }
            if (now % 4_000 == 0L) focus.check()
        }

        fun touch(ms: Long) {
            finger = true
            touches++
            toSecond()
            pass(ms)
            finger = false
            look()
        }
    }

    private fun onBoth(test: (Device) -> Unit) = listOf(false, true).forEach { test(Device(it)) }

    @Test fun `the game is in use again as soon as the finger is gone`() = onBoth { device ->
        device.touch(5_000)
        assertEquals(0, device.fronts)
        device.pass(300)
        assertFalse(device.onSecond)
        repeat(20) {
            device.touch(100)
            device.pass(500)
        }
        device.pass(60_000)
        assertEquals(21, device.fronts)
        assertEquals(emptyList<String>(), device.said)
        assertEquals("in use for 65 of 77 s; the second screen was touched 21 times, and the game took the focus back 21 times", device.focus.toString())
    }

    @Test fun `it does not wait for a touch to come back`() = onBoth { device ->
        device.pass(20_000)
        device.toSecond()
        device.pass(9_000)
        assertFalse(device.onSecond)
        device.pass(60_000)
        assertEquals(1, device.fronts)
        assertEquals(listOf("The focus was on the second screen without a touch there"), device.said)
    }

    /** One does not let it, the other brings the second screen back after a second. */
    @Test fun `it leaves a device alone that insists`() = listOf(Device(false, 0), Device(true, 0), Device(false, 1_000)).forEach { device ->
        device.toSecond()
        device.pass(60_000)
        assertTrue(device.onSecond)
        assertEquals(Focus.TRIES, device.fronts)
        assertEquals("The focus stays on the second screen", device.said.last())
        device.touch(100)
        device.pass(60_000)
        assertEquals("a touch is worth one more try", Focus.TRIES + 1, device.fronts)
        assertEquals(2, device.said.size)
        device.focus.inFront(false)
        device.focus.inFront(true)
        device.touch(100)
        device.pass(60_000)
        assertEquals("and so is a new start", Focus.TRIES * 2 + 1, device.fronts)
    }

    @Test fun `another window on its own screen is none of its business`() = onBoth { device ->
        device.touch(100)
        device.pass(5_000)
        device.hasWindow = false
        device.focus.inUse(false)
        device.pass(60_000)
        assertEquals(1, device.fronts)
    }

    @Test fun `nothing happens once the game is no longer in front`() = onBoth { device ->
        device.touch(100)
        device.focus.inFront(false)
        device.pass(60_000)
        assertEquals(0, device.fronts)
    }
}
