package io.github.bierdav.schmaeh.gradle

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse

class StringsXmlTest {
    private val fixtures = File(System.getProperty("schmaeh.fixtures"), "catalog")

    @Test
    fun convertsStringsXmlToTheServerDigest() {
        val entries = StringsXml.read(listOf(File(fixtures, "strings.xml")))
        val json = CatalogJson.of("en", entries)
        // catalog.sha256 is produced by the server's sha(canonical(readCatalog(...))) in tests/kotlin-fixtures.test.ts.
        assertEquals(File(fixtures, "catalog.sha256").readText().trim(), CatalogJson.digest(json))
        assertFalse("internal" in entries)
    }

    @Test
    fun escapesIcuSyntaxOnlyWhereNeeded() {
        // Compose substitutes only `%n$s` / `%n$d`; `%%` and bare `%s` are literal text.
        assertEquals(Entry("text", "50%% off {now}"), StringsXml.string("50%% off {now}"))
        assertEquals(Entry("text", "printf %s"), StringsXml.string("printf %s"))
        assertEquals("It''s '{'%%'}' {arg1}", StringsXml.string("It's {%%} %1\$s").source)
        // Runs of syntax characters are quoted together: `'{''}'` would render `{'}`.
        assertEquals("'{}' {arg1}", StringsXml.string("{} %1\$s").source)
        assertEquals("'''{' {arg1} '{'''", StringsXml.string("'{ %1\$s {'").source)
        assertEquals("'{''}' {arg1}", StringsXml.string("{'} %1\$s").source)
        // Compose parses the index as an integer: %01$s is argument 1.
        assertEquals(Entry("icu", "{arg1}", listOf("arg1" to "string")), StringsXml.string("%01\$s"))
        assertEquals("Press '<'Enter> to save {arg1}", StringsXml.string("Press <Enter> to save %1\$s").source)
    }

    @Test
    fun unescapesAndroidStringEscapes() {
        assertEquals("Line 1\n\tIt's \"ok\" \\ A", StringsXml.unescape("""Line 1\n\tIt\'s \"ok\" \\ \u0041"""))
    }

    @Test
    fun rejectsPluralsWithoutOtherItem() {
        val xml = File.createTempFile("bad-plurals", ".xml")
        try {
            xml.writeText(
                """
                |<resources>
                |  <plurals name="items"><item quantity="one">One</item></plurals>
                |</resources>
                """.trimMargin(),
            )
            assertFailsWith<IllegalArgumentException> { StringsXml.read(listOf(xml)) }
        } finally {
            xml.delete()
        }
    }

    @Test
    fun chunksNeverSplitSurrogatePairs() {
        val text = "ab\uD83D\uDE00cd"
        val chunks = codePointChunks(text, 3)
        assertEquals(listOf("ab", "\uD83D\uDE00c", "d"), chunks)
        assertEquals(text, chunks.joinToString(""))
    }
}
