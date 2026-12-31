package io.github.russianranger.tsps

import android.app.ActivityManager
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.view.KeyEvent
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

/**
 * The game: the real web client, served by the world on this device and signed in through its address. Back goes to
 * the launcher and leaves the game as it is; it closes when the world stops, and opens again by itself after a crash.
 */
class GameActivity : PageActivity() {
    private lateinit var link: WorldLink
    private val clock = Handler(Looper.getMainLooper())
    private var run = 0L
    private var told = 0
    private var summary = ""
    private var losses = 0
    private var shown = false
    private var resumed = false
    private var gone = false
    private var openedAt = 0L
    private var lastSeen = "nothing"
    private lateinit var gameCamera: Camera
    private lateinit var second: SecondScreen
    private lateinit var focus: Focus
    private val controllers = LinkedHashSet<String>()

    /** The frame rates seen, by what Android let the game have of the processor meanwhile. */
    private val frameRates = LinkedHashMap<String, ArrayList<Int>>()

    /** Buttons that Android has let go of, and how often the focus had moved by then. */
    private val cancelled = ArrayList<Pair<KeyEvent, Int>>()

    override fun camera() = Camera(page, ORIGIN, keyboard).also { gameCamera = it }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        second = SecondScreen(this, page, ORIGIN, { link.command(JSONObject().put("cmd", "bots")) }, ::focusMoved, { if (!isInMultiWindowMode) focus.takeBack() }, ::tell)
        focus = Focus(::hasWindowFocus, second::touches, second::look, ::comeToFront, ::tell)
        useControls(intent)
        controller.onFirstUse = {
            controllers.add(it.description)
            tell("Controller: ${it.description}")
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // Connected as long as the game is open, on screen or not, so that it closes with the world.
        link = WorldLink(this, ::onWorld)
        link.connect()
        page.setBackgroundColor(Color.BLACK)
        page.webChromeClient = object : WebChromeClient() {
            /** Any other window than that of the second screen is a link out of the game. Where to shows only as it loads. */
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, result: Message): Boolean {
                if (second.expected) return second.take(result)
                val passing = WebView(this@GameActivity)
                passing.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        openOutside(request.url)
                        view.post(view::destroy)
                        return true
                    }
                }
                passing.webChromeClient = object : WebChromeClient() {
                    override fun onCloseWindow(window: WebView) { window.post(window::destroy) }
                }
                (result.obj as WebView.WebViewTransport).webView = passing
                result.sendToTarget()
                return true
            }

            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                val level = message.messageLevel()
                val said = message.message()
                // The client says once which way it draws. Which one it is explains most of what looks wrong.
                if (level == ConsoleMessage.MessageLevel.WARNING || level == ConsoleMessage.MessageLevel.ERROR || said.startsWith("[renderer]")) tell(said)
                return true
            }
        }
        page.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == "127.0.0.1") return false
                openOutside(request.url)
                return true
            }

            /** Android would make something of keys the page leaves alone, Back out of Esc for one. */
            override fun onUnhandledKeyEvent(view: WebView, event: KeyEvent) = Unit

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                tell("It did not load: ${error.description}")
                clock.postDelayed({ if (!isDestroyed) load() }, 1_500)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (!gone) {
                    gone = true
                    val after = (SystemClock.elapsedRealtime() - openedAt) / 1000
                    tell("${if (detail.didCrash()) "It crashed" else "Android closed it to free memory"} after $after s; last seen: $lastSeen")
                    comeBack()
                }
                return true
            }
        }
        useSecondScreen()
        load()
    }

    override fun hasController() = super.hasController() || second.hasFocus

    override fun onTopResumedActivityChanged(isTopResumedActivity: Boolean) {
        super.onTopResumedActivityChanged(isTopResumedActivity)
        focus.inUse(isTopResumedActivity)
    }

    private fun comeToFront() = getSystemService(ActivityManager::class.java).appTasks.first { it.taskInfo.taskId == taskId }.moveToFront()

    /**
     * When the focus goes from one of the game's two windows to the other, by a touch there, Android says of every button
     * that it was let go. It was not: Shift stays held for what is touched. So this waits until the focus has settled.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (!event.isCanceled || PadLayout.buttonOf(event) == null) return super.dispatchKeyEvent(event)
        cancelled.add(event to second.focusMoves)
        focusMoved()
        return true
    }

    override fun focusSettled() {
        super.focusSettled()
        if (resumed && !hasController() && losses++ < LOSSES_TOLD) tell("The game is in front, but something else has the controller")
        for ((event, moves) in cancelled) if (moves == second.focusMoves) super.dispatchKeyEvent(event) // nothing but the button has moved
        cancelled.clear()
    }

    private fun useSecondScreen() {
        second.wanted = intent.getBooleanExtra(SECOND_SCREEN, true)
    }

    private fun load() {
        openedAt = SystemClock.elapsedRealtime()
        page.loadUrl(intent.data.toString())
    }

    /**
     * Opens the game again after its page has gone, and signs in as before: the world has gone on. Not out of sight,
     * where it would only take back what Android has just freed, and not over and over.
     */
    private fun comeBack() {
        clock.removeCallbacksAndMessages(null)
        val now = SystemClock.elapsedRealtime()
        val again = wentAt != 0L && now - wentAt < TOO_SOON_MS
        wentAt = now
        if (!shown || again) {
            if (again) Toast.makeText(this, "The game keeps stopping. Please share the log from the launcher.", Toast.LENGTH_LONG).show()
            return finish()
        }
        Toast.makeText(this, "The game stopped. Opening it again\u2026", Toast.LENGTH_LONG).show()
        recreate()
    }

    /** The game was open already and comes back, perhaps with other controls or graphics. To be drawn another way it has to be opened anew. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val drawn = asked(RENDERER)
        setIntent(intent)
        useControls(intent)
        useSecondScreen()
        if (asked(RENDERER) != drawn) load()
        else page.evaluateJavascript("window.tspsGame?.graphics(${JSONObject.quote(asked(GRAPHICS))})", null)
    }

    /** What the launcher wants of the game, by its address. */
    private fun asked(what: String) = intent.data?.getQueryParameter(what)

    private fun useControls(intent: Intent) {
        val controls = Controls(this)
        val chosen = controls.complete(intent.getStringExtra(CONTROLS)?.let(::JSONObject))
        controller.bindings = controls.bindings(chosen) { entry ->
            when {
                entry.has("game") -> { -> page.evaluateJavascript("window.tspsGame?.${entry.getString("game")}", null) }
                entry.optString("app") == "center" -> mouse::center
                entry.optString("app") == "launcher" -> ::toLauncher
                else -> null
            }
        }
        controller.cursorSpeed = chosen.getDouble("cursorSpeed").toFloat()
        gameCamera.speed = chosen.getDouble("cameraSpeed").toFloat()
        gameCamera.invert = chosen.getBoolean("invertCamera")
    }

    private fun onWorld(state: JSONObject) {
        if (state.optString("state") != WorldState.RUNNING) return finish()
        if (run == 0L && !Mouse.canClick) tell("This Android does not let the app press a mouse button: the controller cannot click")
        second.mayTravel = state.optJSONObject("ready")?.optBoolean("ownerPowers") == true
        state.optJSONArray("bots")?.let(second::showBots)
        val now = state.optLong("since")
        if (run != 0L && run != now) load() // the world was started again while the game was out of sight
        run = now
    }

    /** One reason for it is that the game has been moved to the other screen. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        second.update()
    }

    override fun onStart() {
        super.onStart()
        shown = true
        clock.postDelayed(::measure, MEASURE_EVERY_MS)
    }

    /** Not before: what has been chosen in the launcher meanwhile comes after the start (onNewIntent). */
    override fun onResume() {
        super.onResume()
        resumed = true
        focus.inFront(true)
        second.inFront = true
    }

    override fun onPause() {
        resumed = false
        focus.inFront(false)
        super.onPause()
    }

    override fun onStop() {
        shown = false
        sumUp()
        second.inFront = false
        clock.removeCallbacksAndMessages(null)
        super.onStop()
    }

    override fun onDestroy() {
        second.destroy()
        link.disconnect()
        super.onDestroy()
    }

    @Deprecated("Android 13's replacement needs targetSdk 34 behaviour this app does not use")
    override fun onBackPressed() = toLauncher()

    private fun toLauncher() {
        startActivity(Intent(this, LauncherActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
    }

    /** The client's own frame rate, for the launcher and the bot trial, and what it is played with, for a problem report. */
    private fun measure() {
        focus.check()
        page.evaluateJavascript(STATS) { stats ->
            if (stats != null && stats != "null") {
                lastSeen = stats
                val seen = JSONObject(stats)
                if (seen.optInt("state") == SIGNED_IN) frameRates.getOrPut(Device.share(), ::ArrayList).add(seen.optInt("fps"))
                link.reportGame(seen.put("controllers", JSONArray(controllers)).toString())
            }
        }
        clock.postDelayed(::measure, MEASURE_EVERY_MS)
    }

    /**
     * For a problem report: how far the controller's clicks came, for nobody could see otherwise where one was lost, and what the
     * game had of the device. That is less while something on the second screen counts as the app in use.
     */
    private fun sumUp() {
        val now = "The controller has clicked ${mouse.clicks} times"
        if (now != summary) page.evaluateJavascript("window.tspsGame?.clicks") { tell("$now; the game's page heard $it clicks") }
        summary = now
        val had = frameRates.map { (share, rates) -> "${rates.size * MEASURE_EVERY_MS / 1000} s in $share, at ${rates.average().roundToInt()} frames a second" }
        if (had.isNotEmpty()) tell("The game was $focus; it ran ${had.joinToString(" and ")}")
    }

    /** What goes wrong in the client belongs in the world's log, for whoever reads one problem report. */
    private fun tell(line: String) {
        if (told++ < TOLD_AT_MOST) link.log("[client] ${line.take(400)}")
    }

    companion object {
        const val CONTROLS = "controls"
        const val SECOND_SCREEN = "secondScreen"

        /** What the client's address calls the way it draws: "webgl" or "webgpu". */
        const val RENDERER = "renderer"

        /** What the app's own script (pad.js) reads there: the game's graphics preset, or "auto" to leave that to the game. */
        const val GRAPHICS = "graphics"
        private const val ORIGIN = "http://127.0.0.1:43580"
        private const val MEASURE_EVERY_MS = 4_000L

        /** The client's word for a player who is in the world (GameState). */
        private const val SIGNED_IN = 30
        private const val TOLD_AT_MOST = 150
        private const val LOSSES_TOLD = 5
        private const val TOO_SOON_MS = 120_000L

        /** When the game's page last went, for the next screen to know. */
        private var wentAt = 0L
        private const val STATS = "(() => { const c = window.osrsClient; return c ? { state: c.gameState, fps: Math.round(c.renderer?.stats?.frameTimeFps ?? 0), squares: c.renderer?.mapManager?.mapSquares.size, heapMb: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576) } : null; })()"
    }
}
