package io.github.bierdav.schmaeh

import io.ktor.client.HttpClient
import io.ktor.client.plugins.expectSuccess
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.URLProtocol
import io.ktor.http.Url
import io.ktor.http.encodeURLPathPart
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** Where to fetch published translations, and the catalog the app was built with. */
public class SchmaehConfig(
    /** Schmäh server origin, e.g. `https://translations.example.com`. */
    public val baseUrl: String,
    public val project: String,
    public val channel: String,
    /** The catalog the app was built with; its digest selects the release. */
    public val catalog: Catalog,
    /** How long a release is used before it is revalidated (the server sends `max-age=60`). */
    public val revalidateAfter: Duration = 60.seconds,
    public val timeout: Duration = 4.seconds,
    /** Stands in for what Schmäh does not offer or cannot be asked for. */
    public val bundled: BundledTranslations? = null,
) {
    init {
        require(slugPattern.matches(project)) { "Invalid Schmäh project: $project" }
        require(slugPattern.matches(channel)) { "Invalid Schmäh channel: $channel" }
        val parsed = runCatching { Url(baseUrl) }.getOrNull()
        require(
            parsed != null &&
                (parsed.protocol == URLProtocol.HTTP || parsed.protocol == URLProtocol.HTTPS) &&
                parsed.host.isNotEmpty() &&
                parsed.user == null &&
                parsed.password == null &&
                parsed.parameters.isEmpty() &&
                parsed.fragment.isEmpty(),
        ) { "Expected an HTTP(S) base URL without credentials, query or fragment" }
    }
}

/**
 * Fetches and caches Schmäh translations for one locale at a time.
 *
 * [translations] starts with the bundled source text, then switches to cached bundles or the
 * translations the app was built with and, once verified, to freshly fetched ones. Failures never
 * throw: they keep the last good state.
 */
