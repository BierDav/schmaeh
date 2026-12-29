package io.github.bierdav.schmaeh

/**
 * Where verified releases and bundles are kept for offline use. Reads can overlap with a write or
 * removal of another key.
 */
public interface SchmaehStorage {
    public suspend fun read(key: String): String?
    public suspend fun write(key: String, value: String)
    public suspend fun remove(key: String)
}

/** Keeps everything in memory; nothing survives a restart. */
public class MemoryStorage : SchmaehStorage {
    private val values = HashMap<String, String>()
    override suspend fun read(key: String): String? = values[key]
    override suspend fun write(key: String, value: String) { values[key] = value }
    override suspend fun remove(key: String) { values.remove(key) }
}

internal fun storageFileName(key: String): String = Sha256.hex(key) + ".json"
