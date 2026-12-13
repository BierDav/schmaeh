package io.github.bierdav.schmaeh

/** One verified bundle: the messages published for [locale]. */
public data class Layer(public val locale: String, public val messages: Map<String, String>)

/**
 * An immutable snapshot of the translations for one locale. [layers] go from least to most
 * specific; the most specific compatible value wins and the bundled source is the last resort.
 */
public class Translations(
    public val locale: String,
    public val source: Catalog,
    public val layers: List<Layer> = emptyList(),
) {
    /** The translated value of [key] and the locale it came from, or `null` when only the source applies. */
    public fun lookup(key: String): Pair<String, String>? {
        val entry = source.entries[key] ?: return null
        if (entry.kind == EntryKind.Local) return null
        for (layer in layers.asReversed()) {
            val value = layer.messages[key] ?: continue
            if (compatible(entry, value)) return value to layer.locale
        }
        return null
    }

    /** Whether [key] is in the catalog. */
    public operator fun contains(key: String): Boolean = key in source.entries

    /**
     * Renders the published translation of [key] with [args], or returns `null` when no compatible
     * translation is present or formatting it fails.
     */
    public fun formatOrNull(key: String, args: Map<String, Any?> = emptyMap()): String? {
        val entry = source.entries[key] ?: return null
        val found = lookup(key) ?: return null
        return render(entry, found.first, found.second, args)
    }

    /**
     * Renders [key] with [args]. Falls back to the source text when the translation cannot be
     * formatted, and returns [key] itself for keys that are not in the catalog.
     */
    public fun text(key: String, args: Map<String, Any?> = emptyMap()): String {
        val entry = source.entries[key] ?: return key
        formatOrNull(key, args)?.let { return it }
        return render(entry, entry.source, source.sourceLocale, args) ?: entry.source
    }

    private fun render(entry: CatalogEntry, value: String, locale: String, args: Map<String, Any?>): String? =
        when (entry.kind) {
            EntryKind.Text, EntryKind.Local -> value
            EntryKind.Template -> templatePattern.replace(value) { m ->
                args[m.groupValues[1]]?.let(Icu::display) ?: m.value
            }
            EntryKind.Icu -> try {
                for (arg in entry.args) {
                    if (arg.type == ArgType.Number) {
                        val v = args[arg.name]
                        if (v is Number && !v.toDouble().isFinite()) return null
                    }
                }
                Icu.format(value, locale, args)
            } catch (_: IcuException) {
                null
            }
        }

    private companion object {
        val templatePattern = Regex("""\{\{\s*([A-Za-z0-9_]+)\s*\}\}""")
    }
}
