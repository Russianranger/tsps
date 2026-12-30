package io.github.russianranger.tsps

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.MotionEvent
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.time.LocalDate
import java.util.concurrent.Executors

/**
 * The launcher: a web page (android/ui) that shows the world's state and asks this activity for what only the app
 * can do. The page sends {"id","method","args"} and gets {"id","result"} or {"id","error"} back; the world's news
 * reaches it as {"event","data"}.
 */
class LauncherActivity : PageActivity() {
    private lateinit var engine: Engine
    private lateinit var settings: Settings
    private lateinit var characters: Characters
    private lateinit var backups: Backups
    private lateinit var link: WorldLink
    private var reply: JavaScriptReplyProxy? = null
    @Volatile private var world: JSONObject? = null

    /** What takes a moment: files, one thing after another. */
    private val files = Executors.newSingleThreadExecutor()
    private var people: JSONArray? = null
    private var offer: JSONObject? = null

    /** While the running world is making a copy of itself: when it made the last one, and when it last complained of something. */
    @Volatile private var copying: Pair<Long, Long>? = null
    private val early = ArrayList<String>()
    private val lines = ArrayList<String>()
    private var linesFromStart = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        engine = Engine(this)
        settings = Settings(this)
        characters = Characters(File(engine.worldFolder, "saves"), File(cacheDir, "characters"))
        val app = JSONObject().put("version", BuildConfig.VERSION_NAME).put("build", BuildConfig.VERSION_CODE).put("device", Device.about(this).getString("model"))
        backups = Backups(filesDir, app, characters::list, settings::read)
        link = WorldLink(this, ::onWorld, ::onLines)
        controller.bindings = mapOf(
            PadButton.A to Action.Type(Keyboard.ENTER),
            PadButton.B to Action.Do(::back),
            PadButton.L1 to Action.Do { turnTab(-1) },
            PadButton.R1 to Action.Do { turnTab(1) },
            PadButton.UP to arrow(Keyboard.UP),
            PadButton.DOWN to arrow(Keyboard.DOWN),
            PadButton.LEFT to arrow(Keyboard.LEFT),
            PadButton.RIGHT to arrow(Keyboard.RIGHT),
            PadButton.R2 to Action.Click(MotionEvent.BUTTON_PRIMARY),
        )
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
        // The keyboard pushes the page up instead of covering the box being typed in.
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            view.setPadding(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
            insets
        }
        page.loadUrl("$ORIGIN/assets/ui/index.html")
    }

    override fun onStart() {
        super.onStart()
        linesFromStart = true
        link.connect()
        findPeople()
    }

    override fun onStop() {
        link.disconnect()
        super.onStop()
    }

    override fun onDestroy() {
        files.shutdown()
        super.onDestroy()
    }

    @Deprecated("Android 13's replacement needs targetSdk 34 behaviour this app does not use")
    override fun onBackPressed() = back()

    /** The page closes a dialog or goes to its first tab; from there the app goes to the background, world running. */
    private fun back() {
        page.evaluateJavascript("window.tspsBack?.() === true") { handled -> if (handled != "true") moveTaskToBack(true) }
    }

    private fun turnTab(step: Int) = page.evaluateJavascript("window.tspsTab?.($step)", null)

    private fun arrow(key: Key) = Action.Type(key, repeats = true)

    private fun onWorld(state: JSONObject) {
        val before = world
        world = state
        tell("world", state)
        if (before != null) {
            val renamed = toldAt("renamed", state).let { it != 0L && it != toldAt("renamed", before) }
            if (renamed) note("Renamed to ${state.getJSONObject("renamed").getString("name")}")
            if (renamed || state.optString("state") != before.optString("state")) findPeople()
        }
        lookForCopy(state)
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

    private fun tell(event: String, data: Any) = runOnUiThread {
        reply?.postMessage(JSONObject().put("event", event).put("data", data).toString())
    }

    /** A line that the page shows for a moment. */
    private fun note(text: String, wrong: Boolean = false) = tell("note", JSONObject().put("text", text).put("wrong", wrong))

    private fun onRequest(text: String) {
        // A world may be running from before this screen: the page waits a moment for the truth rather than show a guess.
        if (world == null) {
            early.add(text)
            return
        }
        val request = JSONObject(text)
        val id = request.getInt("id")
        val method = request.getString("method")
        val args = request.optJSONObject("args") ?: JSONObject()
        if (method in SLOW) files.execute { respond(id, runCatching { answerSlowly(method, args) }) }
        else respond(id, runCatching { answer(method, args) })
    }

    private fun respond(id: Int, answer: Result<Any?>) = runOnUiThread {
        val response = JSONObject().put("id", id)
        answer.fold(
            { response.put("result", if (it == null || it is Unit) JSONObject.NULL else it) },
            { response.put("error", it.message ?: it.toString()) },
        )
        reply?.postMessage(response.toString())
    }

    private fun answer(method: String, args: JSONObject): Any? = when (method) {
        "hello" -> JSONObject()
            .put("app", about())
            .put("settings", publicSettings(settings.read()))
            .put("characters", people ?: JSONObject.NULL)
            .put("offer", offer ?: JSONObject.NULL)
            .put("world", world)
            .put("lines", JSONArray(lines))
        "save" -> publicSettings(settings.update(args))
        "start" -> startWorld()
        "stop" -> link.stop()
        "command" -> if (args.optString("cmd") in COMMANDS) link.command(args) else throw IllegalArgumentException("Unknown command")
        "play" -> play()
        "panel" -> startActivity(Intent(this, PanelActivity::class.java).putExtra(PanelActivity.ADDRESS, "http://127.0.0.1:43581/?token=${panelToken()}"))
        "copy" -> getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("TSPS", args.getString("text")))
        "share" -> share(args.getString("name"), args.getString("text"))
        "open" -> openOutside(Uri.parse(args.getString("url")))
        else -> throw IllegalArgumentException("Unknown request $method")
    }

    /** What has to do with files, on their thread. */
    private fun answerSlowly(method: String, args: JSONObject): Any? = when (method) {
        "rename" -> rename(Names.clean(args.getString("name")))
        "create" -> create(Names.clean(args.getString("name")))
        "backup" -> when {
            isRunning() -> {
                copying = toldAt("copied") to toldAt("notice")
                link.command(JSONObject().put("cmd", "copy")) // lookForCopy goes on from there
            }
            isStopped() -> pack(engine.worldFolder)
            else -> throw IOException(BETWEEN)
        }
        "copies" -> JSONArray(backups.list())
        "choose" -> if (args.has("file")) propose(backups.open(backups.copy(args.getString("file")).inputStream())) else runOnUiThread(::pickBackup)
        "decline" -> {
            backups.dropOffer()
            propose(null)
        }
        "restore" -> restore()
        else -> throw IllegalArgumentException("Unknown request $method")
    }

    /** When the world last said such a thing, if it has. */
    private fun toldAt(what: String, state: JSONObject? = world) = state?.optJSONObject(what)?.optLong("at") ?: 0

    private fun isRunning() = world?.optString("state") == WorldState.RUNNING

    private fun isStopped() = world?.optString("state").let { it == WorldState.STOPPED || it == WorldState.FAILED } && !engine.inUse

    // ---- the characters ----

    private fun findPeople() = files.execute {
        val found = runCatching { JSONArray(characters.list()) }.onFailure { Log.w("tsps", "The characters could not be read", it) }.getOrNull() ?: return@execute
        runOnUiThread { people = found }
        tell("characters", found)
    }

    /** The character that is played gets another name and keeps all he has. */
    private fun rename(name: String) {
        val login = settings.read().getString("character")
        when {
            isRunning() -> link.command(JSONObject().put("cmd", "rename").put("login", login).put("name", name)) // the world says when it is done
            !isStopped() -> throw IOException(BETWEEN)
            // Nobody has played him yet: there is nothing to keep, and he can be made with that name.
            characters.list().none { Names.key(it.getString("login")) == Names.key(login) } -> create(name)
            else -> {
                characters.rename(login, name)
                findPeople()
                note("Renamed to $name")
            }
        }
    }

    /** From now on a new character is played. The server makes him when he first signs in. */
    private fun create(name: String) {
        if (!characters.isFree(name)) throw IOException("Another character has, or had, that name")
        tell("settings", publicSettings(settings.update(JSONObject().put("character", name))))
    }

    // ---- backups ----

    /** Goes on with a backup once the running world has made its copy, or gives it up when it cannot: the page tells why. */
    private fun lookForCopy(state: JSONObject) {
        val (lastCopy, lastComplaint) = copying ?: return
        if (toldAt("copied", state) != lastCopy && state.optJSONObject("copied") != null) {
            copying = null
            val folder = File(state.getJSONObject("copied").getString("folder"))
            files.execute {
                runCatching { pack(folder) }.onFailure { note(it.message ?: it.toString(), wrong = true) }
                deleteTree(folder)
            }
        } else if (state.optString("state") != WorldState.RUNNING || (toldAt("notice", state) != lastComplaint && state.optJSONObject("notice")?.optString("cmd") == "copy")) copying = null
    }

    /** Makes the file and asks where it is to go. It is ready before anybody is asked, so nothing can go wrong after. */
    private fun pack(from: File) {
        backups.write(packed(), from)
        runOnUiThread {
            val save = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(ZIP).putExtra(Intent.EXTRA_TITLE, "TSPS-backup-${LocalDate.now()}.zip")
            startForAnswer(save, SAVE_BACKUP) { sendAway(packed(), ZIP) }
        }
    }

    private fun packed() = File(cacheDir, "shared/TSPS-backup.zip")

    private fun pickBackup() {
        // Not every app that keeps files knows a zip when it sees one.
        val open = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(ZIP, "application/x-zip-compressed", "application/octet-stream"))
        startForAnswer(open, OPEN_BACKUP) { note("This device has nothing to choose a file with", wrong = true) }
    }

    private fun startForAnswer(intent: Intent, request: Int, otherwise: () -> Unit) {
        try {
            @Suppress("DEPRECATION") startActivityForResult(intent, request)
        } catch (_: ActivityNotFoundException) {
            otherwise()
        }
    }

    @Deprecated("The newer way needs a library this app does without")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        val address = data?.data
        if (result != RESULT_OK || address == null) return
        files.execute {
            try {
                if (request == SAVE_BACKUP) {
                    // Not every app that keeps files can cut off what was in one before.
                    val out = runCatching { contentResolver.openOutputStream(address, "wt") }.getOrNull() ?: contentResolver.openOutputStream(address)
                    (out ?: throw IOException("Nothing can be written there")).use { to -> packed().inputStream().use { it.copyTo(to) } }
                    packed().delete()
                    note("Backup saved")
                } else if (request == OPEN_BACKUP) propose((contentResolver.openInputStream(address) ?: throw IOException("Nothing can be read there")).use(backups::open))
            } catch (error: Exception) {
                note(error.message ?: error.toString(), wrong = true)
            }
        }
    }

    /** What the person has chosen to bring back, for the page to ask whether this is it; null when it no longer is. */
    private fun propose(chosen: JSONObject?) {
        runOnUiThread { offer = chosen }
        tell("offer", chosen ?: JSONObject.NULL)
    }

    private fun restore() {
        if (!isStopped()) throw IOException("Save and stop the world first")
        val (saved, sameModel) = backups.restore()
        tell("settings", publicSettings(settings.restore(saved, sameModel)))
        propose(null)
        findPeople()
        note("The backup is in place")
    }

    // ---- what is not the page's own ----

    private fun about(): JSONObject {
        val webView = WebViewCompat.getCurrentWebViewPackage(this)
        return JSONObject()
            .put("version", BuildConfig.VERSION_NAME)
            .put("engine", engine.manifest)
            .put("hasGameData", engine.hasGameData)
            .put("device", Device.about(this))
            .put("webView", webView?.versionName)
            // Its pages run as the package is installed, whatever the device could do, and in 32 bits have 4 GB at most.
            .put("webViewBits", webView?.applicationInfo?.nativeLibraryDir?.let { if (it.endsWith("64")) 64 else 32 })
    }

    /** The page has no use for the password. */
    private fun publicSettings(all: JSONObject) = JSONObject(all.toString()).apply { remove("password") }

    /** The key of the world panel. A world keeps the one it started with, so it is on disk before a world gets it: Android may end the app right after. */
    @SuppressLint("ApplySharedPref")
    private fun panelToken(): String {
        val store = getSharedPreferences("panel", MODE_PRIVATE)
        return store.getString("token", null) ?: Settings.secret(32).also { store.edit().putString("token", it).commit() }
    }

    private fun startWorld() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            // Without it the world still runs, only its notification with the stop button is missing.
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
        }
        val chosen = settings.read()
        val config = JSONObject()
            .put("dataDir", engine.worldFolder.path)
            .put("owner", chosen.getString("character"))
            .put("panelToken", panelToken())
            .apply { for (key in listOf("ownerPowers", "tutorial", "townsfolk", "hunters", "pkers", "bosses", "xpRate", "heapMb")) put(key, chosen.get(key)) }
        files.execute {
            // No copy is no reason not to play.
            if (isStopped()) runCatching { backups.beforeStart() }.onFailure { note("The world could not be copied before this update: ${it.message}", wrong = true) }
            runOnUiThread { link.start(config) }
        }
    }

    private fun play() {
        val chosen = settings.read()
        val address = Uri.parse("http://127.0.0.1:43580/").buildUpon()
            .appendQueryParameter("username", chosen.getString("character"))
            .appendQueryParameter("password", chosen.getString("password"))
            // Always named: left to itself, the client takes WebGPU wherever the web view has it.
            .appendQueryParameter(GameActivity.RENDERER, if (chosen.getBoolean("webgpu")) "webgpu" else "webgl")
            .appendQueryParameter(GameActivity.GRAPHICS, chosen.getString("graphics"))
        // A game already open comes back as it was left.
        startActivity(Intent(this, GameActivity::class.java).setData(address.build())
            .putExtra(GameActivity.CONTROLS, chosen.getJSONObject("controls").toString())
            .putExtra(GameActivity.SECOND_SCREEN, chosen.getBoolean("secondScreen"))
            .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
    }

    private fun share(name: String, text: String) {
        val file = File(File(cacheDir, "shared").apply { mkdirs() }, name.replace(Regex("[^A-Za-z0-9._-]"), "-"))
        file.writeText(text)
        sendAway(file, "text/plain")
    }

    private fun sendAway(file: File, type: String) {
        val address = FileProvider.getUriForFile(this, "$packageName.files", file)
        val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, address).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        startActivity(Intent.createChooser(send, file.name))
    }

    companion object {
        private const val ORIGIN = "https://appassets.androidplatform.net"
        private val COMMANDS = setOf("population", "bots", "trial", "trial-cancel")
        private val SLOW = setOf("rename", "create", "backup", "copies", "choose", "decline", "restore")
        private const val ZIP = "application/zip"
        private const val SAVE_BACKUP = 1
        private const val OPEN_BACKUP = 2
        private const val BETWEEN = "Wait until the world has started or stopped"
    }
}
