package io.github.russianranger.tsps

import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.View

/** A key by Android's code and by its place on a keyboard (Linux's number for it, 0 for none): a web page asks for both. */
data class Key(val code: Int, val scan: Int, val withCtrl: Boolean = false)

/** Presses keys in one view as a keyboard would. `onMeta` hears which of Shift and Ctrl are held. */
class Keyboard(private val view: View, private val onMeta: (Int) -> Unit = {}) {
    private var meta = 0

    fun press(key: Key, repeat: Int = 0) {
        if (key.withCtrl && repeat == 0) press(CTRL)
        hold(key, true)
        send(KeyEvent.ACTION_DOWN, key, repeat)
    }

    fun release(key: Key) {
        hold(key, false)
        send(KeyEvent.ACTION_UP, key, 0)
        if (key.withCtrl) release(CTRL)
    }

    private fun hold(key: Key, down: Boolean) {
        val bit = when (key.code) {
            KeyEvent.KEYCODE_SHIFT_LEFT -> KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
            KeyEvent.KEYCODE_CTRL_LEFT -> KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
            else -> return
        }
        meta = if (down) meta or bit else meta and bit.inv()
        onMeta(meta)
    }

    private fun send(action: Int, key: Key, repeat: Int) {
        val now = SystemClock.uptimeMillis()
        view.dispatchKeyEvent(KeyEvent(now, now, action, key.code, repeat, meta, KeyCharacterMap.VIRTUAL_KEYBOARD, key.scan, 0, InputDevice.SOURCE_KEYBOARD))
    }

    companion object {
        private val CTRL = Key(KeyEvent.KEYCODE_CTRL_LEFT, 29)
        val UP = Key(KeyEvent.KEYCODE_DPAD_UP, 103)
        val DOWN = Key(KeyEvent.KEYCODE_DPAD_DOWN, 108)
        val LEFT = Key(KeyEvent.KEYCODE_DPAD_LEFT, 105)
        val RIGHT = Key(KeyEvent.KEYCODE_DPAD_RIGHT, 106)
        val ENTER = Key(KeyEvent.KEYCODE_ENTER, 28)
    }
}
