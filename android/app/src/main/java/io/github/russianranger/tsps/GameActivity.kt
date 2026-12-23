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
import org.json.JSONObject

/**
 * The game: the real web client, served by the world on this device and signed in through its address. Back goes to
 * the launcher and leaves the game as it is; it closes when the world stops.
 */
class GameActivity : Activity() {
    private lateinit var game: WebView
    private lateinit var link: WorldLink
    private val clock = Handler(Looper.getMainLooper())
    private var run = 0L
    private var told = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // Connected as long as the game is open, on screen or not, so that it closes with the world.
        link = WorldLink(this, ::onWorld)
        link.connect()
        game = localWebView()
        game.setBackgroundColor(Color.BLACK)
        game.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                val level = message.messageLevel()
                if (level == ConsoleMessage.MessageLevel.WARNING || level == ConsoleMessage.MessageLevel.ERROR) tell(message.message())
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
                tell("It did not load: ${error.description}")
                clock.postDelayed({ if (!isDestroyed) load() }, 1_500)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                tell(if (detail.didCrash()) "It crashed" else "Android closed it to free memory")
                finish()
                return true
            }
        }
        setContentView(game)
        fillScreen()
        game.requestFocus()
        load()
    }

    private fun load() = game.loadUrl(intent.data.toString())

    private fun onWorld(state: JSONObject) {
        if (state.optString("state") != WorldState.RUNNING) return finish()
        val now = state.optLong("since")
        if (run != 0L && run != now) load() // the world was started again while the game was out of sight
        run = now
    }

    override fun onStart() {
        super.onStart()
        clock.postDelayed(::measure, MEASURE_EVERY_MS)
    }

    override fun onStop() {
        clock.removeCallbacksAndMessages(null)
        super.onStop()
    }

    override fun onDestroy() {
        link.disconnect()
        game.discard()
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

    /** What goes wrong in the client belongs in the world's log, for whoever reads one problem report. */
    private fun tell(line: String) {
        if (told++ < TOLD_AT_MOST) link.log("[client] ${line.take(400)}")
    }

    companion object {
        private const val MEASURE_EVERY_MS = 4_000L
        private const val TOLD_AT_MOST = 150
        private const val STATS = "(() => { const c = window.osrsClient; return c ? { state: c.gameState, fps: Math.round(c.renderer?.stats?.frameTimeFps ?? 0) } : null; })()"
    }
}
