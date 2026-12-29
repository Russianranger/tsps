package io.github.russianranger.tsps

import android.app.Activity
import android.graphics.BitmapFactory
import android.graphics.drawable.BitmapDrawable
import android.hardware.input.InputManager
import android.os.Bundle
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import kotlin.math.roundToInt

/** A screen of the app: one web view over the whole display, which can be worked by touch and with a controller. */
abstract class PageActivity : Activity() {
    protected lateinit var frame: FrameLayout
        private set
    protected lateinit var page: WebView
        private set
    protected lateinit var mouse: Mouse
        private set
    protected lateinit var keyboard: Keyboard
        private set
    protected lateinit var controller: Controller
        private set

    private val devices = object : InputManager.InputDeviceListener {
        override fun onInputDeviceAdded(id: Int) = Unit
        override fun onInputDeviceChanged(id: Int) = controller.forget(id)
        override fun onInputDeviceRemoved(id: Int) = controller.forget(id)
    }

    /** The camera of the screen's page, if it has one. */
    protected open fun camera(): Camera? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        page = localWebView()
        val pointer = pointerView()
        frame = FrameLayout(this).apply {
            addView(page)
            addView(pointer)
        }
        setContentView(frame)
        mouse = Mouse(page, pointer)
        keyboard = Keyboard(page) { mouse.meta = it }
        controller = Controller(mouse, keyboard, camera(), resources.displayMetrics.density)
        getSystemService(InputManager::class.java).registerInputDeviceListener(devices, null)
        window.fillScreen()
        page.requestFocus()
    }

    /** The mouse pointer, a small pixel drawing (art/pointer.txt) shown in whole pixels of the screen. */
    private fun pointerView(): ImageView {
        val picture = BitmapFactory.decodeResource(resources, R.drawable.pointer, BitmapFactory.Options().apply { inScaled = false })
        val pixel = (POINTER_PIXEL_DP * resources.displayMetrics.density).roundToInt().coerceAtLeast(1)
        return ImageView(this).apply {
            setImageDrawable(BitmapDrawable(resources, picture).apply { isFilterBitmap = false })
            scaleType = ImageView.ScaleType.FIT_XY
            layoutParams = FrameLayout.LayoutParams(picture.width * pixel, picture.height * pixel)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean = controller.onKey(event) || super.dispatchKeyEvent(event)

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        if (event.isFromSource(InputDevice.SOURCE_MOUSE)) mouse.hide() // a real one, with Android's own pointer
        return controller.onMotion(event) || super.dispatchGenericMotionEvent(event)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) mouse.hide()
        return super.dispatchTouchEvent(event)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) window.fillScreen()
        focusMoved()
    }

    /** Whether what the controller does comes to this screen. */
    protected open fun hasController() = hasWindowFocus()

    /** The focus has come to one of its windows, or left it: perhaps for another of them, where it takes a moment to arrive. */
    protected fun focusMoved() {
        page.removeCallbacks(settled)
        page.postDelayed(settled, FOCUS_MOVES_MS)
    }

    private val settled = Runnable { focusSettled() }

    /** The focus has been where it is for a while now. */
    protected open fun focusSettled() {
        if (!hasController()) controller.letGo()
    }

    override fun onPause() {
        controller.letGo()
        super.onPause()
    }

    override fun onDestroy() {
        getSystemService(InputManager::class.java).unregisterInputDeviceListener(devices)
        page.discard()
        super.onDestroy()
    }

    private companion object {
        const val POINTER_PIXEL_DP = 1.2f

        /** How long the focus may be on its way from one window to another. A screen that is left lets go at once (onPause). */
        const val FOCUS_MOVES_MS = 1_000L
    }
}
