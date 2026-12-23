package io.github.russianranger.tsps

import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent

/** Where a controller has its right stick and triggers among Android's axes, on which makers do not agree. */
class PadLayout(device: InputDevice?) {
    /** For a problem report: what the controller is and has, and what was made of it. */
    val description: String
    private val rightX: Int
    private val rightY: Int
    private val triggersOnZ: Boolean

    init {
        fun has(vararg axes: Int) = axes.all { device?.getMotionRange(it, InputDevice.SOURCE_JOYSTICK) != null }
        val z = has(MotionEvent.AXIS_Z, MotionEvent.AXIS_RZ)
        val r = has(MotionEvent.AXIS_RX, MotionEvent.AXIS_RY)
        // Android's rule is the right stick on Z and RZ. A controller that Android has no layout for may have its
        // triggers there and the stick on RX and RY; it is known by having no other axis, nor buttons, for the triggers.
        val triggerButtons = device?.hasKeys(KeyEvent.KEYCODE_BUTTON_L2, KeyEvent.KEYCODE_BUTTON_R2)?.all { it } == true
        triggersOnZ = z && r && !triggerButtons && !has(MotionEvent.AXIS_LTRIGGER) && !has(MotionEvent.AXIS_BRAKE)
        val stickOnR = triggersOnZ || (r && !z)
        rightX = if (stickOnR) MotionEvent.AXIS_RX else MotionEvent.AXIS_Z
        rightY = if (stickOnR) MotionEvent.AXIS_RY else MotionEvent.AXIS_RZ
        val axes = device?.motionRanges.orEmpty().filter { it.isFromSource(InputDevice.SOURCE_JOYSTICK) }.map { name(it.axis) }.distinct()
        description = "%s (%04x:%04x), axes %s; right stick on %s and %s".format(
            device?.name ?: "unknown", device?.vendorId ?: 0, device?.productId ?: 0, axes.joinToString(" "), name(rightX), name(rightY),
        )
    }

    private fun name(axis: Int) = MotionEvent.axisToString(axis).removePrefix("AXIS_")

    /** Every reading in the event, oldest first: between two frames a trigger can be pulled and let go again. */
    fun read(event: MotionEvent): List<PadAxes> =
        List(event.historySize) { past -> axes(event.getHistoricalEventTime(past)) { event.getHistoricalAxisValue(it, past) } } +
            axes(event.eventTime, event::getAxisValue)

    private fun axes(time: Long, value: (Int) -> Float) = PadAxes(
        leftX = value(MotionEvent.AXIS_X),
        leftY = value(MotionEvent.AXIS_Y),
        rightX = value(rightX),
        rightY = value(rightY),
        leftTrigger = if (triggersOnZ) pulled(value(MotionEvent.AXIS_Z)) else maxOf(value(MotionEvent.AXIS_LTRIGGER), value(MotionEvent.AXIS_BRAKE)),
        rightTrigger = if (triggersOnZ) pulled(value(MotionEvent.AXIS_RZ)) else maxOf(value(MotionEvent.AXIS_RTRIGGER), value(MotionEvent.AXIS_GAS)),
        hatX = value(MotionEvent.AXIS_HAT_X),
        hatY = value(MotionEvent.AXIS_HAT_Y),
        time = time,
    )

    companion object {
        private val BUTTONS = mapOf(
            KeyEvent.KEYCODE_BUTTON_A to PadButton.A, KeyEvent.KEYCODE_BUTTON_B to PadButton.B,
            KeyEvent.KEYCODE_BUTTON_X to PadButton.X, KeyEvent.KEYCODE_BUTTON_Y to PadButton.Y,
            KeyEvent.KEYCODE_BUTTON_L1 to PadButton.L1, KeyEvent.KEYCODE_BUTTON_R1 to PadButton.R1,
            KeyEvent.KEYCODE_BUTTON_L2 to PadButton.L2, KeyEvent.KEYCODE_BUTTON_R2 to PadButton.R2,
            KeyEvent.KEYCODE_BUTTON_THUMBL to PadButton.L3, KeyEvent.KEYCODE_BUTTON_THUMBR to PadButton.R3,
            KeyEvent.KEYCODE_BUTTON_START to PadButton.START, KeyEvent.KEYCODE_BUTTON_SELECT to PadButton.SELECT,
        )
        private val D_PAD = mapOf(
            KeyEvent.KEYCODE_DPAD_UP to PadButton.UP, KeyEvent.KEYCODE_DPAD_DOWN to PadButton.DOWN,
            KeyEvent.KEYCODE_DPAD_LEFT to PadButton.LEFT, KeyEvent.KEYCODE_DPAD_RIGHT to PadButton.RIGHT,
        )

        /** The controller's button behind a key event, or null for a keyboard's key: its arrows look like a D-pad's. */
        fun buttonOf(event: KeyEvent): PadButton? = BUTTONS[event.keyCode]
            ?: D_PAD[event.keyCode]?.takeIf { event.isFromSource(InputDevice.SOURCE_GAMEPAD) || event.isFromSource(InputDevice.SOURCE_JOYSTICK) }
    }
}
