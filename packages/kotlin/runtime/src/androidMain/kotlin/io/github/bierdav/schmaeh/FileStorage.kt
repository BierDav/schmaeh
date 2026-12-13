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

/** Stores translations in the app's cache directory. */
public fun defaultStorage(context: android.content.Context): SchmaehStorage =
    FileStorage(File(context.cacheDir, "schmaeh"))
