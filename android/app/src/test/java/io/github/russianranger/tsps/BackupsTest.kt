package io.github.russianranger.tsps

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

class BackupsTest {
    @get:Rule val folder = TemporaryFolder()
    private lateinit var thor: Backups

    private fun device(name: String, version: Int = 45, model: String = "AYN Thor", character: String = "Wayfarer") = Backups(
        files(name), JSONObject().put("version", "0.1.$version").put("build", version).put("device", model),
        { listOf(JSONObject().put("login", character).put("name", "Sir Pixel").put("level", 33)) },
        { JSONObject().put("character", character).put("password", "secret").put("heapMb", 2048) },
    )

    private fun files(name: String) = File(folder.root, name)

    private fun put(path: String, text: String) = files(path).apply { parentFile!!.mkdirs(); writeText(text) }

    private fun namesIn(zip: File) = ZipInputStream(zip.inputStream()).use { all -> generateSequence { all.nextEntry?.name }.toList() }

    @Before fun aWorld() {
        put("thor/world/saves/players.sqlite", "a database")
        put("thor/world/saves/players.sqlite-wal", "and its journal")
        put("thor/world/saves/players.sqlite-shm", "for whoever has it open")
        put("thor/world/saves/players.sqlite.pid", "123")
        put("thor/world/saves/bot-object-index.json", "{}")
        put("thor/world/saves/recovery/hero.json", "lost and found")
        put("thor/world/config/world.local.json", "old settings")
        put("thor/world/caches/osrs/main_file_cache.dat2", "215 MB")
        thor = device("thor")
    }

    @Test fun `a backup has the saves and the settings, and says whose they are`() {
        val zip = files("backup.zip")
        thor.write(zip)
        assertEquals(
            listOf("backup.json", "saves/players.sqlite", "saves/players.sqlite-wal", "saves/recovery/hero.json", "config/world.local.json"),
            namesIn(zip),
        )
        val about = device("odin", model = "AYN Odin3").open(zip.inputStream())
        assertEquals("Sir Pixel", about.getJSONArray("characters").getJSONObject(0).getString("name"))
        assertEquals("0.1.45", about.getString("version"))
        assertFalse(about.getBoolean("newer"))
        assertFalse("the page has no use for the password", about.has("settings"))
    }

    @Test fun `what the world panel changed last is in it too`() {
        val changed = put("thor/engine/abc/server/data/definitions/world.local.json", "new settings")
        changed.setLastModified(System.currentTimeMillis() + 60_000)
        thor.write(files("backup.zip"))
        assertEquals("new settings", files("thor/world/config/world.local.json").readText())
    }

    @Test fun `another device takes the world over`() {
        thor.write(files("backup.zip"))
        val odin = device("odin", model = "AYN Odin3")
        odin.open(files("backup.zip").inputStream())
        val (settings, sameModel) = odin.restore()
        assertEquals("secret", settings.getString("password"))
        assertFalse(sameModel)
        assertEquals("a database", files("odin/world/saves/players.sqlite").readText())
        assertEquals("and its journal", files("odin/world/saves/players.sqlite-wal").readText())
        assertEquals("old settings", files("odin/world/config/world.local.json").readText())
        assertEquals("there was no world here to keep", emptyList<JSONObject>(), odin.list())
        assertFalse(files("odin/world/offered").exists())
        odin.beforeStart()
        assertEquals("and no update either", emptyList<JSONObject>(), odin.list())
    }

    @Test fun `the world that was there stays as a copy, which can be brought back`() {
        thor.write(files("backup.zip"))
        put("thor/world/saves/players.sqlite", "played on")
        put("thor/world/saves/clans.json", "since then")
        put("thor/engine/abc/server/data/definitions/world.local.json", "settings of now")
        thor.open(files("backup.zip").inputStream())
        assertTrue(thor.restore().second)
        assertEquals("a database", files("thor/world/saves/players.sqlite").readText())
        assertFalse("nothing of the other world is left in it", files("thor/world/saves/clans.json").exists())
        assertFalse("the world panel's changes were to the other world", files("thor/engine/abc/server/data/definitions/world.local.json").exists())
        assertEquals("215 MB", files("thor/world/caches/osrs/main_file_cache.dat2").readText())

        val copy = thor.list().single()
        assertEquals("restore", copy.getString("reason"))
        thor.open(thor.copy(copy.getString("file")).inputStream())
        thor.restore()
        assertEquals("played on", files("thor/world/saves/players.sqlite").readText())
        assertEquals("since then", files("thor/world/saves/clans.json").readText())
        assertThrows(IOException::class.java) { thor.copy("../backup.zip") }
    }

    @Test fun `a new version keeps a copy of the world before it starts it, once`() {
        thor.beforeStart()
        assertEquals("the version that made this world did not say so", "update", thor.list().single().getString("reason"))
        thor.beforeStart()
        assertEquals(1, thor.list().size)
        device("thor", 46).beforeStart()
        assertEquals(listOf("0.1.46", "0.1.45"), thor.list().map { it.getString("version") })
        assertTrue("made by a newer version than this", thor.list().first().getBoolean("newer"))
        for (version in 47..55) { Thread.sleep(3); device("thor", version).beforeStart() }
        assertEquals("the oldest make room", listOf("0.1.55", "0.1.54", "0.1.53", "0.1.52", "0.1.51"), thor.list().map { it.getString("version") })
    }

    @Test fun `other files are turned away, and leave nothing behind`() {
        fun zip(vararg files: Pair<String, String>) = ByteArrayOutputStream().also { bytes ->
            ZipOutputStream(bytes).use { zip -> for ((name, text) in files) { zip.putNextEntry(ZipEntry(name)); zip.write(text.toByteArray()) } }
        }.toByteArray()
        val files = mapOf(
            "not a zip" to "a photo".toByteArray(),
            "another zip" to zip("game.rom" to "x"),
            "a zip that points outside" to zip("backup.json" to "{}", "saves/../../../escape" to "x"),
            "one without its description" to zip("saves/players.sqlite" to "x"),
            "one without a world" to zip("backup.json" to """{"format":1}"""),
        )
        for ((what, bytes) in files) {
            assertThrows(what, IOException::class.java) { thor.open(bytes.inputStream()) }
            assertFalse(what, files("thor/world/offered").exists())
        }
        val later = assertThrows(IOException::class.java) { thor.open(zip("backup.json" to """{"format":2}""", "saves/x" to "x").inputStream()) }
        assertEquals("This version of the app cannot read that backup", later.message)
        assertEquals("a database", files("thor/world/saves/players.sqlite").readText())
    }
}
