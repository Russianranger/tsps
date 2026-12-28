package io.github.russianranger.tsps

import org.json.JSONArray
import org.json.JSONObject

/**
 * The world as the launcher and the notification show it, kept up to date from the events its process prints
 * (android/runtime/host.cjs). android/ui/src/native/types.ts describes the same JSON.
 */
class WorldState {
    val json: JSONObject = JSONObject().put("state", STOPPED)

    val state: String get() = json.getString("state")
    val alive: Boolean get() = state == STARTING || state == RUNNING || state == STOPPING
    private var outOfHeap = false

    fun starting(now: Long) {
        for (key in json.keys().asSequence().toList()) if (key != "trial") json.remove(key)
        json.put("state", STARTING).put("phase", "installing").put("since", now)
        outOfHeap = false
    }

    fun progress(phase: String, done: Long, total: Long) {
        json.put("phase", phase).put("done", done).put("total", total)
    }

    fun failed(message: String) {
        json.put("state", FAILED).put("message", message)
        clearProgress()
    }

    /** One event of the world's process. `sample` describes the device right now; a trial's rows keep it. */
    fun onEvent(event: JSONObject, sample: () -> JSONObject) {
        when (event.optString("type")) {
            "phase" -> {
                clearProgress()
                json.put("phase", event.getString("phase"))
            }
            "progress" -> progress(event.getString("phase"), event.getLong("done"), event.getLong("total"))
            "ready" -> {
                clearProgress()
                json.put("state", RUNNING).put("since", event.optLong("at")).put("ready", event)
            }
            "metrics" -> json.put("metrics", event).put("device", sample())
            "population" -> json.put("population", event)
            "bots" -> json.put("bots", event.getJSONArray("bots"))
            "renamed", "copied" -> json.put(event.getString("type"), event)
            "trial" -> onTrial(event, sample)
            "stopping" -> json.put("state", STOPPING)
            "stop-failed" -> json.put("state", RUNNING).put("notice", notice(event))
            "command-failed" -> json.put("notice", notice(event))
            "fatal" -> failed(event.getString("message"))
        }
    }

    /** A line of the world's log. Node.js says there, and only there, that its memory limit was reached. */
    fun onLine(line: String) {
        if ("JavaScript heap out of memory" in line) outOfHeap = true
    }

    /** The process has ended, on its own or as asked. */
    fun onExit(code: Int) {
        clearProgress()
        for (key in listOf("ready", "metrics", "population", "bots", "device")) json.remove(key)
        val trial = json.optJSONObject("trial")
        if (trial != null && trial.optString("state") == RUNNING) trial.put("state", "cancelled")
        when {
            state == FAILED -> Unit
            // The world panel and an owner's command can stop the world too, and it saves first then as well.
            state == STOPPING || (state == RUNNING && code == 0) -> json.put("state", STOPPED)
            else -> failed(when {
                outOfHeap -> "The world needed more memory than it may use. Give it more in Settings, or have fewer bots"
                code == KILLED -> "Android ended the world, most likely to free memory. Close other apps, or give the world less in Settings"
                else -> "The world ended unexpectedly (code $code)"
            })
        }
    }

    private fun onTrial(event: JSONObject, sample: () -> JSONObject) {
        val name = event.getString("state")
        val trial = json.optJSONObject("trial")
        when (name) {
            "step" -> {
                val fresh = trial == null || trial.optString("state") != RUNNING
                val current = if (fresh) JSONObject().put("rows", JSONArray()) else trial!!
                current.put("state", RUNNING)
                for (key in listOf("steps", "index", "target", "phase", "progress", "at")) if (event.has(key)) current.put(key, event.get(key))
                json.put("trial", current)
            }
            "row" -> trial?.getJSONArray("rows")?.put(event.getJSONObject("row").put("device", sample()))
            else -> trial?.put("state", name)?.put("message", event.optString("message"))?.put("finishedAt", event.optLong("at"))
        }
    }

    private fun notice(event: JSONObject) = JSONObject().put("cmd", event.optString("cmd")).put("message", event.optString("message")).put("at", event.optLong("at"))

    private fun clearProgress() {
        for (key in listOf("phase", "done", "total")) json.remove(key)
    }

    companion object {
        const val STOPPED = "stopped"
        const val STARTING = "starting"
        const val RUNNING = "running"
        const val STOPPING = "stopping"
        const val FAILED = "failed"
        private const val KILLED = 128 + 9
    }
}
