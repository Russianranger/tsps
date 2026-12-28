package io.github.russianranger.tsps

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Deletes a folder without following links. An installed engine links to the world's saves, so
 * `File.deleteRecursively`, which follows them, would delete the player's characters with an old engine.
 */
fun deleteTree(folder: File) {
    val root = folder.toPath()
    if (!Files.exists(root, LinkOption.NOFOLLOW_LINKS)) return
    Files.walkFileTree(root, object : SimpleFileVisitor<Path>() {
        override fun visitFile(file: Path, attributes: BasicFileAttributes): FileVisitResult {
            Files.delete(file)
            return FileVisitResult.CONTINUE
        }

        override fun postVisitDirectory(dir: Path, error: IOException?): FileVisitResult {
            Files.delete(dir)
            return FileVisitResult.CONTINUE
        }
    })
}

/** Unpacks a zip into `target`, reporting the bytes written so far. Ends at the first file that `mayHold` says it cannot have. */
fun unzip(source: InputStream, target: File, mayHold: (String) -> Boolean = { true }, onBytes: (Long) -> Unit = {}) {
    val root = target.canonicalFile
    val buffer = ByteArray(128 * 1024)
    var written = 0L
    ZipInputStream(source.buffered(buffer.size)).use { zip ->
        while (true) {
            val entry = zip.nextEntry ?: break
            if (!mayHold(entry.name)) throw IOException("${entry.name} does not belong in it")
            val file = File(root, entry.name).canonicalFile
            if (!file.toPath().startsWith(root.toPath())) throw IOException("${entry.name} points outside its folder")
            if (entry.isDirectory) {
                file.mkdirs()
                continue
            }
            file.parentFile?.mkdirs()
            file.outputStream().use { out ->
                while (true) {
                    val count = zip.read(buffer)
                    if (count < 0) break
                    out.write(buffer, 0, count)
                    written += count
                }
            }
            onBytes(written)
        }
    }
}

/** Adds the files of `folder` to a zip, with `prefix` before their names. Links are left out. */
fun ZipOutputStream.addTree(folder: File, prefix: String, keep: (String) -> Boolean = { true }) {
    val files = folder.listFiles()?.sortedBy { it.name } ?: return
    for (file in files) {
        val name = "$prefix/${file.name}"
        when {
            Files.isSymbolicLink(file.toPath()) || !keep(file.name) -> Unit
            file.isDirectory -> addTree(file, name, keep)
            else -> {
                putNextEntry(ZipEntry(name))
                file.inputStream().use { it.copyTo(this) }
                closeEntry()
            }
        }
    }
}

/** Writes a file whole or not at all: whoever reads it meanwhile, or after a power cut, finds the old one. */
fun writeWhole(file: File, write: (File) -> Unit) {
    val partial = File(file.path + ".partial")
    file.parentFile?.mkdirs()
    write(partial)
    if (!partial.renameTo(file)) throw IOException("${file.name} could not be put in place")
}
