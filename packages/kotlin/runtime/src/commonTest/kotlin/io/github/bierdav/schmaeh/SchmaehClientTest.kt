package io.github.bierdav.schmaeh

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.MockRequestHandler
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TestTimeSource
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

@OptIn(ExperimentalCoroutinesApi::class)
class SchmaehClientTest {
    private val catalog = Catalog(
        sourceLocale = "en",
        entries = mapOf(
            "app.title" to CatalogEntry(EntryKind.Text, "Files"),
            "app.hello" to CatalogEntry(EntryKind.Text, "Hello"),
            "app.owner" to CatalogEntry(EntryKind.Template, "Owned by {{ name }}"),
            "app.items" to CatalogEntry(
                EntryKind.Icu,
                "{count, plural, =0 {none} one {# item} other {# items}}",
                listOf(IcuArg("count", ArgType.Number)),
            ),
            "app.local" to CatalogEntry(EntryKind.Local),
        ),
    )

    private fun bundleJson(locale: String, messages: Map<String, String>, catalogDigest: String = catalog.digest): Pair<String, String> {
        val obj = JsonObject(
            mapOf(
                "v" to JsonPrimitive(1),
                "catalog" to JsonPrimitive(catalogDigest),
                "locale" to JsonPrimitive(locale),
                "messages" to JsonObject(messages.mapValues { JsonPrimitive(it.value) }),
            ),
        )
        val canonical = canonicalJson(obj)
        return digestOf(obj) to canonical
    }

    private fun releaseJson(bundles: Map<String, String>, catalogDigest: String = catalog.digest): String =
        canonicalJson(
            JsonObject(
                mapOf(
                    "v" to JsonPrimitive(1),
                    "catalog" to JsonPrimitive(catalogDigest),
                    "bundles" to JsonObject(bundles.mapValues { JsonPrimitive(it.value) }),
                ),
            ),
        )

    private fun TestScope.mockHttp(handler: MockRequestHandler): HttpClient = HttpClient(MockEngine) {
        engine {
            dispatcher = StandardTestDispatcher(testScheduler)
            addHandler(handler)
        }
    }

    private fun config(
        revalidateAfter: kotlin.time.Duration = 60.seconds,
        timeout: kotlin.time.Duration = 4.seconds,
        bundled: BundledTranslations? = null,
    ) = SchmaehConfig(
            baseUrl = "https://translations.example.test/subpath/",
            project = "pilot",
            channel = "stable",
            catalog = catalog,
            revalidateAfter = revalidateAfter,
            timeout = timeout,
            bundled = bundled,
        )

    @Test
    fun configValidatesProjectChannelAndBaseUrl() {
        assertFailsWith<IllegalArgumentException> {
            SchmaehConfig("https://example.test", "Bad_Project", "stable", catalog)
        }
        assertFailsWith<IllegalArgumentException> {
            SchmaehConfig("https://example.test", "pilot", "-invalid", catalog)
        }
        assertFailsWith<IllegalArgumentException> {
            SchmaehConfig("ftp://example.test", "pilot", "stable", catalog)
        }
        assertFailsWith<IllegalArgumentException> {
            SchmaehConfig("https://user:pass@example.test", "pilot", "stable", catalog)
        }
        assertFailsWith<IllegalArgumentException> {
            SchmaehConfig("https://example.test?query=1", "pilot", "stable", catalog)
        }
    }

    @Test
    fun rendersBundledEnglishImmediatelyBeforeAnyFetch() {
        val http = HttpClient(MockEngine { error("Network should not be called on construction") })
        val client = SchmaehClient(config(), http)
        val initial = client.translations.value
        assertEquals("en", initial.locale)
        assertEquals("Files", initial.text("app.title"))
        assertEquals("Owned by Ada", initial.text("app.owner", mapOf("name" to "Ada")))
        assertEquals("1 item", initial.text("app.items", mapOf("count" to 1)))
        assertEquals("missing.key", initial.text("missing.key"))
        assertNull(initial.formatOrNull("app.title"))
    }

