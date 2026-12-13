package io.github.bierdav.schmaeh

import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.IO
import kotlinx.coroutines.withContext
import platform.Foundation.NSCachesDirectory
import platform.Foundation.NSFileManager
import platform.Foundation.NSSearchPathForDirectoriesInDomains
import platform.Foundation.NSString
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.NSUserDomainMask
import platform.Foundation.stringWithContentsOfFile
import platform.Foundation.writeToFile

/** Stores each entry as a file in [directory] (written atomically via Foundation). */
@OptIn(ExperimentalForeignApi::class)
public class FileStorage(private val directory: String) : SchmaehStorage {
    private val dir: String = directory.trimEnd('/')
    private fun path(key: String): String = "$dir/${storageFileName(key)}"

    override suspend fun read(key: String): String? = withContext(Dispatchers.IO) {
        val target = path(key)
        if (!NSFileManager.defaultManager.fileExistsAtPath(target)) return@withContext null
        NSString.stringWithContentsOfFile(target, encoding = NSUTF8StringEncoding, error = null)
    }

    override suspend fun write(key: String, value: String): Unit = withContext(Dispatchers.IO) {
        NSFileManager.defaultManager.createDirectoryAtPath(
            dir,
            withIntermediateDirectories = true,
            attributes = null,
            error = null,
        )
        @Suppress("CAST_NEVER_SUCCEEDS")
        (value as NSString).writeToFile(
            path(key),
            atomically = true,
            encoding = NSUTF8StringEncoding,
            error = null,
        )
    }

    override suspend fun remove(key: String): Unit = withContext(Dispatchers.IO) {
        NSFileManager.defaultManager.removeItemAtPath(path(key), error = null)
    }
}

/** Stores translations in the platform's Caches directory under `<app>/schmaeh`. */
public fun defaultStorage(app: String): SchmaehStorage {
    val caches = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, true)
        .firstOrNull() as? String ?: "/tmp"
    return FileStorage("${caches.trimEnd('/')}/$app/schmaeh")
}