public class SchmaehClient(
    public val config: SchmaehConfig,
    private val http: HttpClient,
    private val storage: SchmaehStorage = MemoryStorage(),
    private val timeSource: TimeSource = TimeSource.Monotonic,
) {
    private val root: String = config.baseUrl.trimEnd('/') + "/v1/projects/" + config.project.encodeURLPathPart() +
        "/channels/" + config.channel.encodeURLPathPart() + "/catalogs/" + config.catalog.digest + "/"
    private val state = MutableStateFlow(Translations(config.catalog.sourceLocale, config.catalog))
    private val bundled = config.bundled?.takeIf { it.catalog == config.catalog.digest }
    private val bundledLayers = HashMap<String, Layer>()
    private val published = MutableStateFlow(offered(null))
    /** One refresh at a time. Taken before [mutex], which guards the state and is free while the release is fetched. */
    private val refreshing = Mutex()
    private val mutex = Mutex()
    private val memory = HashMap<String, Cached>()
    private var locale: String = config.catalog.sourceLocale
    private var release: Release? = null
    private var checkedAt: TimeMark? = null

    /** The current translations; recomposes or re-renders whenever a new bundle is verified. */
    public val translations: StateFlow<Translations> = state.asStateFlow()

    /** The locale of the bundled source strings ([Catalog.sourceLocale]); always available. */
    public val sourceLocale: String get() = config.catalog.sourceLocale

    /**
     * Locales (BCP 47, sorted) that have a published bundle for this catalog, from the last
     * validated `release.json`, and those the app was built with ([SchmaehConfig.bundled]). Only the
     * latter until the first [refresh] and when no release exists (404). Offline, it comes from the
     * release cached in storage. A language picker usually offers [sourceLocale] plus these.
     */
    public val availableLocales: StateFlow<Set<String>> = published.asStateFlow()

    /** Switches to [tag] (BCP 47) and loads its translations. */
    public suspend fun setLocale(tag: String) {
        mutex.withLock {
            locale = tag
            // Before the network, which may be slow or missing.
            if (state.value.locale != tag) state.value = Translations(tag, config.catalog, layers(tag) { localLayer(it) })
        }
        refresh()
    }

    /** Revalidates the release when it is older than [SchmaehConfig.revalidateAfter] (or always, with [force]). */
    public suspend fun refresh(force: Boolean = false): Unit = refreshing.withLock {
        val fresh = !force && checkedAt?.let { it.elapsedNow() < config.revalidateAfter } == true
        // Offer the cached release's locales right away instead of after a slow or failing fetch.
        if (release == null) storedRelease()?.let { published.value = offered(it) }
        val fetched = if (fresh) null else fetchRelease()
        mutex.withLock {
            when (fetched) {
                is Fetched.Ok -> {
                    release = fetched.value
                    checkedAt = timeSource.markNow()
                    published.value = offered(fetched.value)
                }
                Fetched.Missing -> {
                    release = Release(emptyMap())
                    checkedAt = timeSource.markNow()
                    published.value = offered(null)
                }
                // Offline before anything was fetched in this process: report the cached release.
                is Fetched.Failed -> if (release == null) fetched.cached?.let { published.value = offered(it) }
                null -> Unit
            }
            val tag = locale
            val layers = layers(tag) { loadLayer(it) }
            if (layers != state.value.layers || state.value.locale != tag) {
                state.value = Translations(tag, config.catalog, layers)
            }
        }
    }

    /** Calls [refresh] every [SchmaehConfig.revalidateAfter] until [scope] is cancelled. */
    public fun start(scope: CoroutineScope): Job = scope.launch {
        while (isActive) {
            refresh()
            delay(config.revalidateAfter)
        }
    }

    /** The locales of [release] and those the app was built with. */
    private fun offered(release: Release?): Set<String> =
        (release?.locales().orEmpty() + bundled?.locales?.keys.orEmpty()).sorted().toSet()

    private inline fun layers(tag: String, load: (link: String) -> Layer?): List<Layer> =
        localeChain(tag).filter { it != config.catalog.sourceLocale }.mapNotNull(load)

    private fun storageKey(link: String): String = "schmaeh:$root:$link"

    private suspend fun cachedBundle(link: String): Cached? =
        memory[link] ?: readStorage(storageKey(link))?.let { parseCached(it, link) }?.also { memory[link] = it }

    /** What the device already has: the last verified download, or else what the app was built with. */
    private suspend fun localLayer(link: String): Layer? {
        val withdrawn = release?.let { link !in it.bundles } == true
        return (if (withdrawn) null else cachedBundle(link)?.layer) ?: bundledLayer(link)
    }

    private suspend fun bundledLayer(link: String): Layer? {
        val digest = bundled?.locales?.get(link) ?: return null
        bundledLayers[link]?.let { return it }
        return try {
            withTimeout(config.timeout) { bundled.read(link) }
                ?.let { verifyBundle(Json.parseToJsonElement(it), link, digest) }
                ?.also { bundledLayers[link] = it }
        } catch (_: TimeoutCancellationException) {
            null
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            null
        }
    }

    private suspend fun loadLayer(link: String): Layer? {
        val key = storageKey(link)
        val current = release ?: return localLayer(link) // offline or not yet checked
        val cached = cachedBundle(link)
        if (link !in current.bundles) {
            memory.remove(link)
            if (cached != null) removeStorage(key)
            return bundledLayer(link)
        }
        // A present but malformed pointer keeps the verified cache, as in the npm client.
        val digest = current.bundles[link] ?: return localLayer(link)
        if (cached != null && cached.revision == digest) return cached.layer
        if (bundled?.locales?.get(link) == digest) bundledLayer(link)?.let {
            // An older download must not win over this build when it is offline.
            memory.remove(link)
            if (cached != null) removeStorage(key)
            return it
        }
        val fetched = fetchBundle(link, digest)
        if (fetched != null) {
            val verified = Cached(digest, fetched.first)
            memory[link] = verified
            writeStorage(key, buildJsonObject { put("revision", digest); put("bundle", fetched.second) }.toString())
            return verified.layer
        }
        return localLayer(link)
    }

    /** Locale to bundle digest; `null` marks a locale whose pointer is malformed. */
    private class Release(val bundles: Map<String, String?>) {
        /** Locales with a well-formed bundle pointer. */
        fun locales(): Set<String> = bundles.filterValues { it != null }.keys.sorted().toSet()
    }
    private class Cached(val revision: String, val layer: Layer)

    private sealed class Fetched {
        class Ok(val value: Release) : Fetched()
        data object Missing : Fetched()
        /** The fetch failed; [cached] is the last stored release, if any. */
        class Failed(val cached: Release?) : Fetched()
    }

    private suspend fun storedRelease(): Release? =
        readStorage(releaseKey)?.let { runCatching { Json.parseToJsonElement(it).jsonObject }.getOrNull() }
            ?.let { (it["body"] as? JsonPrimitive)?.takeIf { body -> body.isString }?.content }
            ?.let(::parseRelease)

    private val releaseKey: String get() = "schmaeh:$root:release"

    private suspend fun fetchRelease(): Fetched {
        val key = releaseKey
        val cached = readStorage(key)?.let { runCatching { Json.parseToJsonElement(it).jsonObject }.getOrNull() }
        val etag = (cached?.get("etag") as? JsonPrimitive)?.takeIf { it.isString }?.content
        val cachedBody = (cached?.get("body") as? JsonPrimitive)?.takeIf { it.isString }?.content
        val cachedRelease = cachedBody?.let(::parseRelease)
        return try {
            val response = withTimeout(config.timeout) {
                http.get(root + "release.json") {
                    expectSuccess = false
                    if (sendsIfNoneMatch && etag != null && cachedRelease != null) header(HttpHeaders.IfNoneMatch, etag)
                }
            }
            when (response.status) {
                HttpStatusCode.NotModified -> cachedRelease?.let { Fetched.Ok(it) } ?: Fetched.Failed(null)
                HttpStatusCode.NotFound -> {
                    removeStorage(key)
                    Fetched.Missing
                }
                HttpStatusCode.OK -> {
                    val body = response.bodyAsText()
                    val parsed = parseRelease(body) ?: return Fetched.Failed(cachedRelease)
                    val tag = response.headers[HttpHeaders.ETag]
                    writeStorage(
                        key,
                        buildJsonObject {
                            put("body", body)
                            if (tag != null) put("etag", tag)
                        }.toString(),
                    )
                    Fetched.Ok(parsed)
                }
                else -> Fetched.Failed(cachedRelease)
            }
        } catch (_: TimeoutCancellationException) {
            Fetched.Failed(cachedRelease)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            Fetched.Failed(cachedRelease)
        }
    }

    private fun parseRelease(body: String): Release? = runCatching {
        val json = Json.parseToJsonElement(body).jsonObject
        val v = json["v"]?.jsonPrimitive
        if (v == null || v.isString || v.intOrNull != 1) return null
        val catalog = json["catalog"]?.jsonPrimitive
        if (catalog == null || !catalog.isString || catalog.content != config.catalog.digest) return null
        val bundles = HashMap<String, String?>()
        for ((localeKey, value) in json.getValue("bundles").jsonObject) {
            val primitive = value as? JsonPrimitive
            bundles[localeKey] = primitive?.takeIf { it.isString && hex64Pattern.matches(it.content) }?.content
        }
        Release(bundles)
    }.getOrNull()

    private suspend fun fetchBundle(link: String, digest: String): Pair<Layer, JsonObject>? = try {
        val response = withTimeout(config.timeout) {
            http.get(root + "locales/" + link.encodeURLPathPart() + "/" + digest + ".json") { expectSuccess = false }
        }
        if (response.status != HttpStatusCode.OK) {
            null
        } else {
            val json = Json.parseToJsonElement(response.bodyAsText())
            verifyBundle(json, link, digest)?.let { it to json.jsonObject }
        }
    } catch (_: TimeoutCancellationException) {
        null
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        null
    }

    private fun parseCached(text: String, expectedLocale: String): Cached? = runCatching {
        val json = Json.parseToJsonElement(text).jsonObject
        val revPrimitive = json.getValue("revision").jsonPrimitive
        if (!revPrimitive.isString || !hex64Pattern.matches(revPrimitive.content)) return null
        val bundle = json.getValue("bundle")
        verifyBundle(bundle, expectedLocale, revPrimitive.content)?.let { Cached(revPrimitive.content, it) }
    }.getOrNull()

    /** Checks shape, catalog, locale and digest, and drops unknown keys and incompatible values. */
    private fun verifyBundle(json: JsonElement, link: String, digest: String): Layer? = runCatching {
        if (digestOf(json) != digest) return null
        val obj = json.jsonObject
        val v = obj["v"]?.jsonPrimitive
        if (v == null || v.isString || v.intOrNull != 1) return null
        val catalog = obj["catalog"]?.jsonPrimitive
        if (catalog == null || !catalog.isString || catalog.content != config.catalog.digest) return null
        val bundleLocale = obj["locale"]?.jsonPrimitive
        if (bundleLocale == null || !bundleLocale.isString || bundleLocale.content != link) return null
        val messages = HashMap<String, String>()
        for ((key, value) in obj.getValue("messages").jsonObject) {
            if (!safeKey(key)) continue
            val primitive = value as? JsonPrimitive ?: continue
            if (!primitive.isString) continue
            val entry = config.catalog.entries[key] ?: continue
            if (compatible(entry, primitive.content)) messages[key] = primitive.content
        }
        Layer(link, messages)
    }.getOrNull()

    private suspend fun readStorage(key: String): String? = try {
        storage.read(key)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        null
    }

    private suspend fun writeStorage(key: String, value: String) {
        try {
            storage.write(key, value)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            // Storage is best-effort.
        }
    }

    private suspend fun removeStorage(key: String) {
        try {
            storage.remove(key)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            // Storage is best-effort.
        }
    }
}
