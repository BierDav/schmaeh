@file:OptIn(ExperimentalWasmJsInterop::class)

package io.github.bierdav.schmaeh

import kotlin.js.ExperimentalWasmJsInterop

/**
 * Stores each entry in the browser's `localStorage` under `<namespace>:<key>`.
 *
 * Storage is best-effort: when `localStorage` is missing or blocked (private mode, sandboxed
 * frames, Node.js) reads return `null`, and failed writes such as quota errors are ignored.
 */
public class WebStorage(private val namespace: String) : SchmaehStorage {
    init {
        require(namespace.isNotEmpty()) { "Expected a non-empty WebStorage namespace" }
    }

    private fun key(key: String): String = "$namespace:$key"

    override suspend fun read(key: String): String? = localStorageGet(key(key))
    override suspend fun write(key: String, value: String) { localStorageSet(key(key), value) }
    override suspend fun remove(key: String) { localStorageRemove(key(key)) }
}

/** Stores translations in `localStorage`, namespaced by [app]. */
public fun defaultStorage(app: String): SchmaehStorage = WebStorage(app)

// Each call resolves globalThis.localStorage again and catches inside JavaScript, so a missing or
// blocked storage (which throws on access) and quota errors never reach Kotlin.
private fun localStorageGet(key: String): String? =
    js("(() => { try { const v = globalThis.localStorage.getItem(key); return v == null ? null : String(v); } catch (e) { return null; } })()")

private fun localStorageSet(key: String, value: String): Unit =
    js("(() => { try { globalThis.localStorage.setItem(key, value); } catch (e) {} })()")

private fun localStorageRemove(key: String): Unit =
    js("(() => { try { globalThis.localStorage.removeItem(key); } catch (e) {} })()")
