package io.github.russianranger.tsps

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.PowerManager
import android.os.RemoteException
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * Keeps the world running while its owner plays, or looks at something else. It lives in a process of its own
 * (`:world`), so the world outlives the screens. That matters even without a crash: Android ends every app with a web
 * view when Google Play services restarts, because web views borrow its fonts.
 */
class WorldService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val listeners = LinkedHashSet<Messenger>()
    private val incoming = Messenger(Handler(Looper.getMainLooper(), ::onMessage))
    private val world = WorldState()
    private val lines = ArrayDeque<String>()
    private val unsent = ArrayList<String>()
    private var process: WorldProcess? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var gameSeen = 0L
    private var queued = false
    private val trialFile by lazy { File(filesDir, "world/last-trial.json") }

    override fun onCreate() {
        super.onCreate()
        runCatching { world.json.put("trial", JSONObject(trialFile.readText())) }
    }

    override fun onBind(intent: Intent): IBinder = incoming.binder

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            START -> start(JSONObject(intent.getStringExtra(CONFIG) ?: "{}"))
            STOP -> stopWorld()
        }
        return START_NOT_STICKY
    }

    /** The app was swiped away: save and stop rather than run on unseen. */
    override fun onTaskRemoved(rootIntent: Intent?) = stopWorld()

    private fun start(config: JSONObject) {
        showNotification() // Android wants it within seconds, whatever happens next
        if (world.alive) return
        world.starting(System.currentTimeMillis())
        lines.clear()
        wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tsps:world").apply { acquire() }
        publish()
        Thread {
            var last = 0L
            val engine = runCatching {
                Engine(this).install { done, total ->
                    val now = SystemClock.elapsedRealtime()
                    if (now - last >= 100 || done == total) {
                        last = now
                        main.post { world.progress("installing", done, total); publish() }
                    }
                }
            }
            main.post { engine.fold({ launch(it, config) }, { fail(it.message ?: it.toString()) }) }
        }.start()
    }

    private fun launch(engine: File, config: JSONObject) {
        if (world.state != WorldState.STARTING) return finish() // stopped while it was being unpacked
        try {
            process = WorldProcess(this, engine, config, ::onEvent, ::onLine) { code ->
                process = null
                world.onExit(code)
                finish()
            }
        } catch (error: IOException) {
            fail("The world could not be started: ${error.message}")
        }
    }

    private fun fail(message: String) {
        world.failed(message)
        finish()
    }

    private fun stopWorld() {
        if (!world.alive) return stopSelf()
        if (world.state == WorldState.STOPPING) return
        world.json.put("state", WorldState.STOPPING)
        process?.stop()
        publish()
        showNotification()
    }

    private fun finish() {
        if (world.state == WorldState.STOPPING) world.onExit(0)
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        publish()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun onEvent(event: JSONObject) {
        val before = world.state
        world.onEvent(event, ::sample)
        if (event.optString("type") == "trial" && event.optString("state") != "step") {
            runCatching { trialFile.writeText(world.json.getJSONObject("trial").toString()) }
        }
        publish()
        if (world.state != before && world.alive) showNotification()
    }

    private fun onLine(line: String) {
        world.onLine(line)
        val text = line.take(500)
        lines.addLast(text)
        while (lines.size > KEPT_LINES) lines.removeFirst()
        unsent.add(text)
        publish()
    }

    /** The device right now, with the game's frame rate while the game is on screen. */
    private fun sample(): JSONObject = Device.sample(this).apply {
        val game = world.json.optJSONObject("game")
        if (game != null && SystemClock.elapsedRealtime() - gameSeen < 12_000) put("gameFps", game.optInt("fps"))
    }

    private fun onMessage(message: Message): Boolean {
        val json = message.data?.getString(Wire.JSON)
        when (message.what) {
            Wire.REGISTER -> message.replyTo?.let {
                listeners.add(it)
                send(it, Wire.LINES, JSONArray(lines.toList()).toString())
                send(it, Wire.STATE, world.json.toString())
            }
            Wire.UNREGISTER -> listeners.remove(message.replyTo)
            Wire.STOP -> stopWorld()
            Wire.LINE -> if (json != null) onLine(json)
            Wire.COMMAND -> if (json != null) process?.send(JSONObject(json))
            Wire.GAME -> if (json != null) {
                gameSeen = SystemClock.elapsedRealtime()
                world.json.put("game", JSONObject(json))
            }
        }
        return true
    }

    /** Sends the state and new log lines to the screens, at most some ten times a second. */
    private fun publish() {
        if (queued) return
        queued = true
        main.postDelayed({
            queued = false
            val state = world.json.toString()
            val fresh = if (unsent.isEmpty()) null else JSONArray(unsent).toString()
            unsent.clear()
            for (listener in listeners.toList()) {
                if (fresh != null) send(listener, Wire.LINES, fresh)
                send(listener, Wire.STATE, state)
            }
        }, 80)
    }

    private fun send(listener: Messenger, what: Int, json: String) {
        try {
            listener.send(Wire.message(what, json))
        } catch (_: RemoteException) {
            listeners.remove(listener)
        }
    }

    private fun showNotification() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.channel), NotificationManager.IMPORTANCE_LOW))
        // As the app's icon does: back to whichever screen was open.
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(this, LauncherActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val open = PendingIntent.getActivity(this, 0, launcher, PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, WorldService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val title = when (world.state) {
            WorldState.RUNNING -> R.string.world_running
            WorldState.STOPPING -> R.string.world_stopping
            else -> R.string.world_starting
        }
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(getColor(R.color.scimitar))
            .setContentTitle(getString(title))
            .setContentIntent(open)
            .setOngoing(true)
            .setShowWhen(false)
        if (world.state != WorldState.STOPPING) {
            notification.addAction(Notification.Action.Builder(null, getString(R.string.save_and_stop), stop).build())
        }
        startForeground(NOTIFICATION, notification.build())
    }

    companion object {
        const val START = "io.github.russianranger.tsps.START"
        const val STOP = "io.github.russianranger.tsps.STOP"
        const val CONFIG = "config"
        private const val CHANNEL = "world"
        private const val NOTIFICATION = 1
        private const val KEPT_LINES = 600
    }
}
