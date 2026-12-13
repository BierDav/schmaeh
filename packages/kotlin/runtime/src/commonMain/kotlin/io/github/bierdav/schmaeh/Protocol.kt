package io.github.bierdav.schmaeh

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** RFC 8785 canonical JSON, matching `canonical()` in the JS client and server. */
public fun canonicalJson(element: JsonElement): String = buildString { writeCanonical(element) }

/** Lowercase SHA-256 hex of the UTF-8 canonical JSON of [element]: the protocol's digest. */
public fun digestOf(element: JsonElement): String = Sha256.hex(canonicalJson(element))

private fun StringBuilder.writeCanonical(element: JsonElement) {
    when (element) {
        JsonNull -> append("null")
        is JsonObject -> {
            append('{')
            element.keys.sorted().forEachIndexed { index, key ->
                if (index > 0) append(',')
                writeString(key)
                append(':')
                writeCanonical(element.getValue(key))
            }
            append('}')
        }
        is JsonArray -> {
            append('[')
            element.forEachIndexed { index, item -> if (index > 0) append(','); writeCanonical(item) }
            append(']')
        }
        is JsonPrimitive -> when {
            element.isString -> writeString(element.content)
            element.content == "true" || element.content == "false" -> append(element.content)
            else -> append(canonicalNumber(element.content))
        }
    }
}

private fun canonicalNumber(text: String): String {
    val value = text.toDoubleOrNull()
    require(value != null && value.isFinite()) { "Expected a finite JSON number" }
    if (value == 0.0) return "0"
    if (value % 1.0 == 0.0 && kotlin.math.abs(value) <= 9007199254740991.0) return value.toLong().toString()
    return value.toString()
}

private fun StringBuilder.writeString(value: String) {
    require(wellFormed(value)) { "Expected JSON without unpaired surrogates" }
    append('"')
    for (char in value) {
        when (char) {
            '"' -> append("\\\"")
            '\\' -> append("\\\\")
            '\b' -> append("\\b")
            '\u000C' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (char < ' ') append("\\u").append(char.code.toString(16).padStart(4, '0')) else append(char)
        }
    }
    append('"')
}

internal fun wellFormed(value: String): Boolean {
    var i = 0
    while (i < value.length) {
        val c = value[i]
        if (c.isHighSurrogate()) {
            if (i + 1 >= value.length || !value[i + 1].isLowSurrogate()) return false
            i += 2
            continue
        }
        if (c.isLowSurrogate()) return false
        i++
    }
    return true
}

internal val slugPattern = Regex("^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
internal val hex64Pattern = Regex("^[0-9a-f]{64}$")
private val partPattern = Regex("^[A-Za-z0-9_$-]+$")
private val forbiddenParts = setOf("__proto__", "constructor", "prototype")
private val placeholderPattern = Regex("""\{\{\s*([A-Za-z0-9_]+)\s*\}\}""")

internal fun safeKey(key: String): Boolean =
    key.isNotEmpty() && key.split('.').all { partPattern.matches(it) && it !in forbiddenParts }

internal fun placeholders(value: String): List<String> =
    placeholderPattern.findAll(value).map { it.groupValues[1] }.toSet().sorted()

/** Whether [value] may replace [entry]'s source, with the same rules as the JS client. */
internal fun compatible(entry: CatalogEntry, value: String): Boolean {
    if (entry.kind == EntryKind.Local || value.isEmpty() || !wellFormed(value)) return false
    return when (entry.kind) {
        EntryKind.Icu -> compatibleIcu(entry, value)
        EntryKind.Text -> placeholders(value).isEmpty()
        EntryKind.Template -> !value.replace(placeholderPattern, "").any { it == '{' || it == '}' } &&
            placeholders(entry.source) == placeholders(value)
        EntryKind.Local -> false
    }
}

internal fun compatibleIcu(entry: CatalogEntry, value: String): Boolean = try {
    val source = Icu.inspect(entry.source, entry.args)
    val target = Icu.inspect(value, entry.args)
    source.used == target.used && source.branches == target.branches
} catch (_: IcuException) {
    false
}
