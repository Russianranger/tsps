package io.github.russianranger.tsps

import android.os.SystemClock

/**
 * Keeps the game the app in use on a device with two screens. Android gives that app more of the processor, and takes for it what
 * is on the screen that was touched last or where something came to the front last. On the second screen this is the home screen:
 * the panels in front of it are only a window of the game's. So the game comes to the front again when no finger is there.
 *
 * `hasWindow` says whether the game's window has the focus, `touches` how often a finger has come to the second screen. `look` has
 * the second screen call `takeBack` once no finger is there, if its window has the focus. That alone does not make it the screen in
 * use: there are devices on which each screen has a focus of its own, or the second one has.
 */
class Focus(
    private val hasWindow: () -> Boolean, private val touches: () -> Int, private val look: () -> Unit,
    private val comeToFront: () -> Unit, private val tell: (String) -> Unit, private val clock: () -> Long = SystemClock::uptimeMillis,
) {
    private val front = Span()
    private val use = Span()

    /** How often it came back to the front, how often in a row without having stayed there, and how often it may. */
    private var returns = 0
    private var tries = 0
    private var patience = TRIES

    /** The touches that it has already come back from. */
    private var seen = 0
    private var told = 0

    /** The game has come to the front of its own screen, or has left it. */
    fun inFront(now: Boolean) {
        front.set(now)
        tries = 0
        patience = TRIES
    }

    /** Android takes the game for the app in use, or no longer does. */
    fun inUse(now: Boolean) {
        if (use.on && use.lasts >= STAYS_MS) tries = 0 // what comes now is something else
        use.set(now)
        if (!now && touches() != seen) look() // for that touch, unless the finger is still there
    }

    /** The second screen has the focus, and no finger is there. It has been touched, its window is new, or the controller works it. */
    fun takeBack() {
        if (!front.on || use.on && hasWindow()) return
        val touched = touches() != seen
        seen = touches()
        if (touched) tries = 0
        else if (tries == 0 && told++ < TOLD_AT_MOST) tell("The focus was on the second screen without a touch there")
        if (tries == patience) return giveUp("")
        tries++
        returns++
        runCatching(comeToFront).onFailure { giveUp(": $it") }
    }

    /** Some devices can be told to keep the focus on one screen. The controller works the game from there too (SecondScreen.kt). */
    private fun giveUp(why: String) {
        if (patience == TRIES) tell("The focus stays on the second screen$why")
        patience = 1
        tries = 1
    }

    /** Every few seconds: whether the game has stayed in front since the last time it came there, or has to come again. */
    fun check() {
        if (use.lasts < STAYS_MS) return
        if (use.on) {
            tries = 0
            seen = touches()
        } else if (tries > 0) look()
    }

    override fun toString() = "in use for ${use.ms / 1000} of ${front.ms / 1000} s" +
        if (touches() + returns == 0) "" else "; the second screen was touched ${touches()} times, and the game took the focus back $returns times"

    /** How long something has been so, all in all. */
    private inner class Span {
        var on = false
            private set
        private var changedAt = clock()
        private var before = 0L

        /** How long it has been as it is now. */
        val lasts get() = clock() - changedAt
        val ms get() = before + if (on) lasts else 0L

        fun set(now: Boolean) {
            if (now == on) return
            before = ms
            on = now
            changedAt = clock()
        }
    }

    companion object {
        const val TRIES = 3
        private const val STAYS_MS = 3_000L
        private const val TOLD_AT_MOST = 5
    }
}
