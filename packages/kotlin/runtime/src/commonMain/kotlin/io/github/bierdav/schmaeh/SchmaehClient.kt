package io.github.bierdav.schmaeh

import io.ktor.client.HttpClient
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.timeout
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.encodeURLPathPart
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
)

/**
 * Fetches and caches Schmäh translations for one locale at a time.
 *
 * [translations] starts with the bundled source text, then switches to cached bundles and,
 * once verified, to freshly fetched ones. Failures never throw: they keep the last good state.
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
    private val mutex = Mutex()
    private var locale: String = config.catalog.sourceLocale
    private var release: Release? = null
    private var checkedAt: TimeMark? = null

    /** The current translations; recomposes or re-renders whenever a new bundle is verified. */
    public val translations: StateFlow<Translations> = state.asStateFlow()

    /** Switches to [tag] (BCP 47) and loads its translations. */
    public suspend fun setLocale(tag: String) {
        mutex.withLock {
            locale = tag
            if (state.value.locale != tag) state.value = Translations(tag, config.catalog)
        }
        refresh()
    }

    /** Revalidates the release when it is older than [SchmaehConfig.revalidateAfter] (or always, with [force]). */
    public suspend fun refresh(force: Boolean = false): Unit = mutex.withLock {
        val tag = locale
        val fresh = !force && checkedAt?.let { it.elapsedNow() < config.revalidateAfter } == true
        if (!fresh) {
            when (val result = fetchRelease()) {
                is Fetched.Ok -> {
                    release = result.value
                    checkedAt = timeSource.markNow()
                }
                Fetched.Missing -> {
                    release = null
                    checkedAt = timeSource.markNow()
                    state.value = Translations(tag, config.catalog)
                    return@withLock
                }
                Fetched.Failed -> Unit
            }
        }
        val layers = ArrayList<Layer>()
        for (link in localeChain(tag)) {
            if (link == config.catalog.sourceLocale) continue
            loadLayer(link)?.let(layers::add)
        }
        if (layers != state.value.layers || state.value.locale != tag) {
            state.value = Translations(tag, config.catalog, layers)
        }
    }

    /** Calls [refresh] every [SchmaehConfig.revalidateAfter] until [scope] is cancelled. */
    public fun start(scope: CoroutineScope): Job = scope.launch {
        while (isActive) {
            refresh()
            delay(config.revalidateAfter)
        }
    }

    private suspend fun loadLayer(link: String): Layer? {
        val key = "schmaeh:$root:$link"
        val current = release
        val cached = storage.read(key)?.let(::parseCached)
        if (current == null) return cached?.layer // offline or not yet checked
        val digest = current.bundles[link]
        if (digest == null) {
            if (cached != null) storage.remove(key)
            return null
        }
        if (cached != null && cached.revision == digest) return cached.layer
        val fetched = fetchBundle(link, digest)
        if (fetched != null) {
            storage.write(key, buildJsonObject { put("revision", digest); put("bundle", fetched.second) }.toString())
            return fetched.first
        }
        return cached?.layer
    }

    private class Release(val bundles: Map<String, String>)
    private class Cached(val revision: String, val layer: Layer)

    private sealed class Fetched {
        class Ok(val value: Release) : Fetched()
        data object Missing : Fetched()
        data object Failed : Fetched()
    }

    private suspend fun fetchRelease(): Fetched {
        val key = "schmaeh:$root:release"
        val cached = storage.read(key)?.let { runCatching { Json.parseToJsonElement(it).jsonObject }.getOrNull() }
        val etag = cached?.get("etag")?.jsonPrimitive?.content
        val cachedBody = cached?.get("body")?.jsonPrimitive?.content
        return try {
            val response = http.get(root + "release.json") {
                timeout { requestTimeoutMillis = config.timeout.inWholeMilliseconds }
                if (etag != null && cachedBody != null) header(HttpHeaders.IfNoneMatch, etag)
            }
            when (response.status) {
                HttpStatusCode.NotModified -> cachedBody?.let(::parseRelease)?.let { Fetched.Ok(it) } ?: Fetched.Failed
                HttpStatusCode.NotFound -> {
                    storage.remove(key)
                    Fetched.Missing
                }
                HttpStatusCode.OK -> {
                    val body = response.bodyAsText()
                    val parsed = parseRelease(body) ?: return releaseFromCache(cachedBody)
                    val tag = response.headers[HttpHeaders.ETag]
                    storage.write(key, buildJsonObject {
                        put("body", body)
                        if (tag != null) put("etag", tag)
                    }.toString())
                    Fetched.Ok(parsed)
                }
                else -> releaseFromCache(cachedBody)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            releaseFromCache(cachedBody)
        }
    }

    private fun releaseFromCache(body: String?): Fetched =
        if (release == null) body?.let(::parseRelease)?.let { Fetched.Ok(it) } ?: Fetched.Failed else Fetched.Failed

    private fun parseRelease(body: String): Release? = runCatching {
        val json = Json.parseToJsonElement(body).jsonObject
        if (json["v"]?.jsonPrimitive?.intOrNull != 1) return null
        if (json["catalog"]?.jsonPrimitive?.content != config.catalog.digest) return null
        val bundles = json.getValue("bundles").jsonObject.mapValues { (_, value) ->
            val digest = (value as JsonPrimitive).content
            if (!value.isString || !hex64.matches(digest)) return null
            digest
        }
        Release(bundles)
    }.getOrNull()

    private suspend fun fetchBundle(link: String, digest: String): Pair<Layer, JsonObject>? = try {
        val response = http.get(root + "locales/" + link.encodeURLPathPart() + "/" + digest + ".json") {
            timeout { requestTimeoutMillis = config.timeout.inWholeMilliseconds }
        }
        if (response.status != HttpStatusCode.OK) {
            null
        } else {
            val json = Json.parseToJsonElement(response.bodyAsText())
            verifyBundle(json, link, digest)?.let { it to json.jsonObject }
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        null
    }

    private fun parseCached(text: String): Cached? = runCatching {
        val json = Json.parseToJsonElement(text).jsonObject
        val revision = json.getValue("revision").jsonPrimitive.content
        val bundle = json.getValue("bundle")
        val locale = bundle.jsonObject.getValue("locale").jsonPrimitive.content
        verifyBundle(bundle, locale, revision)?.let { Cached(revision, it) }
    }.getOrNull()

    /** Checks shape, catalog, locale and digest, and drops unknown keys and incompatible values. */
    private fun verifyBundle(json: JsonElement, link: String, digest: String): Layer? = runCatching {
        if (digestOf(json) != digest) return null
        val obj = json.jsonObject
        if (obj["v"]?.jsonPrimitive?.intOrNull != 1) return null
        if (obj["catalog"]?.jsonPrimitive?.content != config.catalog.digest) return null
        if (obj["locale"]?.jsonPrimitive?.content != link) return null
        val messages = HashMap<String, String>()
        for ((key, value) in obj.getValue("messages").jsonObject) {
            val primitive = value as? JsonPrimitive ?: continue
            if (!primitive.isString) continue
            val entry = config.catalog.entries[key] ?: continue
            if (compatible(entry, primitive.content)) messages[key] = primitive.content
        }
        Layer(link, messages)
    }.getOrNull()

    private companion object {
        val hex64 = Regex("^[0-9a-f]{64}$")
    }
}

/** Creates the [HttpClient] plugin setup the client needs (request timeouts). */
public fun HttpClient.forSchmaeh(): HttpClient = config { install(HttpTimeout) }