    @Test
    fun overlaysLocaleHierarchyDropsInvalidEntriesAndRevalidatesWithEtag() = runTest {
        val (deDigest, deBody) = bundleJson(
            "de",
            mapOf(
                "app.title" to "Dateien",
                "app.hello" to "Guten Tag",
                "app.owner" to "{{ name }} ist verantwortlich",
                "app.items" to "{count, plural, =0 {keine} one {# Eintrag} other {# Einträge}}",
                "app.local" to "Never applied",
                "unknown.key" to "Dropped",
            ),
        )
        val (deAtDigest, deAtBody) = bundleJson(
            "de-AT",
            mapOf(
                "app.hello" to "Servus",
                "app.owner" to "Broken {{ wrong }}", // incompatible placeholder -> falls back to de
                "app.items" to "{count, plural, one {# Teil} other {# Teile}}", // dropped =0 -> falls back to de
            ),
        )
        val release = releaseJson(mapOf("de" to deDigest, "de-AT" to deAtDigest))
        val etag = "\"${Sha256.hex(release)}\""
        val requests = ArrayList<Pair<String, String?>>()
        val time = TestTimeSource()

        val http = mockHttp { req ->
            val path = req.url.encodedPath
            val inm = req.headers[HttpHeaders.IfNoneMatch]
            requests += path to inm
            when {
                path.endsWith("/release.json") && inm == etag ->
                    respond("", HttpStatusCode.NotModified, headersOf(HttpHeaders.ETag, etag))
                path.endsWith("/release.json") ->
                    respond(release, HttpStatusCode.OK, headersOf(HttpHeaders.ETag, etag))
                path.endsWith("/locales/de/$deDigest.json") -> respond(deBody, HttpStatusCode.OK)
                path.endsWith("/locales/de-AT/$deAtDigest.json") -> respond(deAtBody, HttpStatusCode.OK)
                else -> respond("", HttpStatusCode.NotFound)
            }
        }
        val storage = MemoryStorage()
        val client = SchmaehClient(config(), http, storage, time)

        client.setLocale("de-AT-u-nu-latn")
        val t = client.translations.value
        assertEquals("Dateien", t.text("app.title"))
        assertEquals("Servus", t.text("app.hello"))
        assertEquals("Ada ist verantwortlich", t.text("app.owner", mapOf("name" to "Ada")))
        assertEquals("1 Eintrag", t.text("app.items", mapOf("count" to 1)))
        assertEquals("keine", t.text("app.items", mapOf("count" to 0)))
        assertNull(t.lookup("app.local"))
        assertNull(t.lookup("unknown.key"))
        assertEquals(3, requests.size)
        assertEquals("/subpath/v1/projects/pilot/channels/stable/catalogs/${catalog.digest}/release.json", requests[0].first)
        assertNull(requests[0].second)

        // Within 60 s revalidation window, refresh does not hit the network.
        time += 30.seconds
        client.refresh()
        assertEquals(3, requests.size)

        // After 60 s, revalidation sends If-None-Match and 304 skips bundle downloads. Browsers leave
        // revalidation to their HTTP cache; an unchanged release still skips bundle downloads.
        time += 31.seconds
        client.refresh()
        assertEquals(4, requests.size)
        assertEquals(if (sendsIfNoneMatch) etag else null, requests[3].second)
        assertEquals("Servus", client.translations.value.text("app.hello"))
    }

    @Test
    fun keepsVerifiedCacheOfflineAcrossRestartAndRejectsTamperedBundles() = runTest {
        val (deDigest, deBody) = bundleJson("de", mapOf("app.title" to "Dateien"))
        val release = releaseJson(mapOf("de" to deDigest))
        val storage = MemoryStorage()
        var mode = "online"
        val time = TestTimeSource()

        val handler: MockRequestHandler = { req ->
            when (mode) {
                "offline" -> throw RuntimeException("Network unavailable")
                "tampered" -> when {
                    req.url.encodedPath.endsWith("/release.json") -> respond(release, HttpStatusCode.OK)
                    else -> respond(deBody.replace("Dateien", "Tampered"), HttpStatusCode.OK)
                }
                else -> when {
                    req.url.encodedPath.endsWith("/release.json") -> respond(release, HttpStatusCode.OK)
                    req.url.encodedPath.endsWith("/locales/de/$deDigest.json") -> respond(deBody, HttpStatusCode.OK)
                    else -> respond("", HttpStatusCode.NotFound)
                }
            }
        }

        val first = SchmaehClient(config(), mockHttp(handler), storage, time)
        first.setLocale("de")
        assertEquals("Dateien", first.translations.value.text("app.title"))

        // Cold restart while offline serves the verified cached bundle without advancing checkedAt.
        mode = "offline"
        val offlineClient = SchmaehClient(config(), mockHttp(handler), storage, time)
        offlineClient.setLocale("de")
        assertEquals("Dateien", offlineClient.translations.value.text("app.title"))

        // When network returns immediately (even before 60 s), refresh retries because the offline fetch failed.
        val (deDigest2, deBody2) = bundleJson("de", mapOf("app.title" to "Akten"))
        val release2 = releaseJson(mapOf("de" to deDigest2))
        val recovery = mockHttp { req ->
            when {
                req.url.encodedPath.endsWith("/release.json") -> respond(release2, HttpStatusCode.OK)
                req.url.encodedPath.endsWith("/locales/de/$deDigest2.json") -> respond(deBody2, HttpStatusCode.OK)
                else -> respond("", HttpStatusCode.NotFound)
            }
        }
        val recovering = SchmaehClient(config(), recovery, storage, time)
        recovering.setLocale("de")
        assertEquals("Akten", recovering.translations.value.text("app.title"))

        // Fresh client with empty cache rejects tampered bundles and falls back to source.
        mode = "tampered"
        val cleanClient = SchmaehClient(config(), mockHttp(handler), MemoryStorage(), time)
        cleanClient.setLocale("de")
        assertEquals("Files", cleanClient.translations.value.text("app.title"))
    }

