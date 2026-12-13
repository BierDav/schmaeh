package io.github.bierdav.schmaeh

import kotlin.math.abs
import kotlin.math.floor

/**
 * CLDR plural rules. Rules are data: adding a locale means adding its rule strings below
 * (copied from CLDR's plurals.xml / ordinals.xml), not code.
 */
public object Plurals {
    private val order = listOf("zero", "one", "two", "few", "many")
    private val relationRegex = Regex("^([niftvwec])\\s*(?:%\\s*(\\d+))?\\s*(!=|=)\\s*(.+)$")

    private val cardinalRules: Map<String, Map<String, String>> = run {
        val oneIntV0 = mapOf("one" to "i = 1 and v = 0")
        val millionMany = "e = 0 and i != 0 and i % 1000000 = 0 and v = 0"
        val slavic = mapOf(
            "one" to "v = 0 and i % 10 = 1 and i % 100 != 11",
            "few" to "v = 0 and i % 10 = 2..4 and i % 100 != 12..14",
            "many" to "v = 0 and i % 10 = 0 or v = 0 and i % 10 = 5..9 or v = 0 and i % 100 = 11..14",
        )
        val serboCroatian = mapOf(
            "one" to "v = 0 and i % 10 = 1 and i % 100 != 11 or f % 10 = 1 and f % 100 != 11",
            "few" to "v = 0 and i % 10 = 2..4 and i % 100 != 12..14 or f % 10 = 2..4 and f % 100 != 12..14",
        )
        val westSlavic = mapOf("one" to "i = 1 and v = 0", "few" to "i = 2..4 and v = 0", "many" to "v != 0")
        mapOf(
            "en" to oneIntV0, "de" to oneIntV0, "nl" to oneIntV0, "sv" to oneIntV0,
            "fi" to oneIntV0, "et" to oneIntV0, "ur" to oneIntV0, "sw" to oneIntV0,
            "it" to oneIntV0 + ("many" to millionMany),
            "ca" to oneIntV0 + ("many" to millionMany),
            "es" to mapOf("one" to "n = 1", "many" to millionMany),
            "fr" to mapOf("one" to "i = 0,1", "many" to millionMany),
            "pt" to mapOf("one" to "i = 0..1", "many" to millionMany),
            "pt-PT" to oneIntV0 + ("many" to millionMany),
            "da" to mapOf("one" to "n = 1 or t != 0 and i = 0,1"),
            "hu" to mapOf("one" to "n = 1"), "tr" to mapOf("one" to "n = 1"),
            "el" to mapOf("one" to "n = 1"), "nb" to mapOf("one" to "n = 1"), "no" to mapOf("one" to "n = 1"),
            "pl" to mapOf(
                "one" to "i = 1 and v = 0",
                "few" to "v = 0 and i % 10 = 2..4 and i % 100 != 12..14",
                "many" to "v = 0 and i != 1 and i % 10 = 0..1 or v = 0 and i % 10 = 5..9 or v = 0 and i % 100 = 12..14",
            ),
            "ru" to slavic, "uk" to slavic, "be" to slavic,
            "cs" to westSlavic, "sk" to westSlavic,
            "ja" to emptyMap(), "zh" to emptyMap(), "ko" to emptyMap(), "vi" to emptyMap(), "th" to emptyMap(),
            "id" to emptyMap(),
            "ar" to mapOf(
                "zero" to "n = 0", "one" to "n = 1", "two" to "n = 2",
                "few" to "n % 100 = 3..10", "many" to "n % 100 = 11..99",
            ),
            "he" to mapOf("one" to "i = 1 and v = 0 or i = 0 and v != 0", "two" to "i = 2 and v = 0"),
            "ro" to mapOf("one" to "i = 1 and v = 0", "few" to "v != 0 or n = 0 or n != 1 and n % 100 = 1..19"),
            "hr" to serboCroatian, "sr" to serboCroatian, "bs" to serboCroatian,
            "sl" to mapOf(
                "one" to "v = 0 and i % 100 = 1", "two" to "v = 0 and i % 100 = 2",
                "few" to "v = 0 and i % 100 = 3..4 or v != 0",
            ),
            "lt" to mapOf(
                "one" to "n % 10 = 1 and n % 100 != 11..19",
                "few" to "n % 10 = 2..9 and n % 100 != 11..19",
                "many" to "f != 0",
            ),
            "lv" to mapOf(
                "zero" to "n % 10 = 0 or n % 100 = 11..19 or v = 2 and f % 100 = 11..19",
                "one" to "n % 10 = 1 and n % 100 != 11 or v = 2 and f % 10 = 1 and f % 100 != 11 or v != 2 and f % 10 = 1",
            ),
        )
    }

