package io.github.russianranger.tsps

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** The world's own process: Node.js running android/runtime/host.cjs. The callbacks come on the main thread. */
class WorldProcess(
    context: Context,
    engine: File,
    config: JSONObject,
    private val onEvent: (JSONObject) -> Unit,
    private val onLine: (String) -> Unit,
    private val onExit: (Int) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val writer = Executors.newSingleThreadExecutor()
    private val process: Process

    init {
        val world = File(config.getString("dataDir")).apply { mkdirs() }
        val settings = File(world, "host.json").apply { writeText(config.toString()) }
        val libraries = context.applicationInfo.nativeLibraryDir
        process = ProcessBuilder(
            "$libraries/libtsps_node.so",
            "--max-old-space-size=${config.getInt("heapMb")}",
            "--max-semi-space-size=16",
            File(engine, "runtime/host.cjs").path,
            "--config", settings.path,
        ).directory(world).apply {
            environment()["LD_LIBRARY_PATH"] = libraries
            environment()["HOME"] = world.path
            environment()["TMPDIR"] = context.cacheDir.path
        }.start()

        val readers = listOf(process.inputStream, process.errorStream).map { stream ->
            Thread { runCatching { stream.bufferedReader().forEachLine(::read) } }.apply { start() }
        }
        Thread {
            val code = process.waitFor()
            readers.forEach { it.join(2_000) }
            writer.shutdownNow()
            main.post { onExit(code) }
        }.start()
    }

    private fun read(line: String) {
        val event = if (!line.startsWith(PREFIX)) null else try {
            JSONObject(line.substring(PREFIX.length))
        } catch (_: JSONException) {
            null
        }
        main.post { if (event != null) onEvent(event) else onLine(line) }
    }

    fun send(command: JSONObject) {
        if (writer.isShutdown) return
        writer.execute {
            try {
                process.outputStream.write("$command\n".toByteArray())
                process.outputStream.flush()
            } catch (_: IOException) {
                // It has ended; onExit says so.
            }
        }
    }

    /** Asks the world to save and stop, and ends it when it does not manage to. */
    fun stop() {
        send(JSONObject().put("cmd", "stop"))
        Thread {
            if (process.waitFor(STOP_SECONDS, TimeUnit.SECONDS)) return@Thread
            process.destroy()
            if (!process.waitFor(5, TimeUnit.SECONDS)) process.destroyForcibly()
        }.start()
    }

    companion object {
        private const val PREFIX = "@tsps "
        private const val STOP_SECONDS = 45L
    }
}
