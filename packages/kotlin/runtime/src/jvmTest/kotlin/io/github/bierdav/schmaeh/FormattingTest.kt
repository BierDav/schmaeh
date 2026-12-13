package io.github.bierdav.schmaeh

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

class FormattingTest {
    private val fixtures = File(System.getProperty("schmaeh.fixtures"))

    @Test
    fun pluralRules() {
        assertEquals("one", Plurals.select("en", 1))
        assertEquals("other", Plurals.select("en", 1.5))
        assertEquals("one", Plurals.select("de-AT", 1))
        assertEquals("few", Plurals.select("pl", 3))
        assertEquals("many", Plurals.select("pl", 5))
        assertEquals("two", Plurals.select("en", 2, ordinal = true))
        assertEquals("few", Plurals.select("en", 23, ordinal = true))
        assertEquals("other", Plurals.select("en", 11, ordinal = true))
    }

    @Test
    fun icuSubset() {
        val plural = "{n, plural, =0 {none} one {# item} other {# items}}"
        assertEquals("none", Icu.format(plural, "en", mapOf("n" to 0)))
        assertEquals("1 item", Icu.format(plural, "en", mapOf("n" to 1)))
        assertEquals("1,000 items", Icu.format(plural, "en", mapOf("n" to 1000)))
        assertEquals("1.000 items", Icu.format(plural, "de", mapOf("n" to 1000)))
        assertEquals("She left", Icu.format("{g, select, female {She} other {They}} left", "en", mapOf("g" to "female")))
        assertEquals("3rd", Icu.format("{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}", "en", mapOf("n" to 3)))
        assertEquals("It's {literal}", Icu.format("It''s '{literal}'", "en", emptyMap()))
    }

    @Test
    fun localeFallbackChain() {
        assertEquals(setOf("de", "de-AT", "de-AT-x-wien"), localeChain("de-at-x-wien").toSet())
        assertEquals(true, localeChain("de-AT").containsAll(listOf("de", "de-AT")))
    }

    @Test
    fun catalogDigestMatchesServer() {
        val catalog = Catalog.parse(File(fixtures, "catalog/catalog.json").readText())
        assertEquals(File(fixtures, "catalog/catalog.sha256").readText().trim(), catalog.digest)
    }
}
