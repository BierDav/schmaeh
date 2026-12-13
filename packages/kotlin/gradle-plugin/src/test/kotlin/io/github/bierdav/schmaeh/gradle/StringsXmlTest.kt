package io.github.bierdav.schmaeh.gradle

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

class StringsXmlTest {
    private val fixtures = File(System.getProperty("schmaeh.fixtures"), "catalog")

    @Test
    fun convertsStringsXmlToTheServerDigest() {
        val entries = StringsXml.read(listOf(File(fixtures, "strings.xml")))
        val json = CatalogJson.of("en", entries)
        // catalog.sha256 is produced by the server's sha(canonical(readCatalog(...))) in tests/kotlin-fixtures.test.ts.
        assertEquals(File(fixtures, "catalog.sha256").readText().trim(), CatalogJson.digest(json))
    }

    @Test
    fun escapesIcuSyntaxOnlyWhereNeeded() {
        assertEquals(Entry("text", "50% off {now}"), StringsXml.string("50%% off {now}"))
        assertEquals("It''s '{'%'}' {arg1}", StringsXml.string("It's {%%} %1\$s").source)
    }
}