    private val ordinalRules: Map<String, Map<String, String>> = mapOf(
        "en" to mapOf(
            "one" to "n % 10 = 1 and n % 100 != 11",
            "two" to "n % 10 = 2 and n % 100 != 12",
            "few" to "n % 10 = 3 and n % 100 != 13",
        ),
        "fr" to mapOf("one" to "n = 1"),
        "it" to mapOf("many" to "n = 11,8,80,800"),
        "ca" to mapOf("one" to "n = 1,3", "two" to "n = 2", "few" to "n = 4"),
        "sv" to mapOf("one" to "n % 10 = 1,2 and n % 100 != 11,12"),
        "hu" to mapOf("one" to "n = 1,5"),
        "uk" to mapOf("few" to "n % 10 = 3 and n % 100 != 13"),
        "be" to mapOf("few" to "n % 10 = 2,3 and n % 100 != 12,13"),
        "vi" to mapOf("one" to "n = 1"), "ro" to mapOf("one" to "n = 1"),
    )

    // Pre-compiled immutable rule tables for thread-safe lookups across all platforms.
    private val cardinal: Map<String, List<Pair<String, (Operands) -> Boolean>>> = compileTable(cardinalRules)
    private val ordinal: Map<String, List<Pair<String, (Operands) -> Boolean>>> = compileTable(ordinalRules)

    /** Returns the CLDR plural category (`zero`, `one`, `two`, `few`, `many` or `other`) of [n] in [locale]. */
    public fun select(locale: String, n: Number, ordinal: Boolean = false): String {
        val rules = lookup(if (ordinal) this.ordinal else cardinal, locale) ?: return "other"
        val operands = Operands.of(n.toDouble())
        for ((category, matcher) in rules) {
            if (matcher(operands)) return category
        }
        return "other"
    }

    private fun <T> lookup(table: Map<String, T>, locale: String): T? {
        for (tag in localeChain(locale).asReversed()) {
            table[tag]?.let { return it }
        }
        return null
    }

    internal class Operands(val n: Double, val i: Double, val v: Double, val f: Double, val t: Double) {
        operator fun get(name: Char): Double = when (name) {
            'n' -> n
            'i' -> i
            'v' -> v
            'w' -> if (t == 0.0) 0.0 else t.toLong().toString().length.toDouble()
            'f' -> f
            't' -> t
            'e', 'c' -> 0.0
            else -> throw IllegalArgumentException("Unknown plural operand $name")
        }

        companion object {
            fun of(value: Double): Operands {
                val n = abs(value)
                if (n == floor(n) || !n.isFinite()) return Operands(n, n, 0.0, 0.0, 0.0)
                val text = n.toString()
                val fraction = if ('E' in text || 'e' in text) "" else text.substringAfter('.', "")
                val trimmed = fraction.trimEnd('0')
                return Operands(
                    n,
                    floor(n),
                    fraction.length.toDouble(),
                    fraction.toDoubleOrNull() ?: 0.0,
                    trimmed.toDoubleOrNull() ?: 0.0,
                )
            }
        }
    }

