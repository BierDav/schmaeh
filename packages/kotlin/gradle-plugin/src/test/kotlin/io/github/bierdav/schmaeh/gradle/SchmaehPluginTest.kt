package io.github.bierdav.schmaeh.gradle

import com.sun.net.httpserver.HttpServer
import java.io.File
import java.net.InetSocketAddress
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.gradle.testkit.runner.GradleRunner
import org.gradle.testkit.runner.TaskOutcome

class SchmaehPluginTest {
    private val fixtures = File(System.getProperty("schmaeh.fixtures"), "catalog")

    private fun setupProject(dir: File, extraBuild: String = "") {
        dir.resolve("settings.gradle.kts").writeText("""rootProject.name = "consumer"""")
        val resDir = dir.resolve("src/commonMain/composeResources/values").apply { mkdirs() }
        File(fixtures, "strings.xml").copyTo(resDir.resolve("strings.xml"), overwrite = true)
        dir.resolve("build.gradle.kts").writeText(
            """
            |plugins {
            |    id("io.github.bierdav.schmaeh")
            |}
            |schmaeh {
            |    baseUrl = "https://translations.example.test"
            |    project = "quay"
            |    packageName = "com.example.i18n"
            |}
            |$extraBuild
            """.trimMargin(),
        )
    }

    @Test
    fun generatesCatalogDigestAndKotlinConstantWithConfigurationCache() {
        val dir = Files.createTempDirectory("schmaeh-plugin-gen").toFile()
        try {
            setupProject(dir)
            val result = GradleRunner.create()
                .withProjectDir(dir)
                .withPluginClasspath()
                .withArguments("generateSchmaehCatalog", "--configuration-cache", "--stacktrace")
                .build()
            assertEquals(TaskOutcome.SUCCESS, result.task(":generateSchmaehCatalog")?.outcome)

            val expectedDigest = File(fixtures, "catalog.sha256").readText().trim()
            assertEquals(expectedDigest, dir.resolve("build/schmaeh/catalog.sha256").readText().trim())
            val catalogJson = dir.resolve("build/schmaeh/catalog.json").readText()
            assertEquals(expectedDigest, CatalogJson.digest(catalogJson))

            val generatedKt = dir.resolve("build/generated/schmaeh/kotlin/com/example/i18n/SchmaehCatalog.kt").readText()
            assertTrue("""public const val DIGEST: String = "$expectedDigest"""" in generatedKt)
            assertTrue("""public const val BASE_URL: String = "https://translations.example.test"""" in generatedKt)
            assertTrue("""public const val PROJECT: String = "quay"""" in generatedKt)
            assertTrue("""public const val CHANNEL: String = "stable"""" in generatedKt)
            assertTrue("""public const val KEY_PREFIX: String = """"" in generatedKt)

            // Second run reuses configuration cache and stays UP-TO-DATE.
            val second = GradleRunner.create()
                .withProjectDir(dir)
                .withPluginClasspath()
                .withArguments("generateSchmaehCatalog", "--configuration-cache")
                .build()
            assertEquals(TaskOutcome.UP_TO_DATE, second.task(":generateSchmaehCatalog")?.outcome)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun escapesDollarSignsInGeneratedKotlinSource() {
        val dir = Files.createTempDirectory("schmaeh-plugin-dollar").toFile()
        try {
            dir.resolve("settings.gradle.kts").writeText("""rootProject.name = "consumer"""")
            val resDir = dir.resolve("src/commonMain/composeResources/values").apply { mkdirs() }
            resDir.resolve("strings.xml").writeText(
                """
                |<resources>
                |  <string name="price">Costs ${'$'}100 for %1${'$'}s</string>
                |</resources>
                """.trimMargin(),
            )
            dir.resolve("build.gradle.kts").writeText(
                """
                |plugins { id("io.github.bierdav.schmaeh") }
                |schmaeh {
                |    baseUrl = "https://translations.example.test"
                |    project = "quay"
                |    keyPrefix = "ui."
                |}
                """.trimMargin(),
            )
            GradleRunner.create()
                .withProjectDir(dir)
                .withPluginClasspath()
                .withArguments("generateSchmaehCatalog")
                .build()
            val kt = dir.resolve("build/generated/schmaeh/kotlin/schmaeh/generated/SchmaehCatalog.kt").readText()
            assertTrue("""${'$'}{'$'}100""" in kt)
            assertTrue("""public const val KEY_PREFIX: String = "ui."""" in kt)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun uploadsCatalogWithBearerTokenAndFailsWithoutToken() {
        val dir = Files.createTempDirectory("schmaeh-plugin-upload").toFile()
        var receivedPath: String? = null
        var receivedMethod: String? = null
        var receivedAuth: String? = null
        var receivedContentType: String? = null
        var receivedBody: String? = null
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { ex ->
            receivedMethod = ex.requestMethod
            receivedPath = ex.requestURI.rawPath
            receivedAuth = ex.requestHeaders.getFirst("Authorization")
            receivedContentType = ex.requestHeaders.getFirst("Content-Type")
            receivedBody = ex.requestBody.readBytes().toString(Charsets.UTF_8)
            val response = """{"catalog":"ok"}""".toByteArray()
            ex.sendResponseHeaders(201, response.size.toLong())
            ex.responseBody.use { it.write(response) }
        }
        server.start()
        try {
            val baseUrl = "http://127.0.0.1:${server.address.port}"
            setupProject(dir, """schmaeh { baseUrl = "$baseUrl" }""")
            val commit = "0123456789abcdef0123456789abcdef01234567"

            val failResult = GradleRunner.create()
                .withProjectDir(dir)
                .withPluginClasspath()
                .withEnvironment(System.getenv().filterKeys { it != "SCHMAEH_ADMIN_TOKEN" })
                .withArguments("uploadSchmaehCatalog", "-Pschmaeh.gitCommit=$commit")
                .buildAndFail()
            assertTrue("SCHMAEH_ADMIN_TOKEN" in failResult.output)

            val okResult = GradleRunner.create()
                .withProjectDir(dir)
                .withPluginClasspath()
                .withEnvironment(System.getenv() + ("SCHMAEH_ADMIN_TOKEN" to "test-secret-token"))
                .withArguments("uploadSchmaehCatalog", "-Pschmaeh.gitCommit=$commit")
                .build()
            assertEquals(TaskOutcome.SUCCESS, okResult.task(":uploadSchmaehCatalog")?.outcome)
            assertEquals("POST", receivedMethod)
            assertEquals("/api/projects/quay/catalogs", receivedPath)
            assertEquals("Bearer test-secret-token", receivedAuth)
            assertEquals("application/json", receivedContentType)
            val expectedCatalog = dir.resolve("build/schmaeh/catalog.json").readText()
            assertEquals("""{"gitCommit":"$commit","catalog":$expectedCatalog}""", receivedBody)
        } finally {
            server.stop(0)
            dir.deleteRecursively()
        }
    }

    @Test
    fun bundlesEveryLanguageIntoNativeAppsAndOneFilePerLanguageOnWeb() {
        val dir = Files.createTempDirectory("schmaeh-plugin-bundle").toFile()
        val catalog = File(fixtures, "catalog.sha256").readText().trim()
        fun bundle(locale: String, title: String) =
            """{"catalog":"$catalog","locale":"$locale","messages":{"a.first":"Zwei\\n\"Zeilen\"","title":"$title"},"v":1}"""
        val bundles = mapOf("de" to bundle("de", "Für ${'$'}5"), "fr" to bundle("fr", "Accueil"))
        var status = 200
        var received: String? = null
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { ex ->
            received = "${ex.requestMethod} ${ex.requestURI.rawPath} ${ex.requestBody.readBytes().toString(Charsets.UTF_8)}"
            val body = if (status == 200) """{"v":1,"catalog":"$catalog","bundles":{${bundles.entries.joinToString { (locale, json) -> "\"$locale\": $json" }}}}""" else """{"error":"No such project"}"""
            ex.sendResponseHeaders(status, body.toByteArray().size.toLong())
            ex.responseBody.use { it.write(body.toByteArray()) }
        }
        server.start()
        try {
            fun build(bundle: String) {
                setupProject(dir, """schmaeh { baseUrl = "http://127.0.0.1:${server.address.port}"; $bundle }""")
                val script = dir.resolve("build.gradle.kts")
                script.writeText(
                    script.readText().replace("plugins {", "plugins {\n    kotlin(\"multiplatform\") version \"${System.getProperty("schmaeh.kotlin")}\"") +
                        "\nrepositories { mavenCentral() }\nkotlin { jvm(); js { browser() } }\n",
                )
            }
            val runner = GradleRunner.create().withProjectDir(dir).withPluginClasspath()
                .withArguments("bundleSchmaehTranslations", "jsProcessResources", "--configuration-cache")
            val sources = dir.resolve("build/generated/schmaeh/translations")
            fun source(set: String) = sources.resolve("$set/com/example/i18n/SchmaehTranslations.kt")
            val files = dir.resolve("build/processedResources/js/main/schmaeh")

            // Without the setting there is nothing that would need the runtime.
            build("")
            runner.build()
            assertTrue(sources.walk().none { it.isFile })

            build("bundleTranslations = true")
            runner.build()
            assertEquals("POST /v1/projects/quay/channels/stable/snapshot {\"catalog\":${dir.resolve("build/schmaeh/catalog.json").readText()}}", received)
            val digests = bundles.mapValues { CatalogJson.digest(it.value) }
            assertTrue("public expect val schmaehTranslations: BundledTranslations" in source("commonMain").readText())
            val native = source("jvmMain").readText()
            for ((locale, digest) in digests) assertTrue("\"$locale\" to \"$digest\"" in native)
            assertTrue("Accueil" in native && """Für ${'$'}{'${'$'}'}5""" in native)
            val web = source("jsMain").readText()
            assertTrue("bundledFiles(\"$catalog\", mapOf(\"de\" to \"${digests["de"]}\"" in web && "Accueil" !in web)
            assertEquals(digests.map { (locale, digest) -> "$locale.$digest.json" }.toSet(), files.list()!!.toSet())
            assertEquals(bundles["de"], files.resolve("de.${digests["de"]}.json").readText())

            // A build that should have translations fails without them.
            status = 404
            assertTrue("No such project" in runner.buildAndFail().output)

            build("bundleTranslations = false")
            runner.build()
            assertTrue("Accueil" !in source("jvmMain").readText())
            assertTrue(files.list().isNullOrEmpty())
        } finally {
            server.stop(0)
            dir.deleteRecursively()
        }
    }
}
