@file:OptIn(ExperimentalWasmJsInterop::class)

package io.github.bierdav.schmaeh

import kotlin.coroutines.resume
import kotlin.js.ExperimentalWasmJsInterop
import kotlinx.coroutines.suspendCancellableCoroutine

/**
 * [BundledTranslations] that are served next to the app, so a browser loads only the language it shows.
 * The files are `schmaeh/<locale>.<digest>.json`, relative to the page's base URL.
 */
public fun bundledFiles(catalog: String, locales: Map<String, String>): BundledTranslations =
    BundledTranslations(catalog, locales) { locale ->
        suspendCancellableCoroutine { continuation ->
            fetchText("schmaeh/$locale.${locales[locale]}.json") { if (continuation.isActive) continuation.resume(it) }
        }
    }

private fun fetchText(path: String, done: (String?) -> Unit): Unit =
    js("{ Promise.resolve().then(() => fetch(new URL(path, globalThis.document ? document.baseURI : globalThis.location.href))).then(r => r.ok ? r.text() : null).catch(() => null).then(text => done(text)); }")
