package io.github.russianranger.tsps

import android.app.Activity
import android.app.Presentation
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.hardware.display.DisplayManager
import android.os.Bundle
import android.os.Message
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.Display
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.hypot

/**
 * The second screen of a handheld that has two, such as the AYN Thor. The game shows its side panels there, for the fingers,
 * and keeps the first screen for the world. It opens a window of its own for them (client/game/secondScreen, by way of
 * pad.js), and here that window gets its place. `focusLeft` hears when that window had the focus and has it no more, and
 * `takeFocusBack` when a finger has brought the focus there and is gone.
 */
class SecondScreen(
    private val activity: Activity, private val game: WebView, origin: String,
    private val askForBots: () -> Unit, private val focusLeft: () -> Unit, private val takeFocusBack: () -> Unit, private val tell: (String) -> Unit,
) {
    /** Whether the player wants it, and whether the game is on the first screen. */
    var wanted = false
        set(value) { field = value; update() }
    var inFront = false
        set(value) { field = value; update() }

    /** Whether the player may go to others and have them come, which are commands of the world's owner. */
    var mayTravel = false

    /** Whether the next window that the game's page opens is the one for here. */
    var expected = false
        private set

    /** The game's page, once it has something to show. */
    private var player: JavaScriptReplyProxy? = null
    private var botsAsked = false
    private var refused = false
    private var shown: Panels? = null

    /** Whether the focus is there, and with it all that the controller does. */
    val hasFocus get() = shown?.window?.decorView?.hasWindowFocus() == true

    /** How often the focus has come or gone, how often it has come, and how long it has been there in all. */
    var focusMoves = 0
        private set
    var visits = 0
        private set
    private var stayedMs = 0L
    private var cameAt = 0L
    val focusedMs get() = stayedMs + if (hasFocus) SystemClock.uptimeMillis() - cameAt else 0L

    private val displays = activity.getSystemService(DisplayManager::class.java)
    private val changes = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(id: Int) = update()
        override fun onDisplayRemoved(id: Int) = update()
        override fun onDisplayChanged(id: Int) = update()
    }

    init {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(game, "tspsSecond", setOf(origin)) { _, message, _, isMainFrame, reply ->
                if (isMainFrame) when (message.data) {
                    "ready" -> {
                        close() // that of a page which has gone
                        player = reply
                        expected = false
                        update()
                    }
                    "bots" -> {
                        botsAsked = true
                        askForBots()
                    }
                    "failed" -> {
                        expected = false
                        refused = true
                        tell("The second screen cannot be used: this web view opens no window for it")
                    }
                }
            }
            displays.registerDisplayListener(changes, null)
        }
    }

    /** Puts the panels where they belong by now, or takes them away. */
    fun update() {
        val display = if (wanted && inFront && !refused) find(activity) else null
        if (display != null) game.settings.run { // where there is one screen, links out of the game go the way they always did
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
        }
        if (shown != null && shown?.display?.displayId != display?.displayId) close()
        val page = player
        if (display == null || page == null) {
            if (expected) page?.postMessage("close") // it may still be on its way
            expected = false
        } else if (shown == null && !expected) {
            expected = true
            page.postMessage("open")
        }
    }

    /** Puts the window that was expected on the second screen. False when it cannot be there after all. */
    fun take(result: Message): Boolean {
        expected = false
        val panels = find(activity)?.let(::panelsOn)
        if (panels == null) {
            player?.postMessage("close") // or it would try again
            return false
        }
        shown = panels
        (result.obj as WebView.WebViewTransport).webView = panels.page
        result.sendToTarget()
        val size = size(panels.display)
        tell("[second screen] ${size.widthPixels}x${size.heightPixels}, density ${size.density}")
        return true
    }

    private fun panelsOn(display: Display): Panels? {
        val panels = Panels(display)
        return try {
            panels.apply { show() }
        } catch (error: RuntimeException) { // makers have their own ideas about these screens, and the game goes on without
            refused = true
            tell("The second screen cannot be used: $error")
            panels.page.discard()
            null
        }
    }

    fun showBots(bots: JSONArray) {
        if (shown == null || !botsAsked) return
        botsAsked = false
        player?.postMessage(JSONObject().put("all", bots).put("mayTravel", mayTravel).toString())
    }

    fun close() {
        val panels = shown ?: return
        shown = null
        player?.postMessage("close")
        panels.dismiss()
        panels.page.discard()
    }

    fun destroy() {
        displays.unregisterDisplayListener(changes)
        close()
    }

    private inner class Panels(display: Display) : Presentation(activity, display) {
        val page: WebView = context.localWebView()

        /** When the last finger went. 0 while one is there, and once the focus has gone back for it. */
        private var leftAt = 0L
        private val giveBack = Runnable {
            if (hasFocus && leftAt != 0L) {
                leftAt = 0L
                takeFocusBack()
            }
        }

        override fun onCreate(savedInstanceState: Bundle?) {
            super.onCreate(savedInstanceState)
            setCancelable(false) // the way back is the game's
            page.setBackgroundColor(Color.BLACK)
            page.webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    if (message.messageLevel() >= ConsoleMessage.MessageLevel.WARNING) tell("[second screen] ${message.message().take(300)}")
                    return true
                }
            }
            page.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

                /** It has gone with the game's page, which comes back by itself (GameActivity). */
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    player = null
                    close()
                    return true
                }
            }
            window?.run {
                setBackgroundDrawable(ColorDrawable(Color.BLACK))
                // The keyboard on the screen stays with the first one, where all typing is done.
                addFlags(WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                fillScreen()
            }
            val frame = FrameLayout(context).apply { addView(page) }
            // Bars that a device leaves there all the same take their room from the page instead of covering it.
            ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsetsCompat.CONSUMED
            }
            setContentView(frame)
            page.requestFocus() // or Android would spend the first press of a D-pad on finding something to give it to
        }

        /**
         * The focus goes to the screen that was touched last, or stays on the one that the AYN Thor's own settings say, and the
         * controller goes with it. A window that refused it here would leave it to the home screen behind. So this one takes it,
         * and hands all that the controller does to the game.
         */
        override fun dispatchKeyEvent(event: KeyEvent) = activity.dispatchKeyEvent(event)

        override fun dispatchGenericMotionEvent(event: MotionEvent) =
            if (event.isFromSource(InputDevice.SOURCE_JOYSTICK)) activity.dispatchGenericMotionEvent(event) else super.dispatchGenericMotionEvent(event)

        override fun dispatchTouchEvent(event: MotionEvent): Boolean {
            val gone = event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL
            leftAt = if (gone) SystemClock.uptimeMillis() else 0L
            page.removeCallbacks(giveBack)
            if (gone) page.postDelayed(giveBack, NEXT_TOUCH_MS)
            return super.dispatchTouchEvent(event)
        }

        override fun onWindowFocusChanged(hasFocus: Boolean) {
            super.onWindowFocusChanged(hasFocus)
            focusMoves++
            val now = SystemClock.uptimeMillis()
            if (hasFocus) {
                visits++
                cameAt = now
                if (now - leftAt < LATE_MS) page.postDelayed(giveBack, NEXT_TOUCH_MS) // the finger was faster
            } else {
                stayedMs += now - cameAt
                focusLeft()
            }
        }
    }

    companion object {
        // What Android calls the kinds of displays (Display.TYPE_INTERNAL and so on, which it does not document for apps).
        private const val BUILT_IN = 1
        private const val PLUGGED_IN = 2
        private const val WIRELESS = 3
        private const val VIRTUAL = 5
        private val TYPE = runCatching { Display::class.java.getMethod("getType") }.getOrNull()
        private fun type(display: Display) = runCatching { TYPE?.invoke(display) }.getOrNull()

        /** So soon after one touch there may be another, and the focus stays for it. */
        private const val NEXT_TOUCH_MS = 250L
        private const val LATE_MS = 3_000L

        private const val SMALL_INCHES = 9f
        private const val WIDE = 1.5f

        private fun all(context: Context) = context.getSystemService(DisplayManager::class.java).run {
            (getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION) + displays).distinctBy { it.displayId }
        }

        private fun others(context: Context) = all(context).filter { it.displayId != Display.DEFAULT_DISPLAY && isForFingers(it) }

        /** The device's screens in words, for a problem report. */
        fun list(context: Context) = JSONArray(all(context).sortedBy { it.displayId }.map {
            val size = size(it)
            "${it.displayId} ${it.name} ${size.widthPixels}x${size.heightPixels} at ${size.densityDpi} dpi, type ${type(it)}, flags ${it.flags}, state ${it.state}"
        })

        /**
         * Not a television or a monitor, which nobody works by touch, nor the picture of the first screen that a recording or a
         * stream takes. Those go on showing what the first screen does.
         */
        private fun isForFingers(display: Display): Boolean {
            val size = size(display)
            return when (type(display)) {
                BUILT_IN -> true
                PLUGGED_IN, WIRELESS -> maxOf(size.widthPixels, size.heightPixels) < WIDE * minOf(size.widthPixels, size.heightPixels)
                VIRTUAL -> false
                else -> hypot(size.widthPixels / size.xdpi, size.heightPixels / size.ydpi) < SMALL_INCHES
            }
        }

        /** One that is on, and not the one to which the player may have moved the game itself. */
        private fun find(activity: Activity): Display? {
            @Suppress("DEPRECATION") // what replaced it needs Android 11
            val own = activity.windowManager.defaultDisplay.displayId
            return others(activity).firstOrNull { it.state != Display.STATE_OFF && it.displayId != own }
        }

        /** Whether the device has one, on or off. */
        fun exists(context: Context) = others(context).isNotEmpty()

        @Suppress("DEPRECATION") // what replaced it wants a window on that display
        private fun size(display: Display) = DisplayMetrics().also(display::getRealMetrics)
    }
}
