package io.github.russianranger.tsps

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class FilesTest {
    @get:Rule val folder = TemporaryFolder()

    private fun zip(vararg files: Pair<String, String>) = ByteArrayOutputStream().also { bytes ->
        ZipOutputStream(bytes).use { zip ->
            for ((name, text) in files) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(text.toByteArray())
                zip.closeEntry()
            }
        }
    }.toByteArray().inputStream()

    @Test fun `deleting an old engine leaves the world it links to`() {
        val saves = folder.newFolder("world", "saves")
        val hero = File(saves, "players.sqlite").apply { writeText("hero") }
        val engine = folder.newFolder("engine")
        File(engine, "server/data").mkdirs()
        File(engine, "server/dist.js").writeText("code")
        Files.createSymbolicLink(File(engine, "server/data/saves").toPath(), saves.toPath())
        deleteTree(engine)
        assertFalse(engine.exists())
        assertEquals("hero", hero.readText())
        deleteTree(engine) // gone already
    }

    @Test fun `unzips with progress`() {
        val target = folder.newFolder("target")
        var bytes = 0L
        unzip(zip("a/b.txt" to "hello", "c.txt" to "you"), target, onBytes = { bytes = it })
        assertEquals("hello", File(target, "a/b.txt").readText())
        assertEquals(8, bytes)
    }

    @Test fun `refuses files that point outside`() {
        val target = folder.newFolder("safe")
        assertThrows(IOException::class.java) { unzip(zip("../escape.txt" to "x"), target) }
        assertFalse(File(folder.root, "escape.txt").exists())
    }
}
