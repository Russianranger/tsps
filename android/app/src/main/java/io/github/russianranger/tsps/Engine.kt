package io.github.russianranger.tsps

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * The engine (server, client and data) comes packed in the APK and is unpacked once for each build of it.
 * The world (characters, game data, logs) lives in a folder of its own that no update touches.
 */
class Engine(private val context: Context) {
    private val engines = File(context.filesDir, "engine")

    /** Id, commit, size and game data version of the engine in this APK (android/scripts/build-payload.mjs). */
    val manifest: JSONObject by lazy {
        JSONObject(context.assets.open("payload.json").bufferedReader().use { it.readText() })
    }

    val worldFolder = File(context.filesDir, "world")

    val hasGameData: Boolean
        get() = File(worldFolder, "caches/${manifest.optString("cacheTarget")}/info.json").exists()

    /** Whether a world's process still has the saves: one whose service Android has closed takes a moment to save and end. */
    val inUse: Boolean
        get() = runCatching { "tsps_node" in File("/proc/${File(worldFolder, "saves/${Characters.DATABASE}.pid").readText().trim()}/cmdline").readText() }.getOrDefault(false)

    /** The unpacked engine's folder, unpacking it first when this APK's is not there yet. */
    fun install(onProgress: (done: Long, total: Long) -> Unit): File {
        val folder = File(engines, manifest.getString("id"))
        if (!File(folder, "manifest.json").exists()) {
            val total = manifest.getLong("bytes")
            val partial = File(engines, "partial")
            deleteTree(partial)
            partial.mkdirs()
            if (partial.usableSpace < total * 11 / 10) {
                throw IOException("Unpacking the game needs ${total / MB} MB of free storage and ${partial.usableSpace / MB} MB is left")
            }
            onProgress(0, total)
            unzip(context.assets.open("payload.zip"), partial, onBytes = { onProgress(minOf(it, total), total) })
            deleteTree(folder)
            if (!partial.renameTo(folder)) throw IOException("The unpacked game could not be put in place")
        }
        engines.listFiles()?.filter { it.name != folder.name }?.forEach(::deleteTree)
        return folder
    }

    companion object {
        const val MB = 1024L * 1024L
    }
}