    private fun compileTable(
        raw: Map<String, Map<String, String>>,
    ): Map<String, List<Pair<String, (Operands) -> Boolean>>> {
        val cache = HashMap<String, (Operands) -> Boolean>()
        return raw.mapValues { (_, rules) ->
            order.mapNotNull { category ->
                val expr = rules[category] ?: return@mapNotNull null
                category to cache.getOrPut(expr) { compile(expr) }
            }
        }
    }

    private fun compile(rule: String): (Operands) -> Boolean {
        val alternatives = rule.split(" or ").map { and ->
            and.split(" and ").map { relation(it.trim()) }
        }
        return { op -> alternatives.any { all -> all.all { it(op) } } }
    }

    private fun relation(text: String): (Operands) -> Boolean {
        val m = relationRegex.matchEntire(text) ?: throw IllegalArgumentException("Bad plural rule: $text")
        val operand = m.groupValues[1][0]
        val mod = m.groupValues[2].takeIf { it.isNotEmpty() }?.toDouble()
        val negate = m.groupValues[3] == "!="
        val ranges = m.groupValues[4].split(',').map { part ->
            val bounds = part.trim().split("..")
            bounds[0].trim().toDouble() to bounds.last().trim().toDouble()
        }
        return { op ->
            var x = op[operand]
            if (mod != null) x %= mod
            val hit = ranges.any { (lo, hi) -> x == floor(x) && x >= lo && x <= hi }
            hit != negate
        }
    }
}

/** Minimal locale-aware number formatting for `#` (grouping and decimal separators only). */
internal object NumberFormat {
    private class Symbols(val decimal: Char, val group: String, val minGrouping: Int = 1)

    private val en = Symbols('.', ",")
    private val symbols = mapOf(
        "en" to en,
        // Checked against CLDR 48 (Intl.NumberFormat in Node 24 / ICU 78).
        "de" to Symbols(',', "."), "de-AT" to Symbols(',', "\u00a0"),
        "de-CH" to Symbols('.', "'"), "de-LI" to Symbols('.', "'"),
        "nl" to Symbols(',', "."), "it" to Symbols(',', ".", minGrouping = 2), "pt" to Symbols(',', "."),
        "da" to Symbols(',', "."), "id" to Symbols(',', "."), "tr" to Symbols(',', "."),
        "el" to Symbols(',', "."), "ca" to Symbols(',', "."), "vi" to Symbols(',', "."),
        "es" to Symbols(',', ".", minGrouping = 2), "pl" to Symbols(',', "\u00a0", minGrouping = 2),
        "pt-PT" to Symbols(',', "\u00a0", minGrouping = 2),
        "fr" to Symbols(',', "\u202f"), "ru" to Symbols(',', "\u00a0"), "uk" to Symbols(',', "\u00a0"),
        "cs" to Symbols(',', "\u00a0"), "sk" to Symbols(',', "\u00a0"), "sv" to Symbols(',', "\u00a0"),
        "fi" to Symbols(',', "\u00a0"), "nb" to Symbols(',', "\u00a0"), "no" to Symbols(',', "\u00a0"),
        "hu" to Symbols(',', "\u00a0", minGrouping = 2), "et" to Symbols(',', "\u00a0", minGrouping = 2),
        "be" to Symbols(',', "\u00a0", minGrouping = 2),
        "ja" to en, "zh" to en, "ko" to en,
    )

    fun format(locale: String, value: Double): String {
        val sym = localeChain(locale).asReversed().firstNotNullOfOrNull { symbols[it] } ?: en
        val negative = value < 0
        val text = Icu.display(abs(value))
        if ('E' in text || 'e' in text || !value.isFinite()) return Icu.display(value)
        val integer = text.substringBefore('.')
        val fraction = text.substringAfter('.', "")
        val grouped = if (integer.length < 4 + (sym.minGrouping - 1)) {
            integer
        } else {
            integer.reversed().chunked(3).joinToString(sym.group.reversed()).reversed()
        }
        val body = if (fraction.isEmpty()) grouped else grouped + sym.decimal + fraction.take(3)
        return if (negative) "-$body" else body
    }
}