    @Test
    fun release404ClearsCachedTranslationsAndStaysFreshForWindow() = runTest {
        val (deDigest, deBody) = bundleJson("de", mapOf("app.title" to "Dateien"))
        val release = releaseJson(mapOf("de" to deDigest))
        val storage = MemoryStorage()
        var return404 = false
        var releaseHits = 0
        val time = TestTimeSource()

        val http = mockHttp { req ->
            when {
                req.url.encodedPath.endsWith("/release.json") -> {
                    releaseHits++
                    if (return404) respond("", HttpStatusCode.NotFound) else respond(release, HttpStatusCode.OK)
                }
                req.url.encodedPath.endsWith("/locales/de/$deDigest.json") -> respond(deBody, HttpStatusCode.OK)
                else -> respond("", HttpStatusCode.NotFound)
            }
        }
        val client = SchmaehClient(config(), http, storage, time)
        client.setLocale("de")
        assertEquals("Dateien", client.translations.value.text("app.title"))

        return404 = true
        client.refresh(force = true)
        assertEquals("Files", client.translations.value.text("app.title"))
        assertEquals(2, releaseHits)

        // Switching locales within the 60 s window must not resurrect stale cached bundles after a 404.
        client.setLocale("de-AT")
        assertEquals("Files", client.translations.value.text("app.title"))
        assertEquals(2, releaseHits)
    }

    @Test
    fun keepsCacheForMalformedPointerAndHandlesStatusesWithExpectSuccess() = runTest {
        val (deDigest, deBody) = bundleJson("de", mapOf("app.title" to "Dateien"))
        val storage = MemoryStorage()
        var release = releaseJson(mapOf("de" to deDigest))
        var releaseStatus = HttpStatusCode.OK
        val http = HttpClient(MockEngine) {
            expectSuccess = true // An app-wide setting must not turn 304/404 into exceptions.
            engine {
                dispatcher = StandardTestDispatcher(testScheduler)
                addHandler { req ->
                    when {
                        req.url.encodedPath.endsWith("/release.json") ->
                            respond(release, releaseStatus, headersOf(HttpHeaders.ETag, "\"r1\""))
                        req.url.encodedPath.endsWith("/locales/de/$deDigest.json") -> respond(deBody, HttpStatusCode.OK)
                        else -> respond("", HttpStatusCode.NotFound)
                    }
                }
            }
        }
        val client = SchmaehClient(config(), http, storage)
        client.setLocale("de")
        assertEquals("Dateien", client.translations.value.text("app.title"))

        // 304 reuses the cached release.
        releaseStatus = HttpStatusCode.NotModified
        client.refresh(force = true)
        assertEquals("Dateien", client.translations.value.text("app.title"))

        // A present but malformed pointer keeps the verified cache (npm client behaviour).
        releaseStatus = HttpStatusCode.OK
        release = releaseJson(mapOf("de" to "not-a-digest"))
        val restarted = SchmaehClient(config(), http, storage)
        restarted.setLocale("de")
        assertEquals("Dateien", restarted.translations.value.text("app.title"))

        // A malformed cached release envelope is a cache miss, not an exception.
        storage.write("schmaeh:https://translations.example.test/subpath/v1/projects/pilot/channels/stable/catalogs/${catalog.digest}/:release", """{"etag":{},"body":[]}""")
        release = releaseJson(mapOf("de" to deDigest))
        SchmaehClient(config(), http, storage).setLocale("de")

        // 404 clears translations.
        releaseStatus = HttpStatusCode.NotFound
        client.refresh(force = true)
        assertEquals("Files", client.translations.value.text("app.title"))
    }

