package io.github.bierdav.schmaeh

/** Thrown when a pattern is outside the portable ICU MessageFormat subset or cannot be formatted. */
public class IcuException(message: String) : IllegalArgumentException(message)

internal sealed class IcuNode {
    data class Literal(val text: String) : IcuNode()
    data class Argument(val name: String) : IcuNode()
    data object Pound : IcuNode()
    data class Select(val name: String, val options: Map<String, List<IcuNode>>) : IcuNode()
    data class Plural(
        val name: String,
        val ordinal: Boolean,
        val offset: Long,
        val options: Map<String, List<IcuNode>>,
    ) : IcuNode()
}

/**
 * The portable ICU MessageFormat 1 subset shared with the JS client: plain arguments, `select`,
 * cardinal `plural`, `selectordinal`, `#`, exact `=N` matches and apostrophe quoting (formatjs rules).
 */
public object Icu {
    internal const val MAX_LENGTH: Int = 16384
    private const val MAX_DEPTH = 12
    private val argName = Regex("^[A-Za-z_][A-Za-z0-9_]*$")
    private val selectKey = Regex("^[A-Za-z0-9_-]+$")
    private val pluralKey = Regex("^(zero|one|two|few|many|other|=-?(0|[1-9][0-9]*))$")
    private val forbidden = setOf("__proto__", "prototype", "constructor")
    private const val MAX_SAFE = 9007199254740991L

    internal data class Shape(val used: String, val branches: String)

    /** Mirrors `inspectIcu` in packages/client/src/icu.ts. */
    internal fun inspect(pattern: String, args: List<IcuArg>): Shape {
        if (pattern.length > MAX_LENGTH) throw IcuException("ICU message is too long")
        val declared = HashMap<String, ArgType>()
        for (arg in args) {
            if (!argName.matches(arg.name) || arg.name in forbidden) throw IcuException("Invalid ICU argument name")
            if (declared.put(arg.name, arg.type) != null) throw IcuException("Duplicate ICU argument")
        }
        val used = HashSet<String>()
        val branches = HashSet<String>()
        fun walk(nodes: List<IcuNode>, depth: Int) {
            if (depth > MAX_DEPTH) throw IcuException("ICU message is nested too deeply")
            for (node in nodes) {
                val name = when (node) {
                    is IcuNode.Literal, IcuNode.Pound -> continue
                    is IcuNode.Argument -> node.name
                    is IcuNode.Select -> node.name
                    is IcuNode.Plural -> node.name
                }
                val type = declared[name] ?: throw IcuException("Undeclared ICU argument")
                used += name
                when (node) {
                    is IcuNode.Select -> {
                        if (type != ArgType.String) throw IcuException("ICU select argument must be a string")
                        branches += "$name:select"
                        for ((key, value) in node.options) {
                            if (!selectKey.matches(key) || key in forbidden) throw IcuException("Invalid ICU select key")
                            if (key != "other") branches += "$name:select:$key"
                            walk(value, depth + 1)
                        }
                    }
                    is IcuNode.Plural -> {
                        if (type != ArgType.Number) throw IcuException("ICU plural argument must be a number")
                        if (node.offset != 0L) throw IcuException("ICU plural offsets are not supported")
                        val kind = if (node.ordinal) "ordinal" else "cardinal"
                        branches += "$name:$kind"
                        for ((key, value) in node.options) {
                            if (!pluralKey.matches(key)) throw IcuException("Invalid ICU plural key")
                            if (key.startsWith("=")) {
                                val n = key.substring(1).toLongOrNull()
                                if (n == null || n > MAX_SAFE || n < -MAX_SAFE) throw IcuException("Invalid ICU plural key")
                                branches += "$name:$kind:$key"
                            }
                            walk(value, depth + 1)
                        }
                    }
                    else -> Unit
                }
            }
        }
        walk(parse(pattern), 0)
        return Shape(used.sorted().joinToString(","), branches.sorted().joinToString(","))
    }

    /**
     * Formats [pattern] for [locale] (a BCP 47 tag). Numbers are `Int`, `Long`, `Double` and so on;
     * every other value is rendered with `toString()`. Throws [IcuException] on any error.
     */
    public fun format(pattern: String, locale: String, args: Map<String, Any?>): String {
        val out = StringBuilder()
        render(parse(pattern), locale, args, null, out)
        return out.toString()
    }

    private fun render(nodes: List<IcuNode>, locale: String, args: Map<String, Any?>, pound: Double?, out: StringBuilder) {
        for (node in nodes) when (node) {
            is IcuNode.Literal -> out.append(node.text)
            IcuNode.Pound -> out.append(if (pound == null) "#" else NumberFormat.format(locale, pound))
            is IcuNode.Argument -> out.append(display(value(args, node.name)))
            is IcuNode.Select -> {
                val key = display(value(args, node.name))
                val branch = node.options[key] ?: node.options["other"] ?: throw IcuException("Missing other branch")
                render(branch, locale, args, pound, out)
            }
            is IcuNode.Plural -> {
                val raw = value(args, node.name)
                val number = (raw as? Number)?.toDouble() ?: throw IcuException("ICU plural value must be a number")
                if (!number.isFinite()) throw IcuException("ICU plural value must be finite")
                val exact = node.options.entries.firstOrNull { (key, _) ->
                    key.startsWith("=") && key.substring(1).toDoubleOrNull() == number
                }?.value
                val adjusted = number - node.offset
                val branch = exact
                    ?: node.options[Plurals.select(locale, adjusted, node.ordinal)]
                    ?: node.options["other"]
                    ?: throw IcuException("Missing other branch")
                render(branch, locale, args, adjusted, out)
            }
        }
    }

