package io.github.russianranger.tsps

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.RemoteException
import org.json.JSONArray
import org.json.JSONObject

/** The messages between the screens and the world's service, which run in different processes. */
object Wire {
    const val REGISTER = 1
    const val UNREGISTER = 2
    const val COMMAND = 3
    const val STOP = 4
    const val GAME = 5
    const val LINE = 6
    const val STATE = 10
    const val LINES = 11
    const val JSON = "json"

    fun message(what: Int, json: String? = null, replyTo: Messenger? = null): Message = Message.obtain(null, what).also {
        if (json != null) it.data = Bundle().apply { putString(JSON, json) }
        it.replyTo = replyTo
    }
}

/** A screen's connection to the world: hears its state and log lines while connected, and passes commands on. */
class WorldLink(
    private val context: Context,
    private val onState: (JSONObject) -> Unit,
    private val onLines: (List<String>) -> Unit = {},
) : ServiceConnection {
    private var service: Messenger? = null
    private var lost = false
    private val inbox = Messenger(Handler(Looper.getMainLooper()) { message ->
        val json = message.data.getString(Wire.JSON) ?: return@Handler true
        when (message.what) {
            Wire.STATE -> {
                val state = JSONObject(json)
                if (state.optString("state") != WorldState.STOPPED) lost = false
                if (!lost) onState(state)
            }
            Wire.LINES -> onLines(JSONArray(json).let { all -> List(all.length()) { all.getString(it) } })
        }
        true
    })

    fun connect() {
        context.bindService(Intent(context, WorldService::class.java), this, Context.BIND_AUTO_CREATE)
    }

    fun disconnect() {
        send(Wire.message(Wire.UNREGISTER, replyTo = inbox))
        service = null
        context.unbindService(this)
    }

    fun start(config: JSONObject) {
        context.startForegroundService(Intent(context, WorldService::class.java).setAction(WorldService.START).putExtra(WorldService.CONFIG, config.toString()))
    }

    fun stop() = send(Wire.message(Wire.STOP))

    fun command(command: JSONObject) = send(Wire.message(Wire.COMMAND, command.toString()))

    fun reportGame(stats: String) = send(Wire.message(Wire.GAME, stats))

    /** A line for the world's log. */
    fun log(line: String) = send(Wire.message(Wire.LINE, line))

    private fun send(message: Message) {
        try {
            service?.send(message)
        } catch (_: RemoteException) {
            service = null
        }
    }

    override fun onServiceConnected(name: ComponentName, binder: IBinder) {
        service = Messenger(binder)
        send(Wire.message(Wire.REGISTER, replyTo = inbox))
    }

    override fun onServiceDisconnected(name: ComponentName) {
        service = null
        lost = true // Android starts the service again at once, with a world that knows nothing of this
        onState(JSONObject().put("state", WorldState.FAILED).put("message", "Android closed the world, probably to free memory"))
    }
}