    @Test
    fun timeoutAndStorageFailuresNeverThrowAndStartPeriodicallyRefreshes() = runTest {
        val (deDigest, deBody) = bundleJson("de", mapOf("app.title" to "Dateien"))
        val release = releaseJson(mapOf("de" to deDigest))
        var calls = 0
        val brokenStorage = object : SchmaehStorage {
            override suspend fun read(key: String): String? = error("disk read failed")
            override suspend fun write(key: String, value: String) = error("disk write failed")
            override suspend fun remove(key: String) = error("disk remove failed")
        }
        val http = mockHttp { req ->
            if (req.url.encodedPath.endsWith("/release.json")) {
                calls++
                if (calls == 1) {
                    delay(5.seconds) // exceeds timeout
                }
                respond(release, HttpStatusCode.OK)
            } else {
                respond(deBody, HttpStatusCode.OK)
            }
        }
        val client = SchmaehClient(
            config(revalidateAfter = 10.seconds, timeout = 1.seconds),
            http,
            brokenStorage,
            testScheduler.timeSource,
        )
        client.setLocale("de")
        // First fetch timed out -> still English, no exception thrown.
        assertEquals("Files", client.translations.value.text("app.title"))

        val job = client.start(this)
        runCurrent()
        assertEquals("Dateien", client.translations.value.text("app.title"))
        advanceTimeBy(10.seconds)
        runCurrent()
        assertTrue(calls >= 3)
        job.cancel()
    }

    @Test
    fun availableLocalesFollowTheReleaseAndSurviveOfflineRestarts() = runTest {
        val (deDigest, deBody) = bundleJson("de", mapOf("app.title" to "Dateien"))
        val (frDigest, _) = bundleJson("fr", mapOf("app.title" to "Fichiers"))
        var release = canonicalJson(
            JsonObject(
                mapOf(
                    "v" to JsonPrimitive(1),
                    "catalog" to JsonPrimitive(catalog.digest),
                    "bundles" to JsonObject(
                        mapOf(
                            "fr" to JsonPrimitive(frDigest),
                            "de" to JsonPrimitive(deDigest),
                            "it" to JsonPrimitive("not-a-digest"), // malformed pointer: not offered
                        ),
                    ),
                ),
            ),
        )
        var mode = "online"
        val storage = MemoryStorage()
        val time = TestTimeSource()
        val http = mockHttp { req ->
            when {
                mode == "offline" -> throw RuntimeException("Network unavailable")
                req.url.encodedPath.endsWith("/release.json") ->
                    if (mode == "missing") respond("", HttpStatusCode.NotFound) else respond(release, HttpStatusCode.OK)
                req.url.encodedPath.endsWith("/locales/de/$deDigest.json") -> respond(deBody, HttpStatusCode.OK)
                else -> respond("", HttpStatusCode.NotFound)
            }
        }

        val client = SchmaehClient(config(), http, storage, time)
        assertEquals("en", client.sourceLocale)
        assertEquals(emptySet(), client.availableLocales.value) // nothing before the first refresh
        client.setLocale("de")
        assertEquals(listOf("de", "fr"), client.availableLocales.value.toList())

        // A cold start while offline reports the cached release.
        mode = "offline"
        val offline = SchmaehClient(config(), http, storage, time)
        offline.setLocale("de")
        assertEquals(listOf("de", "fr"), offline.availableLocales.value.toList())
        assertEquals("Dateien", offline.translations.value.text("app.title"))

        // A failed revalidation keeps the last known list.
        client.refresh(force = true)
        assertEquals(listOf("de", "fr"), client.availableLocales.value.toList())

        // A new release replaces it.
        mode = "online"
        release = releaseJson(mapOf("de" to deDigest))
        client.refresh(force = true)
        assertEquals(setOf("de"), client.availableLocales.value)

        // 404: nothing is published, and the cached release is dropped for later offline starts.
        mode = "missing"
        client.refresh(force = true)
        assertEquals(emptySet(), client.availableLocales.value)
        mode = "offline"
        val afterRemoval = SchmaehClient(config(), http, storage, time)
        afterRemoval.refresh()
        assertEquals(emptySet(), afterRemoval.availableLocales.value)
    }

