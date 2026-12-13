package io.github.bierdav.schmaeh

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

class FormattingTest {
    private val fixtures = File(System.getProperty("schmaeh.fixtures"))

    @Test
    fun sharedIcuFixturesMatchFormatAndCompatibility() {
        val root = Json.parseToJsonElement(File(fixtures, "icu.json").readText()).jsonObject

        for (element in root.getValue("format").jsonArray) {
            val item = element.jsonObject
            val name = item.getValue("name").jsonPrimitive.content
            val locale = item.getValue("locale").jsonPrimitive.content
            val pattern = item.getValue("pattern").jsonPrimitive.content
            val expected = item.getValue("expected").jsonPrimitive.content
            val args = item.getValue("args").jsonObject.mapValues { (_, v) ->
                val p = v as JsonPrimitive
                if (p.isString) p.content else (p.longOrNull ?: p.doubleOrNull ?: p.content)
            }
            assertEquals(expected, Icu.format(pattern, locale, args), name)
        }

        for (element in root.getValue("compatible").jsonArray) {
            val item = element.jsonObject
            val name = item.getValue("name").jsonPrimitive.content
            val entryObj = item.getValue("entry").jsonObject
            val kind = EntryKind.entries.first { it.wire == entryObj.getValue("kind").jsonPrimitive.content }
            val source = entryObj["source"]?.jsonPrimitive?.content ?: ""
            val args = entryObj["args"]?.jsonArray?.map {
                val a = it.jsonObject
                IcuArg(
                    a.getValue("name").jsonPrimitive.content,
                    ArgType.entries.first { t -> t.wire == a.getValue("type").jsonPrimitive.content },
                )
            } ?: emptyList()
            val candidate = item.getValue("candidate").jsonPrimitive.content
            val expected = item.getValue("expected").jsonPrimitive.boolean
            assertEquals(expected, compatible(CatalogEntry(kind, source, args), candidate), name)
        }
    }

    @Test
    fun sharedLocaleFallbackChainFixtures() {
        val cases = Json.parseToJsonElement(File(fixtures, "locales.json").readText()).jsonArray
        for (element in cases) {
            val item = element.jsonObject
            val input = item.getValue("input").jsonPrimitive.content
            val expected = item.getValue("chain").jsonArray.map { it.jsonPrimitive.content }
            assertEquals(expected, localeChain(input), input)
        }
        // Kotlin also normalizes Java/Android underscore locale strings.
        assertEquals(listOf("de", "de-AT"), localeChain("de_at"))
        assertEquals(emptyList(), localeChain("x-private-only"))
    }

    @Test
    fun catalogDigestMatchesServer() {
        val catalog = Catalog.parse(File(fixtures, "catalog/catalog.json").readText())
        assertEquals(File(fixtures, "catalog/catalog.sha256").readText().trim(), catalog.digest)
    }

    @Test
    fun pluralRulesAreCaseInsensitive() {
        assertEquals("one", Plurals.select("DE-at", 1))
        assertEquals("few", Plurals.select("PL-pl", 3))
        assertEquals("two", Plurals.select("EN-us", 2, ordinal = true))
    }

    @Test
    fun numberSymbolsFollowCldr() {
        // Expected values from Intl.NumberFormat on CLDR 48.
        val cases = mapOf(
            "de-AT" to 1234.0 to "1\u00a0234", "it" to 1234.0 to "1234", "it" to 12345.0 to "12.345",
            "hu" to 1234.0 to "1234", "el" to 1234.5 to "1.234,5", "ca" to 1234.0 to "1.234",
            "vi" to 1234.0 to "1.234", "no" to 1234.0 to "1\u00a0234", "et" to 1234.0 to "1234",
            "be" to 12345.0 to "12\u00a0345", "de-CH" to 1234.5 to "1'234.5", "th" to 1234.0 to "1,234",
        )
        for ((input, expected) in cases) assertEquals(expected, NumberFormat.format(input.first, input.second), input.toString())
    }

    @Test
    fun pluralRulesMatchCldrFixture() {
        // tests/fixtures/plurals.json is generated from Intl.PluralRules (CLDR 48), which the npm client uses.
        val root = Json.parseToJsonElement(File(fixtures, "plurals.json").readText()).jsonObject
        val mismatches = mutableListOf<String>()
        for ((kind, numbersKey) in listOf("cardinal" to "numbers", "ordinal" to "ordinalNumbers")) {
            val numbers = root.getValue(numbersKey).jsonArray.map { it.jsonPrimitive.content.toDouble() }
            for ((locale, categories) in root.getValue(kind).jsonObject) {
                val expected = categories.jsonPrimitive.content.split(" ")
                numbers.forEachIndexed { index, n ->
                    val actual = Plurals.select(locale, n, ordinal = kind == "ordinal")
                    if (actual != expected[index]) mismatches += "$kind $locale $n: expected ${expected[index]}, got $actual"
                }
            }
        }
        assertEquals(emptyList(), mismatches)
    }
}
