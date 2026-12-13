package io.github.bierdav.schmaeh

import kotlin.math.abs
import kotlin.math.floor

/**
 * CLDR plural rules. Rules are data: adding a locale means adding its rule strings below
 * (copied from CLDR's plurals.xml / ordinals.xml), not code.
 */
public object Plurals {
    private val cardinal: Map<String, Map<String, String>> = run {
        val oneIntV0 = mapOf("one" to "i = 1 and v = 0")
        val millionMany = "e = 0 and i != 0 and i % 1000000 = 0 and v = 0"
        val slavic = mapOf(
            "one" to "v = 0 and i % 10 = 1 and i % 100 != 11",
            "few" to "v = 0 and i % 10 = 2..4 and i % 100 != 12..14",
            "many" to "v = 0 and i % 10 = 0 or v = 0 and i % 10 = 5..9 or v = 0 and i % 100 = 11..14",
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
        )
    }

    private val ordinal: Map<String, Map<String, String>> = mapOf(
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
    )

    private val order = listOf("zero", "one", "two", "few", "many")
    private val compiled = HashMap<String, (Operands) -> Boolean>()

    /** Returns the CLDR plural category (`zero`, `one`, `two`, `few`, `many` or `other`) of [n] in [locale]. */
    public fun select(locale: String, n: Number, ordinal: Boolean = false): String {
        val rules = lookup(if (ordinal) this.ordinal else cardinal, locale) ?: return "other"
        val operands = Operands.of(n.toDouble())
        for (category in order) {
            val rule = rules[category] ?: continue
            if (compile(rule)(operands)) return category
        }
        return "other"
    }

    private fun lookup(table: Map<String, Map<String, String>>, locale: String): Map<String, String>? {
        val parts = locale.replace('_', '-').split('-')
        for (n in parts.size downTo 1) {
            table[parts.subList(0, n).joinToString("-")]?.let { return it }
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

    private fun compile(rule: String): (Operands) -> Boolean = compiled.getOrPut(rule) {
        val alternatives = rule.split(" or ").map { and ->
            and.split(" and ").map { relation(it.trim()) }
        }
        return@getOrPut { op -> alternatives.any { all -> all.all { it(op) } } }
    }

    private val relationRegex = Regex("^([niftvwec])\\s*(?:%\\s*(\\d+))?\\s*(!=|=)\\s*(.+)$")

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
        "de" to Symbols(',', "."), "de-CH" to Symbols('.', "’"), "de-LI" to Symbols('.', "’"),
        "nl" to Symbols(',', "."), "it" to Symbols(',', "."), "pt" to Symbols(',', "."),
        "da" to Symbols(',', "."), "id" to Symbols(',', "."), "tr" to Symbols(',', "."),
        "es" to Symbols(',', ".", minGrouping = 2), "pl" to Symbols(',', " ", minGrouping = 2),
        "pt-PT" to Symbols(',', " ", minGrouping = 2),
        "fr" to Symbols(',', " "), "ru" to Symbols(',', " "), "uk" to Symbols(',', " "),
        "cs" to Symbols(',', " "), "sk" to Symbols(',', " "), "sv" to Symbols(',', " "),
        "fi" to Symbols(',', " "), "nb" to Symbols(',', " "), "hu" to Symbols(',', " "),
        "ja" to en, "zh" to en, "ko" to en,
    )

    fun format(locale: String, value: Double): String {
        val parts = locale.replace('_', '-').split('-')
        val sym = (parts.size downTo 1).firstNotNullOfOrNull { symbols[parts.subList(0, it).joinToString("-")] } ?: en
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
