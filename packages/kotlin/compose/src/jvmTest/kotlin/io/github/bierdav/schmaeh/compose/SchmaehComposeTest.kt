package io.github.bierdav.schmaeh.compose

import androidx.compose.runtime.AbstractApplier
import androidx.compose.runtime.BroadcastFrameClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Composition
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Recomposer
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalProvidableLocaleList
import androidx.compose.ui.text.intl.LocaleList
import androidx.compose.ui.unit.Density
import io.github.bierdav.schmaeh.ArgType
import io.github.bierdav.schmaeh.Catalog
import io.github.bierdav.schmaeh.CatalogEntry
import io.github.bierdav.schmaeh.EntryKind
import io.github.bierdav.schmaeh.IcuArg
import io.github.bierdav.schmaeh.SchmaehClient
import io.github.bierdav.schmaeh.SchmaehConfig
import io.github.bierdav.schmaeh.canonicalJson
import io.github.bierdav.schmaeh.digestOf
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.MockRequestHandler
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpStatusCode
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.jetbrains.compose.resources.ExperimentalResourceApi
import org.jetbrains.compose.resources.InternalResourceApi
import org.jetbrains.compose.resources.PluralStringResource
import org.jetbrains.compose.resources.ResourceItem
import org.jetbrains.compose.resources.ResourceReader
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.LocalResourceReader

@OptIn(ExperimentalCoroutinesApi::class, InternalResourceApi::class, ExperimentalResourceApi::class)
class SchmaehComposeTest {
    private object NoOpApplier : AbstractApplier<Unit>(Unit) {
        override fun insertTopDown(index: Int, instance: Unit) = Unit
        override fun insertBottomUp(index: Int, instance: Unit) = Unit
        override fun remove(index: Int, count: Int) = Unit
        override fun move(from: Int, to: Int, count: Int) = Unit
        override fun onClear() = Unit
    }

    private class FakeResources {
        private val files = LinkedHashMap<String, ByteArray>()

        fun string(key: String, value: String): StringResource {
            val encoded = Base64.getEncoder().encodeToString(value.toByteArray(Charsets.UTF_8))
            val bytes = "string|$key|$encoded".toByteArray(Charsets.UTF_8)
            val path = "compose-test/string/$key.cvr"
            files[path] = bytes
            return StringResource("string:$key", key, setOf(ResourceItem(emptySet(), path, 0L, bytes.size.toLong())))
        }

        fun plural(key: String, forms: Map<String, String>): PluralStringResource {
            val encoded = forms.entries.joinToString(",") { (form, value) ->
                "$form:${Base64.getEncoder().encodeToString(value.toByteArray(Charsets.UTF_8))}"
            }
            val bytes = "plurals|$key|$encoded".toByteArray(Charsets.UTF_8)
            val path = "compose-test/plurals/$key.cvr"
            files[path] = bytes
            return PluralStringResource("plurals:$key", key, setOf(ResourceItem(emptySet(), path, 0L, bytes.size.toLong())))
        }

        val reader: ResourceReader = object : ResourceReader {
            override suspend fun read(path: String): ByteArray = files.getValue(path)
            override suspend fun readPart(path: String, offset: Long, size: Long): ByteArray =
                files.getValue(path).copyOfRange(offset.toInt(), (offset + size).toInt())
            override fun getUri(path: String): String = "memory://$path"
        }
    }

    private fun bundleJson(catalog: Catalog, locale: String, messages: Map<String, String>): Pair<String, String> {
        val obj = JsonObject(
            mapOf(
                "v" to JsonPrimitive(1),
                "catalog" to JsonPrimitive(catalog.digest),
                "locale" to JsonPrimitive(locale),
                "messages" to JsonObject(messages.mapValues { JsonPrimitive(it.value) }),
            ),
        )
        return digestOf(obj) to canonicalJson(obj)
    }

