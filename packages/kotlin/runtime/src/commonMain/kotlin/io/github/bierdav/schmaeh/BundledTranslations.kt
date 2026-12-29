package io.github.bierdav.schmaeh

/**
 * The published translations an app was built with. The Gradle plugin generates this when
 * `bundleTranslations` is set: compiled into native apps, and as one file per language on web.
 */
public class BundledTranslations(
    /** Digest of the catalog they were made for. The client ignores them for any other catalog. */
    public val catalog: String,
    /** Locale to the digest of its bundle. */
    public val locales: Map<String, String>,
    /** The bundle of one of [locales] as JSON. Called only for a language that is used. */
    internal val read: suspend (locale: String) -> String?,
)
