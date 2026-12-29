package io.github.russianranger.tsps

import java.util.EnumMap
import java.util.EnumSet
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.pow

/** The buttons of a controller, by the names the settings use (in lower case). */
enum class PadButton { R2, L2, R1, L1, A, B, X, Y, UP, RIGHT, DOWN, LEFT, R3, L3, START, SELECT }

/** One reading of a controller's axes, at `time` ms: sticks from -1 to 1, right and down positive, triggers from 0 to 1. */
data class PadAxes(
    val leftX: Float = 0f, val leftY: Float = 0f, val rightX: Float = 0f, val rightY: Float = 0f,
    val leftTrigger: Float = 0f, val rightTrigger: Float = 0f, val hatX: Float = 0f, val hatY: Float = 0f, val time: Long = 0L,
) {
    /** For menus: the left stick does what the D-pad does, in the one direction it leans most. */
    fun withStickAsHat(): PadAxes = when {
        hatX != 0f || hatY != 0f -> this
        abs(leftX) >= abs(leftY) -> copy(hatX = leftX)
        else -> copy(hatY = leftY)
    }
}

/**
 * How far a trigger is pulled when it is measured as a stick is, from -1 at rest to 1. Before its first move Android
 * says 0, which such a trigger never is again.
 */
fun pulled(value: Float): Float = if (value == 0f) 0f else (value + 1f) / 2f

/** A direction with a length; as what a stick does, how far it is pushed past its dead zone, from 0 to 1. */
data class Push(val x: Float, val y: Float) {
    val isNone: Boolean get() = x == 0f && y == 0f

    /** The same direction, with a gentler start: small pushes for aiming, a full one for speed. */
    fun curved(exponent: Float): Push {
        val length = hypot(x, y)
        if (length == 0f) return this
        val scale = length.pow(exponent) / length
        return Push(x * scale, y * scale)
    }

    companion object {
        val NONE = Push(0f, 0f)
        private const val DEAD_ZONE = 0.14f
        private const val FULL_AT = 0.97f // few sticks reach 1 in every direction

        /** Round, so that a diagonal is no faster than a straight push, and starting from 0 at the dead zone's edge. */
        fun of(x: Float, y: Float): Push {
            val length = hypot(x, y)
            if (length <= DEAD_ZONE) return NONE
            val scale = ((length - DEAD_ZONE) / (FULL_AT - DEAD_ZONE)).coerceAtMost(1f) / length
            return Push(x * scale, y * scale)
        }
    }
}

/**
 * What a controller is doing, from what it reports. Makers differ: a trigger comes as an axis, as a button or as both,
 * a D-pad as buttons or as a hat. So a button is held while anything says it is, and changes are told once.
 */
class PadState(private val onButton: (PadButton, Boolean) -> Unit) {
    var left = Push.NONE
        private set
    var right = Push.NONE
        private set
    private val byKey = EnumSet.noneOf(PadButton::class.java)
    private val byAxis = EnumSet.noneOf(PadButton::class.java)

    /** When each button was let go as a key, in ms, and those that are still pulled as an axis but have been told as a key. */
    private val letGoAt = EnumMap<PadButton, Long>(PadButton::class.java)
    private val told = EnumSet.noneOf(PadButton::class.java)

    fun isHeld(button: PadButton): Boolean = button in byKey || button in byAxis

    fun onAxes(axes: PadAxes) {
        left = Push.of(axes.leftX, axes.leftY)
        right = Push.of(axes.rightX, axes.rightY)
        onAxis(PadButton.L2, axes.leftTrigger, axes.time)
        onAxis(PadButton.R2, axes.rightTrigger, axes.time)
        onAxis(PadButton.LEFT, -axes.hatX, axes.time)
        onAxis(PadButton.RIGHT, axes.hatX, axes.time)
        onAxis(PadButton.UP, -axes.hatY, axes.time)
        onAxis(PadButton.DOWN, axes.hatY, axes.time)
    }

    fun onKey(button: PadButton, down: Boolean, time: Long) {
        if (!down) letGoAt[button] = time
        change(byKey, button, down)
    }

    /** The controller is gone, or someone else is listening to it: nothing may stay held. */
    fun letGo() {
        left = Push.NONE
        right = Push.NONE
        told.clear()
        for (button in PadButton.entries) {
            change(byKey, button, false)
            change(byAxis, button, false)
        }
    }

    /**
     * Pressed at one point and released at a lower one, or a trigger resting in between would chatter. A busy screen hears of the
     * axes late, perhaps when the same pull has already come and gone as a key. That does not make it a second one.
     */
    private fun onAxis(button: PadButton, value: Float, time: Long) {
        val pulled = value > if (button in byAxis || button in told) RELEASE_AT else PRESS_AT
        if (!pulled) told.remove(button)
        else if (button !in byAxis && time <= (letGoAt[button] ?: -1L)) told.add(button)
        change(byAxis, button, pulled && button !in told)
    }

    private fun change(source: EnumSet<PadButton>, button: PadButton, down: Boolean) {
        val before = isHeld(button)
        if (down) source.add(button) else source.remove(button)
        if (isHeld(button) != before) onButton(button, down)
    }

    companion object {
        const val PRESS_AT = 0.4f
        const val RELEASE_AT = 0.25f
    }
}

/**
 * How far a stick has moved something: by how long each push lasted, not by how often anyone looked. Between two pictures
 * on a busy screen a stick can be pushed and be back again.
 */
class Glide {
    private var x = 0f
    private var y = 0f
    private var at = 0L

    /** Until `time` (in ms) the stick was at `push`, which moves `speed` a second when it is a full one. */
    fun hold(push: Push, speed: Float, time: Long) {
        if (time <= at) return
        // Longer than this is a screen that froze, not a push: that must not throw it across the screen.
        val seconds = minOf(time - at, LONGEST_MS) / 1000f
        at = time
        val curved = push.curved(CURVE)
        x += curved.x * speed * seconds
        y += curved.y * speed * seconds
    }

    /** What has come together since the last time it was taken. */
    fun take(): Push = Push(x, y).also {
        x = 0f
        y = 0f
    }

    private companion object {
        const val CURVE = 2f
        const val LONGEST_MS = 500L
    }
}

/** When a held button acts again: as a held key does, after a pause and then steadily. */
class Repeat(now: Long, pauseMs: Long, private val everyMs: Long) {
    private var next = now + pauseMs
    var count = 0
        private set

    /** How often it is due by `time`; a screen that stood still for a while does not make up for all of it. */
    fun due(time: Long): Int {
        if (time < next) return 0
        val times = minOf(1 + (time - next) / everyMs, MOST_AT_ONCE)
        next += times * everyMs
        if (next <= time) next = time + everyMs
        count += times.toInt()
        return times.toInt()
    }

    private companion object {
        const val MOST_AT_ONCE = 3L
    }
}
