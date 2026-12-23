package io.github.russianranger.tsps

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * The launcher: a web page (android/ui) that shows the world's state and asks this activity for what only the app
 * can do. The page sends {"id","method","args"} and gets {"id","result"} or {"id","error"} back; the world's news
 * reaches it as {"event","data"}.
 */
class LauncherActivity : Activity() {
    private lateinit var page: WebView
    private lateinit var engine: Engine
    private lateinit var settings: Settings
    private lateinit var link: WorldLink
    private var reply: JavaScriptReplyProxy? = null
    private var world: JSONObject? = null
    private val early = ArrayList<String>()
    private val lines = ArrayList<String>()
    private var linesFromStart = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        engine = Engine(this)
        settings = Settings(this)
        link = WorldLink(this, ::onWorld, ::onLines)
        page = localWebView()
        page.setBackgroundColor(getColor(R.color.night))
        val files = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        page.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = files.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.toString().startsWith("$ORIGIN/assets/ui/")) return false
                openOutside(request.url)
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                recreate()
                return true
            }
        }
        // Only the app's own page can talk to the app.
        WebViewCompat.addWebMessageListener(page, "tspsNative", setOf(ORIGIN)) { _, message, _, isMainFrame, proxy ->
            if (isMainFrame) {
                reply = proxy
                message.data?.let(::onRequest)
            }
        }
        val frame = FrameLayout(this).apply { addView(page) }
        setContentView(frame)
        // The keyboard pushes the page up instead of covering the box being typed in.
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            view.setPadding(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
            insets
        }
        fillScreen()
        page.loadUrl("$ORIGIN/assets/ui/index.html")
    }

    override fun onStart() {
        super.onStart()
        linesFromStart = true
        link.connect()
        tell("game", GameActivity.isOpen)
    }

    override fun onStop() {
        link.disconnect()
        super.onStop()
    }

    override fun onDestroy() {
        page.discard()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) fillScreen()
    }

    /** The page closes a dialog or goes to its first tab; from there the app goes to the background, world running. */
    @Deprecated("Android 13's replacement needs targetSdk 34 behaviour this app does not use")
    override fun onBackPressed() {
        page.evaluateJavascript("window.tspsBack?.() === true") { handled -> if (handled != "true") moveTaskToBack(true) }
    }

    /** A controller: A presses what has the focus and the shoulder buttons turn the page's tabs. Android makes B Back. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val step = when (event.keyCode) {
            KeyEvent.KEYCODE_BUTTON_L1 -> -1
            KeyEvent.KEYCODE_BUTTON_R1 -> 1
            KeyEvent.KEYCODE_BUTTON_A -> return super.dispatchKeyEvent(KeyEvent(event.downTime, event.eventTime, event.action, KeyEvent.KEYCODE_ENTER, event.repeatCount))
            else -> return super.dispatchKeyEvent(event)
        }
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) page.evaluateJavascript("window.tspsTab?.($step)", null)
        return true
    }

    private fun onWorld(state: JSONObject) {
        world = state
        tell("world", state)
        val waiting = early.toList()
        early.clear()
        waiting.forEach(::onRequest)
    }

    /** The world sends all its lines when this screen connects, and new ones after that. */
    private fun onLines(fresh: List<String>) {
        if (linesFromStart) lines.clear()
        lines.addAll(fresh)
        tell("log", JSONObject().put("fromStart", linesFromStart).put("lines", JSONArray(fresh)))
        linesFromStart = false
    }

    private fun tell(event: String, data: Any) {
        reply?.postMessage(JSONObject().put("event", event).put("data", data).toString())
    }

    private fun onRequest(text: String) {
        // A world may be running from before this screen: the page waits a moment for the truth rather than show a guess.
        if (world == null) {
            early.add(text)
            return
        }
        val request = JSONObject(text)
        val response = JSONObject().put("id", request.getInt("id"))
        try {
            response.put("result", answer(request.getString("method"), request.optJSONObject("args") ?: JSONObject()) ?: JSONObject.NULL)
        } catch (error: Exception) {
            response.put("error", error.message ?: error.toString())
        }
        reply?.postMessage(response.toString())
    }

    private fun answer(method: String, args: JSONObject): Any? = when (method) {
        "hello" -> JSONObject()
            .put("app", about())
            .put("settings", publicSettings(settings.read()))
            .put("world", world)
            .put("lines", JSONArray(lines))
            .put("game", GameActivity.isOpen)
        "save" -> publicSettings(settings.update(args))
        "start" -> startWorld()
        "stop" -> link.stop().also { GameActivity.close() }
        "command" -> if (args.optString("cmd") in COMMANDS) link.command(args) else throw IllegalArgumentException("Unknown command")
        "play" -> play()
        "panel" -> startActivity(Intent(this, PanelActivity::class.java).putExtra(PanelActivity.ADDRESS, "http://127.0.0.1:43581/?token=${panelToken()}"))
        "gameLines" -> JSONArray(GameActivity.lines)
        "copy" -> getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("TSPS", args.getString("text")))
        "share" -> share(args.getString("name"), args.getString("text"))
        "open" -> openOutside(Uri.parse(args.getString("url")))
        else -> throw IllegalArgumentException("Unknown request $method")
    }.let { if (it is Unit) null else it }

    private fun about() = JSONObject()
        .put("version", BuildConfig.VERSION_NAME)
        .put("engine", engine.manifest)
        .put("hasGameData", engine.hasGameData)
        .put("device", Device.about(this))
        .put("webView", WebViewCompat.getCurrentWebViewPackage(this)?.versionName)

    /** The page has no use for the password. */
    private fun publicSettings(all: JSONObject) = JSONObject(all.toString()).apply { remove("password") }

    private fun panelToken(): String {
        val store = getSharedPreferences("panel", MODE_PRIVATE)
        return store.getString("token", null) ?: Settings.secret(32).also { store.edit().putString("token", it).apply() }
    }

    private fun startWorld() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            // Without it the world still runs, only its notification with the stop button is missing.
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
        }
        GameActivity.close() // it belongs to the last run
        val chosen = settings.read()
        link.start(JSONObject()
            .put("dataDir", engine.worldFolder.path)
            .put("owner", chosen.getString("character"))
            .put("panelToken", panelToken())
            .apply { for (key in listOf("ownerPowers", "tutorial", "population", "xpRate", "heapMb")) put(key, chosen.get(key)) })
    }

    private fun play() {
        val chosen = settings.read()
        val address = Uri.parse("http://127.0.0.1:43580/").buildUpon()
            .appendQueryParameter("username", chosen.getString("character"))
            .appendQueryParameter("password", chosen.getString("password"))
        // A game already open comes back as it was left.
        startActivity(Intent(this, GameActivity::class.java).setData(address.build()).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
    }

    private fun share(name: String, text: String) {
        val file = File(File(cacheDir, "shared").apply { mkdirs() }, name.replace(Regex("[^A-Za-z0-9._-]"), "-"))
        file.writeText(text)
        val address = FileProvider.getUriForFile(this, "$packageName.files", file)
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM, address).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        startActivity(Intent.createChooser(send, name))
    }

    companion object {
        private const val ORIGIN = "https://appassets.androidplatform.net"
        private val COMMANDS = setOf("population", "bots", "trial", "trial-cancel")
    }
}
