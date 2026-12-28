package io.github.russianranger.tsps

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Backups of the world: one zip file with the characters and all else the server saves, the world's settings and the
 * launcher's. The game's data is not in it; every device downloads that for itself. The app keeps some of its own, from
 * before a new version of it first starts the world and from before a restore. Those stay in the app and go with it.
 *
 * What a backup says of itself is the first file in it. The launcher's page gets that too, without the settings
 * (`Backup` in ui/src/native/types.ts).
 *
 * @param files the app's folder, with the world and the engine in it
 * @param app the `version`, the `build` and the `device` this runs on
 */
class Backups(
    files: File,
    private val app: JSONObject,
    private val characters: () -> List<JSONObject>,
    private val settings: () -> JSONObject,
) {
    private val world = File(files, "world")
    private val engines = File(files, "engine")
    private val copies = File(files, "backups")
    private val offered = File(world, "offered")
    private val versionFile = File(world, "version")

    /** Writes a backup to `file`: of the world, which must be stopped for it, or of the copy that a running one has made of itself. */
    fun write(file: File, from: File = world, reason: String? = null) {
        if (from == world) keepPanelSettings()
        val about = JSONObject(app.toString())
            .put("format", FORMAT)
            .put("madeAt", System.currentTimeMillis())
            .put("characters", JSONArray(runCatching(characters).getOrDefault(emptyList())))
            .put("settings", settings())
        if (reason != null) about.put("reason", reason)
        writeWhole(file) { partial ->
            ZipOutputStream(partial.outputStream().buffered()).use { zip ->
                zip.putNextEntry(ZipEntry(ABOUT))
                zip.write(about.toString(2).toByteArray())
                zip.closeEntry()
                for (part in PARTS) zip.addTree(File(from, part), part, ::isKept)
            }
        }
    }

    /** Unpacks a backup beside the world, where it is ready to take its place, and returns what it says of itself. */
    fun open(source: InputStream): JSONObject {
        dropOffer()
        try {
            unzip(source, offered, mayHold = { name -> name == ABOUT || PARTS.any { name.startsWith("$it/") } })
            val about = offer()
            if (about.getInt("format") <= FORMAT && File(offered, "saves").isDirectory) return forPage(about)
        } catch (error: Exception) {
            dropOffer()
            throw IOException("That file is not a backup of this app", error)
        }
        dropOffer()
        throw IOException("This version of the app cannot read that backup")
    }

    private fun offer() = JSONObject(File(offered, ABOUT).readText())

    fun dropOffer() = deleteTree(offered)

    /**
     * Puts what was opened last in the place of the world, which must be stopped. The one that was there stays as a copy.
     * Returns the backup's settings and whether they are from this model of device.
     */
    fun restore(): Pair<JSONObject, Boolean> {
        val about = offer()
        if (hasWorld()) keepCopy("restore")
        for (part in PARTS) {
            val here = File(world, part)
            val before = File(world, "$part.before")
            deleteTree(before)
            if (here.exists() && !here.renameTo(before)) throw IOException("The world on this device could not be moved out of the way")
            val there = File(offered, part)
            if (there.exists() && !there.renameTo(here)) {
                before.renameTo(here)
                throw IOException("The backup could not be put in place")
            }
            deleteTree(before)
        }
        panelSettings().forEach { it.delete() }
        versionFile.writeText(app.getString("version"))
        dropOffer()
        return about.getJSONObject("settings") to (about.optString("device") == app.getString("device"))
    }

    /** To be called before the world starts: keeps a copy of it when another version of the app had it last. */
    fun beforeStart() {
        val version = app.getString("version")
        if (hasWorld() && (!versionFile.exists() || versionFile.readText() != version)) keepCopy("update")
        world.mkdirs()
        versionFile.writeText(version)
    }

    private fun hasWorld() = File(world, "saves/${Characters.DATABASE}").exists()

    private fun keepCopy(reason: String) {
        write(File(copies, "${System.currentTimeMillis()}.zip"), reason = reason)
        files().drop(KEPT_COPIES).forEach { it.delete() }
    }

    private fun files() = copies.listFiles { file -> file.name.endsWith(".zip") }.orEmpty().sortedByDescending { it.name }

    /** What the app's own copies say of themselves, the newest first. `file` is what `copy` knows each by. */
    fun list(): List<JSONObject> = files().mapNotNull { file ->
        runCatching {
            ZipInputStream(file.inputStream().buffered()).use { zip ->
                check(zip.nextEntry?.name == ABOUT)
                forPage(JSONObject(zip.readBytes().decodeToString())).put("file", file.name)
            }
        }.getOrNull()
    }

    fun copy(name: String): File = files().find { it.name == name } ?: throw IOException("That copy is gone")

    private fun forPage(about: JSONObject) = about.apply {
        remove("settings")
        put("newer", optInt("build") > app.getInt("build"))
    }

    /** The world panel changes the engine's copy of the world's settings (runtime/lib/prepare.cjs). */
    private fun panelSettings() = engines.listFiles().orEmpty().map { File(it, "server/data/definitions/world.local.json") }.filter { it.exists() }

    /** Brings the world's own up to date with it, which a clean stop does too. */
    private fun keepPanelSettings() {
        val kept = File(world, "config/world.local.json")
        val newest = panelSettings().maxByOrNull { it.lastModified() } ?: return
        if (newest.lastModified() > kept.lastModified()) writeWhole(kept) { newest.copyTo(it, overwrite = true) }
    }

    companion object {
        private const val FORMAT = 1
        private const val ABOUT = "backup.json"
        private const val KEPT_COPIES = 5
        private val PARTS = listOf("saves", "config")

        /** Left out: what the server makes again by itself, and what only counts while it runs. */
        private fun isKept(name: String) = name != "bot-object-index.json" && !name.endsWith(".pid") && !name.endsWith(".tmp") && !name.endsWith("-shm")
    }
}
