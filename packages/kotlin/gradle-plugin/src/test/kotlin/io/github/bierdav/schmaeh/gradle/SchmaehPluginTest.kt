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
}
