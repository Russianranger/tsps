package io.github.russianranger.tsps

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot

class PadTest {
    private val told = ArrayList<String>()
    private val pad = PadState { button, down -> told.add("${if (down) "+" else "-"}$button") }
    private fun heard() = told.toList().also { told.clear() }

    @Test fun `a trigger presses once, and does not chatter while it rests half way`() {
        for (value in listOf(0.1f, 0.35f, 0.45f, 0.38f, 0.3f, 0.41f, 1f)) pad.onAxes(PadAxes(rightTrigger = value))
        assertEquals(listOf("+R2"), heard())
        for (value in listOf(0.3f, 0.2f, 0.3f, 0f)) pad.onAxes(PadAxes(rightTrigger = value))
        assertEquals(listOf("-R2"), heard())
    }

    @Test fun `a trigger measured like a stick rests at one end`() {
        for (value in listOf(0f, -1f, -0.98f)) pad.onAxes(PadAxes(leftTrigger = pulled(value)))
        assertEquals("not half way before it first moves", emptyList<String>(), heard())
        pad.onAxes(PadAxes(leftTrigger = pulled(1f)))
        assertEquals(listOf("+L2"), heard())
    }

    @Test fun `a trigger that reports both ways is one button`() {
        pad.onAxes(PadAxes(leftTrigger = 0.9f, time = 1000))
        pad.onKey(PadButton.L2, true, 1000)
        pad.onAxes(PadAxes(leftTrigger = 0f, time = 1100))
        assertEquals(listOf("+L2"), heard())
        assertTrue(pad.isHeld(PadButton.L2))
        pad.onKey(PadButton.L2, false, 1105)
        assertEquals(listOf("-L2"), heard())
    }

    @Test fun `it is one pull too when a busy screen hears of the axis only after the button`() {
        pad.onKey(PadButton.R2, true, 1000)
        pad.onKey(PadButton.R2, false, 1150)
        assertEquals(listOf("+R2", "-R2"), heard())
        for ((value, time) in listOf(0.6f to 1000L, 1f to 1080L, 0.5f to 1155L, 0.3f to 1160L, 0.1f to 1170L)) pad.onAxes(PadAxes(rightTrigger = value, time = time))
        assertEquals(emptyList<String>(), heard())
        pad.onAxes(PadAxes(rightTrigger = 0.9f, time = 1300))
        assertEquals("the next one counts", listOf("+R2"), heard())
        pad.onAxes(PadAxes(rightTrigger = 0f, time = 1400))
        pad.onAxes(PadAxes(rightTrigger = 0.9f, time = 1500))
        assertEquals("and so does one that comes as an axis only", listOf("-R2", "+R2"), heard())
    }

    @Test fun `a hat is a D-pad`() {
        pad.onAxes(PadAxes(hatX = -1f))
        pad.onAxes(PadAxes(hatX = 1f, hatY = 1f))
        assertEquals(listOf("+LEFT", "-LEFT", "+RIGHT", "+DOWN"), heard())
    }

    @Test fun `letting go releases everything that was held`() {
        pad.onAxes(PadAxes(leftX = 1f, rightTrigger = 1f))
        pad.onKey(PadButton.X, true, 1000)
        heard()
        pad.letGo()
        assertEquals(setOf("-R2", "-X"), heard().toSet())
        assertTrue(pad.left.isNone)
        pad.letGo()
        assertEquals(emptyList<String>(), heard())
    }

    @Test fun `a stick starts at nothing, ends at full, and is round`() {
        assertTrue(Push.of(0.1f, -0.08f).isNone)
        val barely = Push.of(0.16f, 0f)
        assertTrue("it starts from nothing, not with a jump", barely.x in 0.0001f..0.05f)
        assertEquals(1f, Push.of(0.99f, 0f).x, 0.001f)
        val corner = Push.of(1f, 1f)
        assertEquals("a diagonal is no faster", 1f, hypot(corner.x, corner.y), 0.001f)
        assertTrue("up is negative, as Android has it", Push.of(0f, -1f).y < 0)
    }

    @Test fun `small pushes are for aiming`() {
        val half = Push(0.3f, -0.4f)
        val curved = half.curved(2f)
        assertEquals(0.25f, hypot(curved.x, curved.y), 0.001f)
        assertEquals("the direction stays", half.x / half.y, curved.x / curved.y, 0.001f)
        assertEquals(1f, Push(1f, 0f).curved(2f).x, 0.001f)
        assertEquals(Push.NONE, Push.NONE.curved(2f))
    }

    @Test fun `the mouse goes as far as the stick was pushed, however seldom anyone looks`() {
        val right = Push(1f, 0f)
        val often = Glide()
        often.hold(Push.NONE, 900f, 1000)
        for (time in 1010L..1100L step 10) often.hold(right, 900f, time)
        assertEquals(90f, often.take().x, 0.01f)
        assertEquals("what was taken is gone", Push.NONE, often.take())
        val once = Glide()
        once.hold(Push.NONE, 900f, 1000) // rest until here
        once.hold(right, 900f, 1100) // pushed until here, and back
        once.hold(Push.NONE, 900f, 1300)
        assertEquals(90f, once.take().x, 0.01f)
        once.hold(right, 900f, 1250)
        assertEquals("time does not run backwards", Push.NONE, once.take())
        once.hold(right, 900f, 9000)
        assertEquals("a screen that froze does not throw it to the far side", 450f, once.take().x, 0.01f)
        once.hold(Push(0f, -0.5f), 900f, 9100)
        assertEquals("half a push is for aiming", -22.5f, once.take().y, 0.01f)
    }

    @Test fun `in menus the stick is a D-pad that goes one way at a time`() {
        assertEquals(0.9f, PadAxes(leftX = 0.4f, leftY = 0.9f).withStickAsHat().hatY)
        assertEquals(0f, PadAxes(leftX = 0.4f, leftY = 0.9f).withStickAsHat().hatX)
        assertEquals("the D-pad itself goes first", 1f, PadAxes(leftY = 0.9f, hatX = 1f).withStickAsHat().hatX)
    }

    @Test fun `a held button repeats after a pause, and does not catch up on a long wait`() {
        val repeat = Repeat(now = 1000, pauseMs = 300, everyMs = 100)
        assertEquals(0, repeat.due(1299))
        assertEquals(1, repeat.due(1300))
        assertEquals(0, repeat.due(1350))
        assertEquals(1, repeat.due(1400))
        assertEquals(3, repeat.due(9000))
        assertEquals(0, repeat.due(9001))
        assertEquals(5, repeat.count)
    }
}
