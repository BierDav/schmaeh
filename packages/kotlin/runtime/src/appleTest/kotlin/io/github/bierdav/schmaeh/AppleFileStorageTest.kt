package io.github.bierdav.schmaeh

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.coroutines.test.runTest
import platform.Foundation.NSFileManager
import platform.Foundation.NSTemporaryDirectory
import platform.Foundation.NSUUID

@OptIn(ExperimentalForeignApi::class)
class AppleFileStorageTest {
    @Test
    fun readsWritesOverwritesAndRemovesFiles() = runTest {
        val dir = NSTemporaryDirectory().trimEnd('/') + "/schmaeh-apple-${NSUUID().UUIDString}"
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
            NSFileManager.defaultManager.removeItemAtPath(dir, error = null)
        }
    }
}