    @Test
    fun bundledTranslationsCoverWhatSchmaehDoesNotOffer() = runTest {
        val (builtDigest, builtBody) = bundleJson("de", mapOf("app.title" to "Dateien"))
        val (frDigest, frBody) = bundleJson("fr", mapOf("app.title" to "Fichiers"))
        val (freshDigest, freshBody) = bundleJson("de", mapOf("app.title" to "Akten"))
        val reads = ArrayList<String>()
        fun bundle(catalog: String = this@SchmaehClientTest.catalog.digest) =
            BundledTranslations(catalog, mapOf("de" to builtDigest, "fr" to frDigest)) {
                reads += it
                if (it == "de") builtBody else frBody
            }
        var release: String? = null // null: this build is unknown to Schmäh
        var offline = true
        var downloads = 0
        val http = mockHttp { req ->
            when {
                offline -> { delay(3.seconds); throw RuntimeException("Network unavailable") }
                req.url.encodedPath.endsWith("/release.json") ->
                    release?.let { respond(it, HttpStatusCode.OK) } ?: respond("", HttpStatusCode.NotFound)
                req.url.encodedPath.endsWith("/locales/de/$freshDigest.json") -> { downloads++; respond(freshBody, HttpStatusCode.OK) }
                else -> { downloads++; respond("", HttpStatusCode.NotFound) }
            }
        }
        val storage = MemoryStorage()
        suspend fun title(tag: String = "de-AT", bundled: BundledTranslations = bundle()): String {
            val client = SchmaehClient(config(bundled = bundled), http, storage, testScheduler.timeSource)
            client.setLocale(tag)
            return client.translations.value.text("app.title")
        }

        // A first start without a network is translated at once, not after the request has failed.
        val first = SchmaehClient(config(bundled = bundle()), http, storage, testScheduler.timeSource)
        assertEquals(listOf("de", "fr"), first.availableLocales.value.toList())
        val refreshing = first.start(this) // as apps do, before they know the language
        runCurrent()
        val job = launch { first.setLocale("de-AT") }
        runCurrent()
        assertEquals("Dateien", first.translations.value.text("app.title"))
        job.join()
        refreshing.cancel()
        assertEquals("Dateien", first.translations.value.text("app.title"))
        assertEquals(listOf("de"), reads) // and only that language was read

        // Schmäh does not know the build yet, or has other languages only.
        offline = false
        assertEquals("Dateien", title())
        release = releaseJson(mapOf("it" to frDigest))
        assertEquals("Dateien", title())
        first.refresh(force = true)
        assertEquals(listOf("de", "fr", "it"), first.availableLocales.value.toList())

        // What the build has is not downloaded; what was published since then is, and stays offline.
        release = releaseJson(mapOf("de" to builtDigest))
        assertEquals("Dateien", title())
        assertEquals(0, downloads)
        release = releaseJson(mapOf("de" to freshDigest))
        assertEquals("Akten", title())
        offline = true
        assertEquals("Akten", title())
        // A newer build that has the current texts is not held back by that download.
        offline = false
        release = releaseJson(mapOf("de" to builtDigest))
        assertEquals("Dateien", title())
        offline = true
        assertEquals("Dateien", title())

        // Translations made for other texts, or damaged ones, are not used.
        assertEquals("Files", title("fr", bundle("0".repeat(64))))
        assertEquals("Files", title("fr", BundledTranslations(catalog.digest, mapOf("fr" to builtDigest)) { frBody }))
        assertEquals("Fichiers", title("fr"))
    }

    @Test
    fun icuFormattingFailureFallsBackToSource() {
        val layer = Layer("de", mapOf("app.items" to "{count, plural, =0 {keine} one {# Eintrag} other {# Einträge}}"))
        val translations = Translations("de", catalog, listOf(layer))
        assertEquals("1 Eintrag", translations.text("app.items", mapOf("count" to 1)))
        // Missing or non-finite argument returns null from formatOrNull and falls back to source in text().
        assertNull(translations.formatOrNull("app.items", mapOf("count" to Double.NaN)))
        assertEquals(catalog.entries.getValue("app.items").source, translations.text("app.items", mapOf("count" to Double.NaN)))
        assertNull(translations.formatOrNull("app.items", emptyMap()))
    }
}
