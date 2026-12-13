package io.github.bierdav.schmaeh

import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.IO
import kotlinx.coroutines.withContext

/** Stores each entry as a file in [directory] (written atomically through a temp file). */
public class FileStorage(private val directory: File) : SchmaehStorage {
    private fun file(key: String) = File(directory, storageFileName(key))

    override suspend fun read(key: String): String? = withContext(Dispatchers.IO) {
        file(key).takeIf { it.isFile }?.readText()
    }

    override suspend fun write(key: String, value: String): Unit = withContext(Dispatchers.IO) {
        directory.mkdirs()
        val tmp = File.createTempFile("schmaeh", ".tmp", directory)
        tmp.writeText(value)
        if (!tmp.renameTo(file(key))) {
            file(key).delete()
            tmp.renameTo(file(key))
        }
    }

    override suspend fun remove(key: String): Unit = withContext(Dispatchers.IO) {
        file(key).delete()
    }
}

/** The per-user cache directory: `~/Library/Caches/<app>` on macOS, `%LOCALAPPDATA%` on Windows, XDG elsewhere. */
public fun defaultStorage(app: String): SchmaehStorage {
    val home = System.getProperty("user.home")
    val os = System.getProperty("os.name").lowercase()
    val base = when {
        "mac" in os -> File(home, "Library/Caches")
        "win" in os -> System.getenv("LOCALAPPDATA")?.let(::File) ?: File(home, "AppData/Local")
        else -> System.getenv("XDG_CACHE_HOME")?.let(::File) ?: File(home, ".cache")
    }
    return FileStorage(File(File(base, app), "schmaeh"))
}
