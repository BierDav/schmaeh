package io.github.bierdav.schmaeh

import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.test.runTest

class FileStorageTest {
    @Test
    fun readsWritesOverwritesAndRemovesFilesAtomically() = runTest {
        val dir = Files.createTempDirectory("schmaeh-storage").toFile()
        try {
            val storage = FileStorage(dir)
            assertNull(storage.read("k1"))
            storage.write("k1", """{"v":1}""")
            assertEquals("""{"v":1}""", storage.read("k1"))
            storage.write("k1", """{"v":2}""")
            assertEquals("""{"v":2}""", storage.read("k1"))
            storage.remove("k1")
            assertNull(storage.read("k1"))
        } finally {
            dir.deleteRecursively()
        }
    }
}