    private fun value(args: Map<String, Any?>, name: String): Any {
        if (!args.containsKey(name)) throw IcuException("Missing ICU argument value")
        return args[name] ?: throw IcuException("Missing ICU argument value")
    }

    /** Matches JavaScript's `String(value)` for the common cases. */
    internal fun display(value: Any): String = when (value) {
        is Double -> jsNumber(value)
        is Float -> jsNumber(value.toDouble())
        else -> value.toString()
    }

    private fun jsNumber(value: Double): String =
        if (value.isFinite() && value == kotlin.math.floor(value) && kotlin.math.abs(value) < 1e21) {
            value.toLong().toString()
        } else {
            value.toString()
        }

    internal fun parse(pattern: String): List<IcuNode> = Parser(pattern).parseRoot()

    private class Parser(val s: String) {
        var i = 0

        fun parseRoot(): List<IcuNode> {
            val nodes = message(inPlural = false, nested = false)
            if (i < s.length) throw IcuException("Unexpected '}' in ICU message")
            return nodes
        }

        fun message(inPlural: Boolean, nested: Boolean): List<IcuNode> {
            val nodes = ArrayList<IcuNode>()
            val text = StringBuilder()
            fun flush() {
                if (text.isNotEmpty()) {
                    nodes += IcuNode.Literal(text.toString())
                    text.clear()
                }
            }
            while (i < s.length) {
                val c = s[i]
                when {
                    c == '}' -> {
                        if (!nested) throw IcuException("Unexpected '}' in ICU message")
                        break
                    }
                    c == '{' -> {
                        flush()
                        nodes += argument()
                    }
                    c == '#' && inPlural -> {
                        flush()
                        nodes += IcuNode.Pound
                        i++
                    }
                    c == '<' && i + 1 < s.length && (s[i + 1].isLetter() || s[i + 1] == '/') ->
                        throw IcuException("Unsupported ICU format")
                    c == '\'' -> quote(inPlural, text)
                    else -> {
                        text.append(c)
                        i++
                    }
                }
            }
            flush()
            return nodes
        }

        private fun quote(inPlural: Boolean, text: StringBuilder) {
            val next = s.getOrNull(i + 1)
            when {
                next == '\'' -> {
                    text.append('\'')
                    i += 2
                }
                next == '{' || next == '}' || next == '<' || next == '>' || (next == '#' && inPlural) -> {
                    i++
                    while (i < s.length) {
                        if (s[i] == '\'') {
                            if (s.getOrNull(i + 1) == '\'') {
                                text.append('\'')
                                i += 2
                            } else {
                                i++
                                return
                            }
                        } else {
                            text.append(s[i])
                            i++
                        }
                    }
                }
                else -> {
                    text.append('\'')
                    i++
                }
            }
        }

        private fun ws() {
            while (i < s.length && s[i].isWhitespace()) i++
        }

        private fun word(): String {
            val start = i
            while (i < s.length && !s[i].isWhitespace() && s[i] !in "{},:#'<>") i++
            return s.substring(start, i)
        }

        private fun expect(c: Char) {
            if (s.getOrNull(i) != c) throw IcuException("Expected '$c' in ICU message")
            i++
        }

        private fun argument(): IcuNode {
            expect('{')
            ws()
            val name = word()
            if (name.isEmpty()) throw IcuException("Empty ICU argument")
            ws()
            if (s.getOrNull(i) == '}') {
                i++
                return IcuNode.Argument(name)
            }
            expect(',')
            ws()
            val type = word()
            ws()
            return when (type) {
                "select" -> {
                    expect(',')
                    // FormatJS scopes `#` to direct plural/selectordinal options, not nested `select` clauses.
                    IcuNode.Select(name, options(plural = false, inPlural = false))
                }
                "plural", "selectordinal" -> {
                    expect(',')
                    ws()
                    var offset = 0L
                    if (s.startsWith("offset:", i)) {
                        i += "offset:".length
                        ws()
                        offset = word().toLongOrNull() ?: throw IcuException("Invalid ICU plural offset")
                    }
                    IcuNode.Plural(name, type == "selectordinal", offset, options(plural = true, inPlural = true))
                }
                else -> throw IcuException("Unsupported ICU format")
            }
        }

        private fun options(plural: Boolean, inPlural: Boolean): Map<String, List<IcuNode>> {
            val options = LinkedHashMap<String, List<IcuNode>>()
            while (true) {
                ws()
                if (s.getOrNull(i) == '}') {
                    i++
                    break
                }
                val key = if (plural && s.getOrNull(i) == '=') {
                    i++
                    "=" + word()
                } else {
                    word()
                }
                if (key.isEmpty() || key == "=") throw IcuException("Invalid ICU option key")
                ws()
                expect('{')
                val body = message(inPlural, nested = true)
                expect('}')
                if (options.put(key, body) != null) throw IcuException("Duplicate ICU option")
            }
            if ("other" !in options) throw IcuException("ICU options require an other clause")
            return options
        }
    }
}
