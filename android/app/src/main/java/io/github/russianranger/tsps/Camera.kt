package io.github.russianranger.tsps

import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Turns the game's camera with a stick. The client turns it with the right stick of a standard gamepad, the faster the
 * further it is pushed, so pad.js shows the page such a gamepad with this stick on it. Without that (an old web view,
 * or a client that no longer does it) the stick presses the arrow keys, which turn at one speed.
 */
class Camera(page: WebView, origin: String, private val keyboard: Keyboard) {
    /** At 1 a full push turns about one and a half times as fast as the arrow keys. */
    var speed = 1f
    var invert = false

    private var gamepad: JavaScriptReplyProxy? = null
    private var sent = AT_REST
    private val arrows = HashSet<Key>()

    init {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addWebMessageListener(page, "tspsPad", setOf(origin)) { _, message, _, isMainFrame, reply ->
                if (isMainFrame) {
                    turnWithKeys(0f, 0f)
                    gamepad = if (message.data == "ready") reply else null
                    sent = AT_REST
                }
            }
            val script = page.context.assets.open("pad.js").bufferedReader().use { it.readText() }
            WebViewCompat.addDocumentStartJavaScript(page, script, setOf(origin))
        }
    }

    /** Once a frame while the stick is pushed, and once more when it is back. */
    fun turn(stick: Push) {
        val pushed = stick.curved(CURVE)
        val y = if (invert) -pushed.y else pushed.y
        val pad = gamepad ?: return turnWithKeys(stick.x, if (invert) -stick.y else stick.y)
        // The arrow keys' directions: right looks right, up rises over the head. The client's own stick goes the other way.
        val state = "${axis(-pushed.x * YAW)} ${axis(-y * PITCH)}"
        if (state == sent) return
        sent = state
        pad.postMessage(state)
    }

    /** The client takes a tenth off as the stick's dead zone, which has been dealt with here. */
    private fun axis(value: Float): Float {
        val scaled = value * speed
        if (abs(scaled) < 0.002f) return 0f
        return ((if (scaled < 0) scaled - 0.1f else scaled + 0.1f) * 1000).roundToInt() / 1000f
    }

    private fun turnWithKeys(x: Float, y: Float) {
        val pushed = hypot(x, y) > 0.3f
        hold(Keyboard.LEFT, pushed && x < -abs(y) * SIDEWAYS)
        hold(Keyboard.RIGHT, pushed && x > abs(y) * SIDEWAYS)
        hold(Keyboard.UP, pushed && y < -abs(x) * SIDEWAYS)
        hold(Keyboard.DOWN, pushed && y > abs(x) * SIDEWAYS)
    }

    private fun hold(key: Key, down: Boolean) {
        if (down == key in arrows) return
        if (down) {
            arrows.add(key)
            keyboard.press(key)
        } else {
            arrows.remove(key)
            keyboard.release(key)
        }
    }

    private companion object {
        const val AT_REST = "0.0 0.0"
        const val CURVE = 1.6f
        const val YAW = 0.6f
        const val PITCH = 0.25f
        const val SIDEWAYS = 0.4f // of the eight directions, the diagonals press two keys
    }
}
