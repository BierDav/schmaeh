package io.github.bierdav.schmaeh.gradle

import java.io.File
import java.security.MessageDigest
import javax.xml.parsers.DocumentBuilderFactory
import org.w3c.dom.Element

/** One v1 catalog entry: `text` or `icu` with declared arguments (name to "string" | "number"). */
data class Entry(val kind: String, val source: String, val args: List<Pair<String, String>> = emptyList())

// Compose Multiplatform substitutes only positional `%n$s` / `%n$d`; `%s` and `%%` stay literal text.
private val specifier = Regex("""%(\d+)\$([ds])""")

/**
 * Converts Compose Multiplatform `strings.xml` files into catalog entries.
 * `<string>` without format arguments becomes `text`; with `%n$s` / `%n$d` it becomes `icu` with
 * `{argN}` placeholders. `<plurals>` becomes an ICU `plural` over the number argument `quantity`.
 */
object StringsXml {
    fun read(files: Iterable<File>, keyPrefix: String = ""): Map<String, Entry> {
        val entries = sortedMapOf<String, Entry>()
        for (file in files) {
            val factory = DocumentBuilderFactory.newInstance().apply {
                isNamespaceAware = true
                setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            }
            val root = factory.newDocumentBuilder().parse(file).documentElement
            val nodes = root.childNodes
            for (i in 0 until nodes.length) {
                val node = nodes.item(i) as? Element ?: continue
                if (node.getAttribute("translatable") == "false") continue
                val rawName = node.getAttribute("name")
                require(rawName.isNotEmpty()) { "<${node.localName ?: node.tagName}> in ${file.name} is missing a name attribute" }
                val key = keyPrefix + rawName
                when (node.localName ?: node.tagName) {
                    "string" -> entries[key] = string(unescape(node.textContent))
                    "plurals" -> entries[key] = plurals(node)
                }
            }
        }
        return entries
    }

    fun string(value: String): Entry {
        val args = sortedMapOf<Int, String>()
        specifier.findAll(value).forEach { m ->
            args[m.groupValues[1].toInt()] = if (m.groupValues[2] == "d") "number" else "string"
        }
        if (args.isEmpty()) return Entry("text", value)
        return Entry("icu", icuBody(value, plural = false), args.map { (i, type) -> "arg$i" to type })
    }

    private fun plurals(node: Element): Entry {
        val args = sortedMapOf<Int, String>()
        val options = StringBuilder()
        val items = node.getElementsByTagName("item")
        val order = listOf("zero", "one", "two", "few", "many", "other")
        val byQuantity = (0 until items.length).map { items.item(it) as Element }
            .associateBy { it.getAttribute("quantity") }
        for (quantity in order) {
            val item = byQuantity[quantity] ?: continue
            val text = unescape(item.textContent)
            specifier.findAll(text).forEach { m ->
                args[m.groupValues[1].toInt()] = if (m.groupValues[2] == "d") "number" else "string"
            }
            options.append(' ').append(quantity).append(" {").append(icuBody(text, plural = true)).append('}')
        }
        require(byQuantity.containsKey("other")) { "<plurals name=\"${node.getAttribute("name")}\"> needs an \"other\" item" }
        val declared = listOf("quantity" to "number") + args.map { (i, type) -> "arg$i" to type }
        return Entry("icu", "{quantity, plural,$options}", declared)
    }

    /** Quotes ICU syntax characters, then turns `%n$x` into `{argN}`. */
    private fun icuBody(value: String, plural: Boolean): String {
        val out = StringBuilder()
        var last = 0
        for (m in specifier.findAll(value)) {
            out.append(quote(value.substring(last, m.range.first), plural))
            out.append("{arg").append(m.groupValues[1].toInt()).append('}')
            last = m.range.last + 1
        }
        out.append(quote(value.substring(last), plural))
        return out.toString()
    }

    /**
     * Quotes each run of syntax characters and apostrophes as one section (`{'}` -> `'{''}'`).
     * Apostrophes are doubled inside and outside quotes.
     */
    private fun quote(text: String, plural: Boolean): String =
        text.replace(if (plural) pluralRun else run) { match ->
            val doubled = match.value.replace("'", "''")
            if (match.value.all { it == '\'' }) doubled else "'$doubled'"
        }

    private val run = Regex("[{}<']+")
    private val pluralRun = Regex("[{}<#']+")

    /** Undoes Android resource escapes (`\'`, `\"`, `\n`, `\t`, `\\`, `\@`, `\?`, `\uXXXX`). */
    fun unescape(raw: String): String {
        val out = StringBuilder()
        var i = 0
        while (i < raw.length) {
            val c = raw[i]
            if (c == '\\' && i + 1 < raw.length) {
                val n = raw[i + 1]
                when (n) {
                    'n' -> out.append('\n')
                    't' -> out.append('\t')
                    'u' -> if (i + 5 < raw.length) {
                        out.append(raw.substring(i + 2, i + 6).toInt(16).toChar()); i += 4
                    } else out.append(n)
                    else -> out.append(n)
                }
                i += 2
                continue
            }
            out.append(c)
            i++
        }
        return out.toString()
    }
}

/** Catalog JSON, digest and RFC 8785 canonical form (string-only catalogs need no number handling). */
object CatalogJson {
    fun of(sourceLocale: String, entries: Map<String, Entry>): String = buildString {
        append("{\"entries\":{")
        entries.toSortedMap().entries.forEachIndexed { index, (key, entry) ->
            if (index > 0) append(',')
            string(key); append(':')
            append('{')
            if (entry.kind == "icu") {
                append("\"args\":[")
                entry.args.forEachIndexed { j, (name, type) ->
                    if (j > 0) append(',')
                    append("{\"name\":"); string(name); append(",\"type\":"); string(type); append('}')
                }
                append("],")
            }
            append("\"kind\":"); string(entry.kind)
            append(",\"source\":"); string(entry.source)
            append('}')
        }
        append("},\"sourceLocale\":"); string(sourceLocale)
        append(",\"v\":1}")
    }

    fun digest(canonical: String): String =
        MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray()).joinToString("") { "%02x".format(it) }

    fun StringBuilder.string(value: String) {
        append('"')
        for (char in value) when (char) {
            '"' -> append("\\\"")
            '\\' -> append("\\\\")
            '\b' -> append("\\b")
            '\u000C' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (char < ' ') append("\\u").append(char.code.toString(16).padStart(4, '0')) else append(char)
        }
        append('"')
    }
}
