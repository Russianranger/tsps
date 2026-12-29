package io.github.russianranger.tsps

import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import java.lang.reflect.Method

/**
 * A mouse that a controller moves. It works in one view: what is in there gets the events a real mouse would cause, and
 * so hovers, clicks, drags and scrolls. Android draws no pointer for it, so it has one of its own.
 */
class Mouse(private val view: View, private val pointer: View) {
    var x = -1f
        private set
    var y = -1f
        private set

    /** The keys held on the keyboard beside it: a page reads Shift and Ctrl from every move of the mouse. */
    var meta = 0

    /** How often a button has been pressed. */
    var clicks = 0
        private set

    private var buttons = 0
    private var downTime = 0L

    init {
        pointer.visibility = View.GONE
        pointer.pivotX = 0f
        pointer.pivotY = 0f
    }

    fun move(dx: Float, dy: Float) {
        if (!place()) return
        x = (x + dx).coerceIn(0f, view.width - 1f)
        y = (y + dy).coerceIn(0f, view.height - 1f)
        show()
        moved()
    }

    fun center() {
        x = view.width / 2f
        y = view.height / 2f
        show()
        moved()
    }

    fun press(button: Int) {
        if (buttons and button != 0 || !place()) return
        val first = buttons == 0
        clicks++
        buttons = buttons or button
        show()
        if (first) {
            downTime = SystemClock.uptimeMillis()
            send(MotionEvent.ACTION_DOWN)
        }
        send(MotionEvent.ACTION_BUTTON_PRESS, changed = button)
    }

    fun release(button: Int) {
        if (buttons and button == 0) return
        buttons = buttons and button.inv()
        send(MotionEvent.ACTION_BUTTON_RELEASE, changed = button)
        if (buttons == 0) send(MotionEvent.ACTION_UP)
        show()
    }

    fun wheel(notches: Float) {
        if (place()) send(MotionEvent.ACTION_SCROLL, notches = notches)
    }

    /** Something else is in use, a finger or the D-pad: the pointer would only be in the way. */
    fun hide() {
        pointer.visibility = View.GONE
    }

    private fun moved() = send(if (buttons == 0) MotionEvent.ACTION_HOVER_MOVE else MotionEvent.ACTION_MOVE)

    /** The first use finds it in the middle; false while the view has no size yet. */
    private fun place(): Boolean {
        if (view.width == 0) return false
        if (x < 0f) {
            x = view.width / 2f
            y = view.height / 2f
        }
        return true
    }

    private fun show() {
        pointer.visibility = View.VISIBLE
        pointer.translationX = x
        pointer.translationY = y
        val size = if (buttons == 0) 1f else PRESSED_SIZE
        pointer.scaleX = size
        pointer.scaleY = size
    }

    private fun send(action: Int, changed: Int = 0, notches: Float = 0f) {
        val now = SystemClock.uptimeMillis()
        val pointers = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_MOUSE })
        val coords = arrayOf(MotionEvent.PointerCoords().apply {
            x = this@Mouse.x
            y = this@Mouse.y
            pressure = if (buttons == 0) 0f else 1f
            setAxisValue(MotionEvent.AXIS_VSCROLL, notches)
        })
        val event = MotionEvent.obtain(if (buttons == 0 && action != MotionEvent.ACTION_UP) now else downTime, now, action, 1, pointers, coords, meta, buttons, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0)
        if (changed != 0) SET_ACTION_BUTTON?.invoke(event, changed)
        when (action) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> view.dispatchTouchEvent(event)
            else -> view.dispatchGenericMotionEvent(event)
        }
        event.recycle()
    }

    companion object {
        private const val PRESSED_SIZE = 0.86f

        /**
         * Says which button an event is about. Android documents only how to read that, but leaves the method open to
         * apps (@UnsupportedAppUsage in 13 and 15 alike), and the emulator test clicks with it on both.
         */
        private val SET_ACTION_BUTTON: Method? = runCatching {
            MotionEvent::class.java.getMethod("setActionButton", Int::class.javaPrimitiveType)
        }.getOrNull()

        val canClick: Boolean get() = SET_ACTION_BUTTON != null
    }
}
