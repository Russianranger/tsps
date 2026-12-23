package io.github.russianranger.tsps

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * The game: the real web client, served by the world on this device and signed in through its address. Back goes to
 * the launcher and leaves the game as it is; it closes when the world stops.
 */
class GameActivity : Activity() {
    private lateinit var game: WebView
    private lateinit var link: WorldLink
    private val clock = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = this
        synchronized(lines) { lines.clear() }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        link = WorldLink(this, { state -> if (state.optString("state") != WorldState.RUNNING) finish() })
        game = localWebView()
        game.setBackgroundColor(Color.BLACK)
        game.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (message.messageLevel() != ConsoleMessage.MessageLevel.DEBUG) remember("${message.messageLevel()}: ${message.message().take(400)}")
                return true
            }
        }
        game.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == "127.0.0.1") return false
                openOutside(request.url)
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                remember("The client did not load: ${error.description}")
                clock.postDelayed({ if (!isDestroyed) game.loadUrl(intent.data.toString()) }, 1_500)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                remember(if (detail.didCrash()) "The client crashed" else "Android closed the client to free memory")
                finish()
                return true
            }
        }
        setContentView(game)
        fillScreen()
        game.requestFocus()
        game.loadUrl(intent.data.toString())
    }

    override fun onStart() {
        super.onStart()
        link.connect()
        clock.postDelayed(::measure, MEASURE_EVERY_MS)
    }

    override fun onStop() {
        clock.removeCallbacksAndMessages(null)
        link.disconnect()
        super.onStop()
    }

    override fun onDestroy() {
        if (current === this) current = null
        game.destroy()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) fillScreen()
    }

    @Deprecated("Android 13's replacement needs targetSdk 34 behaviour this app does not use")
    override fun onBackPressed() {
        startActivity(Intent(this, LauncherActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
    }

    /** The client's own frame rate, for the launcher and the bot trial. */
    private fun measure() {
        game.evaluateJavascript(STATS) { stats ->
            if (stats != null && stats != "null") link.reportGame(stats)
        }
        clock.postDelayed(::measure, MEASURE_EVERY_MS)
    }

    companion object {
        private const val MEASURE_EVERY_MS = 4_000L
        private const val STATS = "(() => { const c = window.osrsClient; return c ? { state: c.gameState, fps: Math.round(c.renderer?.stats?.frameTimeFps ?? 0) } : null; })()"
        private var current: GameActivity? = null

        /** What the client wrote to its console, for a problem report. */
        val lines = ArrayList<String>()

        val isOpen: Boolean get() = current != null

        fun close() {
            current?.finish()
            current = null
        }

        private fun remember(line: String) = synchronized(lines) {
            lines.add(line)
            if (lines.size > 300) lines.removeAt(0)
        }
    }
}