    private fun releaseJson(catalog: Catalog, bundles: Map<String, String>): String = canonicalJson(
        JsonObject(
            mapOf(
                "v" to JsonPrimitive(1),
                "catalog" to JsonPrimitive(catalog.digest),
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

    private suspend fun TestScope.withComposition(
        resources: FakeResources,
        content: @Composable () -> Unit,
        block: suspend (pump: () -> Unit) -> Unit,
    ) {
        val frameClock = BroadcastFrameClock()
        val recomposer = Recomposer(coroutineContext + frameClock)
        val runner = launch(frameClock) { recomposer.runRecomposeAndApplyChanges() }
        val composition = Composition(NoOpApplier, recomposer)
        var frameNanos = 1L
        val pump = {
            repeat(5) {
                Snapshot.sendApplyNotifications()
                runCurrent()
                frameClock.sendFrame(frameNanos++)
                runCurrent()
            }
        }
        try {
            composition.setContent {
                CompositionLocalProvider(
                    LocalResourceReader provides resources.reader,
                    // The resource environment reads these; without a window they have no owner to come from.
                    LocalDensity provides Density(1f),
                    LocalProvidableLocaleList provides LocaleList("en"),
                    content = content,
                )
            }
            pump()
            block(pump)
        } finally {
            composition.dispose()
            recomposer.cancel()
            runner.cancel()
        }
    }

    @Test
    fun rendersFallbackImmediatelyThenRecomposesOnBundleAndLocaleSwitch() = runTest {
        val resources = FakeResources()
        val titleRes = resources.string("title", "Files")
        val helloRes = resources.string("hello", "Hello, %1\$s")
        val itemsRes = resources.plural("items", mapOf("one" to "%1\$d item", "other" to "%1\$d items"))
        val untranslatedRes = resources.string("local_only", "Local only")

        val catalog = Catalog(
            sourceLocale = "en",
            entries = mapOf(
                "title" to CatalogEntry(EntryKind.Text, "Files"),
                "hello" to CatalogEntry(EntryKind.Icu, "Hello, {arg1}", listOf(IcuArg("arg1", ArgType.String))),
                "items" to CatalogEntry(
                    EntryKind.Icu,
                    "{quantity, plural, one {{arg1} item} other {{arg1} items}}",
                    listOf(IcuArg("quantity", ArgType.Number), IcuArg("arg1", ArgType.Number)),
                ),
            ),
        )
        val (deDigest, deBody) = bundleJson(
            catalog,
            "de",
            mapOf(
                "title" to "Dateien",
                "hello" to "Hallo, {arg1}",
                "items" to "{quantity, plural, one {{arg1} Datei} other {{arg1} Dateien}}",
            ),
        )
        val (deAtDigest, deAtBody) = bundleJson(
            catalog,
            "de-AT",
            mapOf("hello" to "Servus, {arg1}"),
        )
        val release = releaseJson(catalog, mapOf("de" to deDigest, "de-AT" to deAtDigest))
        val gate = CompletableDeferred<Unit>()

        val client = SchmaehClient(
            SchmaehConfig("https://translations.example.test", "pilot", "stable", catalog),
            mockHttp { req ->
                gate.await()
                when {
                    req.url.encodedPath.endsWith("/release.json") -> respond(release, HttpStatusCode.OK)
                    req.url.encodedPath.endsWith("/locales/de/$deDigest.json") -> respond(deBody, HttpStatusCode.OK)
                    req.url.encodedPath.endsWith("/locales/de-AT/$deAtDigest.json") -> respond(deAtBody, HttpStatusCode.OK)
                    else -> respond("", HttpStatusCode.NotFound)
                }
            },
        )

        val locale = mutableStateOf("de")
        var rendered = emptyList<String>()

        withComposition(
            resources,
            content = {
                SchmaehProvider(client = client, locale = locale.value) {
                    rendered = listOf(
                        schmaehString(titleRes),
                        schmaehString(helloRes, "Ada"),
                        schmaehPluralString(itemsRes, 1, 1),
                        schmaehPluralString(itemsRes, 3, 3),
                        schmaehString(untranslatedRes),
                    )
                }
            },
        ) { pump ->
            // Before the network responds, compiled Compose resources render immediately.
            assertEquals(listOf("Files", "Hello, Ada", "1 item", "3 items", "Local only"), rendered)

            // Once the bundle arrives, the tree recomposes automatically.
            gate.complete(Unit)
            pump()
            assertEquals(listOf("Dateien", "Hallo, Ada", "1 Datei", "3 Dateien", "Local only"), rendered)

            // Switching locale overlays de-AT over de.
            locale.value = "de-AT"
            pump()
            assertEquals(listOf("Dateien", "Servus, Ada", "1 Datei", "3 Dateien", "Local only"), rendered)
        }
    }

    @Test
    fun supportsKeyPrefixAndFallsBackOutsideProviderOrOnFormatError() = runTest {
        val resources = FakeResources()
        val titleRes = resources.string("prefixed_title", "Files")
        val countRes = resources.string("prefixed_count", "Count: %1\$s")
        val itemsRes = resources.plural("prefixed_items", mapOf("one" to "%1\$d item", "other" to "%1\$d items"))

        val catalog = Catalog(
            sourceLocale = "en",
            entries = mapOf(
                "app.prefixed_title" to CatalogEntry(EntryKind.Text, "Files"),
                "app.prefixed_count" to CatalogEntry(
                    EntryKind.Icu,
                    "Count: {arg1}",
                    listOf(IcuArg("arg1", ArgType.Number)),
                ),
            ),
        )
        val (deDigest, deBody) = bundleJson(
            catalog,
            "de",
            mapOf(
                "app.prefixed_title" to "Dateien",
                "app.prefixed_count" to "Anzahl: {arg1}",
            ),
        )
        val release = releaseJson(catalog, mapOf("de" to deDigest))

        val client = SchmaehClient(
            SchmaehConfig("https://translations.example.test", "pilot", "stable", catalog),
            mockHttp { req ->
                when {
                    req.url.encodedPath.endsWith("/release.json") -> respond(release, HttpStatusCode.OK)
                    req.url.encodedPath.endsWith("/locales/de/$deDigest.json") -> respond(deBody, HttpStatusCode.OK)
                    else -> respond("", HttpStatusCode.NotFound)
                }
            },
        )

        var outside = emptyList<String>()
        var inside = emptyList<String>()

        withComposition(
            resources,
            content = {
                outside = listOf(
                    schmaehString(titleRes),
                    schmaehPluralString(itemsRes, 2, 2),
                )
                SchmaehProvider(client = client, locale = "de", keyPrefix = "app.") {
                    inside = listOf(
                        schmaehString(titleRes),
                        schmaehString(countRes, 42),
                        // Non-finite numeric argument fails ICU formatting -> falls back to Compose resource.
                        schmaehString(countRes, Double.NaN),
                    )
                }
            },
        ) {
            assertEquals(listOf("Files", "2 items"), outside)
            assertEquals(listOf("Dateien", "Anzahl: 42", "Count: NaN"), inside)
        }
    }
}
