package io.github.russianranger.tsps

import android.os.SystemClock
import android.view.Choreographer
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import java.util.EnumMap

/**
 * Works a screen with a controller. The right stick moves the mouse. The left one turns the camera or, on a screen that
 * has none, does what the D-pad does. Every button does what `bindings` says.
 */
class Controller(
    private val mouse: Mouse,
    private val keyboard: Keyboard,
    private val camera: Camera?,
    private val density: Float,
) : Choreographer.FrameCallback {
    var bindings: Map<PadButton, Action> = emptyMap()

    /** 1 crosses the screen of a handheld in a little under a second at a full push. */
    var cursorSpeed = 1f

    /** Hears about each controller once, at its first touch. */
    var onFirstUse: (PadLayout) -> Unit = {}

    /** A held button keeps doing what it did when it was pressed, whatever the settings say meanwhile. */
    private class Held(val action: Action, val repeat: Repeat?)

    private val pad = PadState(::onButton)
    private val layouts = HashMap<Int, PadLayout>()
    private val held = EnumMap<PadButton, Held>(PadButton::class.java)
    private val glide = Glide()
    private var awake = false

    /** A screen's `dispatchGenericMotionEvent`: true when the event was a controller's. */
    fun onMotion(event: MotionEvent): Boolean {
        if (!event.isFromSource(InputDevice.SOURCE_JOYSTICK)) return false
        if (event.actionMasked == MotionEvent.ACTION_MOVE) {
            for (axes in layoutOf(event.deviceId, event.device).read(event)) {
                glide.hold(pad.right, speed(), axes.time)
                pad.onAxes(if (camera == null) axes.withStickAsHat() else axes)
            }
            wake()
        }
        return true
    }

    /** A screen's `dispatchKeyEvent`: true when the event was a controller's. */
    fun onKey(event: KeyEvent): Boolean {
        val button = PadLayout.buttonOf(event) ?: return false
        layoutOf(event.deviceId, event.device)
        if (event.repeatCount == 0) pad.onKey(button, event.action == KeyEvent.ACTION_DOWN, event.eventTime)
        return true
    }

    /** A controller was unplugged, ran out of battery or changed. Nothing says any more what was held on it. */
    fun forget(id: Int) {
        if (layouts.remove(id) != null) letGo()
    }

    /** A controller that has just gone may still have a last word, but is no longer known. */
    private fun layoutOf(id: Int, device: InputDevice?) = layouts.getOrPut(id) { PadLayout(device).also { if (device != null) onFirstUse(it) } }

    /** The screen is no longer in front: no button, key or stick may stay as it is. */
    fun letGo() {
        pad.letGo()
        camera?.turn(Push.NONE)
    }

    private fun onButton(button: PadButton, down: Boolean) {
        if (down) {
            val action = bindings[button] ?: return
            moveMouse() // a click belongs where the stick has brought the mouse by now
            held[button] = Held(action, repeatOf(action))
            begin(action)
            wake()
        } else {
            held.remove(button)?.let { end(it.action) }
        }
    }

    private fun repeatOf(action: Action): Repeat? {
        val now = SystemClock.uptimeMillis()
        return when {
            action is Action.Wheel -> Repeat(now, pauseMs = 260, everyMs = 70)
            action is Action.Type && action.repeats -> Repeat(now, pauseMs = 400, everyMs = 90)
            else -> null
        }
    }

    private fun begin(action: Action) {
        when (action) {
            is Action.Click -> mouse.press(action.button)
            is Action.Wheel -> mouse.wheel(action.notches)
            is Action.Type -> {
                if (camera == null) mouse.hide() // on such a screen the keys move the focus, which marks the place now
                keyboard.press(action.key)
            }
            is Action.Do -> action.run()
        }
    }

    private fun again(action: Action, count: Int) {
        when (action) {
            is Action.Wheel -> mouse.wheel(action.notches)
            is Action.Type -> keyboard.press(action.key, count)
            else -> Unit
        }
    }

    private fun end(action: Action) {
        when (action) {
            is Action.Click -> mouse.release(action.button)
            is Action.Type -> keyboard.release(action.key)
            else -> Unit
        }
    }

    private fun wake() {
        if (awake) return
        awake = true
        Choreographer.getInstance().postFrameCallback(this)
    }

    /** Runs only while a stick is pushed or a repeating button is held. */
    override fun doFrame(frameTimeNanos: Long) {
        glide.hold(pad.right, speed(), frameTimeNanos / 1_000_000)
        moveMouse()
        camera?.turn(pad.left)
        val now = SystemClock.uptimeMillis()
        for (button in held.values.toList()) {
            val timer = button.repeat ?: continue
            repeat(timer.due(now)) { again(button.action, timer.count) }
        }
        awake = !pad.right.isNone || (camera != null && !pad.left.isNone) || held.values.any { it.repeat != null }
        if (awake) Choreographer.getInstance().postFrameCallback(this)
    }

    private fun moveMouse() {
        val way = glide.take()
        if (!way.isNone) mouse.move(way.x, way.y)
    }

    /** Of the mouse at a full push, in pixels a second. */
    private fun speed() = MOUSE_DP_A_SECOND * density * cursorSpeed

    private companion object {
        const val MOUSE_DP_A_SECOND = 675f
    }
}
