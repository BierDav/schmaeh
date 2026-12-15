@file:OptIn(ExperimentalWasmJsInterop::class)

package io.github.bierdav.schmaeh

import kotlin.js.ExperimentalWasmJsInterop
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.test.runTest

class WebStorageTest {
    @BeforeTest
    fun saveGlobal() = saveLocalStorage()

    @AfterTest
    fun restoreGlobal() = restoreLocalStorage()

    @Test
    fun readsWritesOverwritesAndRemovesNamespacedKeys() = runTest {
        installFakeLocalStorage(quotaBytes = 1_000_000)
        val storage = defaultStorage("quay")
        assertNull(storage.read("k1"))
        storage.write("k1", """{"v":1}""")
        assertEquals("""{"v":1}""", storage.read("k1"))
        assertEquals("""{"v":1}""", rawGet("quay:k1"))
        storage.write("k1", """{"v":2}""")
        assertEquals("""{"v":2}""", storage.read("k1"))

        // Another app on the same origin does not see or clobber the entry.
        val other = WebStorage("other")
        assertNull(other.read("k1"))
        other.write("k1", "x")
        assertEquals("""{"v":2}""", storage.read("k1"))

        storage.remove("k1")
        assertNull(storage.read("k1"))
        assertEquals("x", other.read("k1"))
    }

    @Test
    fun quotaErrorsAreIgnoredAndKeepThePreviousValue() = runTest {
        installFakeLocalStorage(quotaBytes = 16)
        val storage = WebStorage("quay")
        storage.write("k", "small")
        storage.write("k", "a value that does not fit into the quota")
        assertEquals("small", storage.read("k"))
    }

    @Test
    fun missingOrBlockedLocalStorageIsBestEffort() = runTest {
        removeLocalStorage()
        val missing = WebStorage("quay")
        missing.write("k", "v")
        assertNull(missing.read("k"))
        missing.remove("k")

        installThrowingLocalStorage()
        val blocked = WebStorage("quay")
        blocked.write("k", "v")
        assertNull(blocked.read("k"))
        blocked.remove("k")
    }
}

private fun saveLocalStorage(): Unit =
    js("(() => { globalThis.__schmaehSaved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'); })()")

private fun restoreLocalStorage(): Unit = js(
    """(() => {
        delete globalThis.localStorage;
        const saved = globalThis.__schmaehSaved;
        if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
        delete globalThis.__schmaehSaved;
    })()""",
)

private fun removeLocalStorage(): Unit =
    js("(() => { Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true, writable: true }); })()")

/** A Storage-like map that throws a QuotaExceededError once the stored characters exceed [quotaBytes]. */
private fun installFakeLocalStorage(quotaBytes: Int): Unit = js(
    """(() => {
        const items = new Map();
        const size = () => { let n = 0; for (const [k, v] of items) n += k.length + v.length; return n; };
        const storage = {
            getItem: (k) => items.has(k) ? items.get(k) : null,
            setItem: (k, v) => {
                const previous = items.get(k);
                items.set(k, String(v));
                if (size() > quotaBytes) {
                    if (previous === undefined) items.delete(k); else items.set(k, previous);
                    const error = new Error('quota'); error.name = 'QuotaExceededError'; throw error;
                }
            },
            removeItem: (k) => { items.delete(k); },
        };
        Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
    })()""",
)

/** Accessing localStorage throws, as in sandboxed frames or with storage blocked by the user. */
private fun installThrowingLocalStorage(): Unit = js(
    """(() => {
        Object.defineProperty(globalThis, 'localStorage', {
            get() { const e = new Error('denied'); e.name = 'SecurityError'; throw e; },
            configurable: true,
        });
    })()""",
)

private fun rawGet(key: String): String? =
    js("(() => { const v = globalThis.localStorage.getItem(key); return v == null ? null : v; })()")
