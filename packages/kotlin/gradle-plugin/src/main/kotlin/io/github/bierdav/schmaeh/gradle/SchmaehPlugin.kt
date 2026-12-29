package io.github.bierdav.schmaeh.gradle

import io.github.bierdav.schmaeh.gradle.CatalogJson.string
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.file.Directory
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.Property
import org.gradle.api.provider.Provider
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.Optional
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction

/** `schmaeh { … }` in the consuming build. */
abstract class SchmaehExtension {
    abstract val baseUrl: Property<String>
    abstract val project: Property<String>
    abstract val channel: Property<String>
    abstract val packageName: Property<String>
    abstract val keyPrefix: Property<String>
    abstract val sourceLocale: Property<String>
    abstract val stringsFiles: ConfigurableFileCollection

    /**
     * Generates `schmaehTranslations`, and downloads the published translations into it when `true`.
     * Usually `providers.environmentVariable("CI").isPresent`, so that other builds need no network.
     */
    abstract val bundleTranslations: Property<Boolean>
}

class SchmaehPlugin : Plugin<Project> {
    override fun apply(target: Project) {
        val extension = target.extensions.create("schmaeh", SchmaehExtension::class.java).apply {
            channel.convention("stable")
            keyPrefix.convention("")
            sourceLocale.convention("en")
            packageName.convention("schmaeh.generated")
        }
        val generated = target.layout.buildDirectory.dir("generated/schmaeh/kotlin")
        val defaultStrings = target.layout.projectDirectory
            .dir("src/commonMain/composeResources/values")
            .asFileTree
            .matching { it.include("strings*.xml") }
        val configuredStrings = extension.stringsFiles
        val generate = target.tasks.register("generateSchmaehCatalog", GenerateCatalogTask::class.java) { task ->
            task.group = "schmaeh"
            task.description = "Converts strings.xml into a Schmäh catalog and a Kotlin constant"
            task.stringsFiles.from(target.provider {
                if (!configuredStrings.isEmpty) configuredStrings else defaultStrings
            })
            task.baseUrl.set(extension.baseUrl)
            task.projectName.set(extension.project)
            task.channel.set(extension.channel)
            task.packageName.set(extension.packageName)
            task.keyPrefix.set(extension.keyPrefix)
            task.sourceLocale.set(extension.sourceLocale)
            task.kotlinDir.set(generated)
            task.catalogDir.set(target.layout.buildDirectory.dir("schmaeh"))
        }
        target.tasks.register("uploadSchmaehCatalog", UploadCatalogTask::class.java) { task ->
            task.group = "schmaeh"
            task.description = "Uploads the catalog; reads the admin token from SCHMAEH_ADMIN_TOKEN"
            task.catalog.set(generate.flatMap { it.catalogDir.file("catalog.json") })
            task.baseUrl.set(extension.baseUrl)
            task.projectName.set(extension.project)
            task.gitCommit.set(
                target.providers.gradleProperty("schmaeh.gitCommit")
                    .orElse(target.providers.environmentVariable("GITHUB_SHA"))
                    .orElse(
                        target.providers.exec {
                            it.commandLine("git", "rev-parse", "HEAD")
                            it.isIgnoreExitValue = true
                        }.standardOutput.asText.map { it.trim() },
                    ),
            )
        }
        val bundle = target.tasks.register("bundleSchmaehTranslations", BundleTranslationsTask::class.java) { task ->
            task.group = "schmaeh"
            task.description = "Downloads the published translations of this build's texts, for the app to ship"
            task.catalog.set(generate.flatMap { it.catalogDir.file("catalog.json") })
            task.download.set(extension.bundleTranslations)
            task.baseUrl.set(extension.baseUrl)
            task.projectName.set(extension.project)
            task.channel.set(extension.channel)
            task.packageName.set(extension.packageName)
            task.kotlinDir.set(target.layout.buildDirectory.dir("generated/schmaeh/translations"))
            task.webDir.set(target.layout.buildDirectory.dir("generated/schmaeh/web"))
        }
        target.pluginManager.withPlugin("org.jetbrains.kotlin.multiplatform") {
            addSource(target, "commonMain", generate.flatMap { it.kotlinDir })
            addSource(target, "commonMain", bundle.flatMap { it.kotlinDir.dir("commonMain") })
            forEachTarget(target) { name, platform ->
                val sourceSet = "${name}Main"
                val web = platform == "js" || platform == "wasm"
                bundle.configure { (if (web) it.webSourceSets else it.nativeSourceSets).add(sourceSet) }
                addSource(target, sourceSet, bundle.flatMap { it.kotlinDir.dir(sourceSet) })
                if (web) addSource(target, sourceSet, bundle.flatMap { it.webDir }, "getResources")
            }
        }
        for (plugin in listOf("org.jetbrains.kotlin.jvm", "org.jetbrains.kotlin.android")) target.pluginManager.withPlugin(plugin) {
            bundle.configure { it.nativeSourceSets.add("main") }
            addSource(target, "main", generate.flatMap { it.kotlinDir })
            addSource(target, "main", bundle.flatMap { it.kotlinDir.dir("main") })
        }
    }

    // The Kotlin plugin is reached by reflection: this one has no compile-time dependency on it.

    /** Adds a generated directory to the Kotlin sources (or resources) of a source set. */
    private fun addSource(project: Project, sourceSet: String, dir: Provider<Directory>, kind: String = "getKotlin") {
        val kotlin = project.extensions.getByName("kotlin")
        val sets = kotlin.javaClass.getMethod("getSourceSets").invoke(kotlin) as org.gradle.api.NamedDomainObjectContainer<*>
        sets.matching { (it as org.gradle.api.Named).name == sourceSet }.configureEach { set ->
            val dirs = set.javaClass.getMethod(kind).invoke(set) as org.gradle.api.file.SourceDirectorySet
            dirs.srcDir(dir)
        }
    }

    /** Calls [action] with the name and platform (`jvm`, `androidJvm`, `native`, `js`, `wasm`) of every target. */
    private fun forEachTarget(project: Project, action: (name: String, platform: String) -> Unit) {
        val kotlin = project.extensions.getByName("kotlin")
        val targets = kotlin.javaClass.getMethod("getTargets").invoke(kotlin) as org.gradle.api.NamedDomainObjectCollection<*>
        targets.configureEach { target ->
            val platform = target.javaClass.getMethod("getPlatformType").invoke(target).toString()
            if (platform != "common") action((target as org.gradle.api.Named).name, platform)
        }
    }
}

abstract class GenerateCatalogTask : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val stringsFiles: ConfigurableFileCollection
    @get:Input @get:Optional abstract val baseUrl: Property<String>
    @get:Input @get:Optional abstract val projectName: Property<String>
    @get:Input abstract val channel: Property<String>
    @get:Input abstract val packageName: Property<String>
    @get:Input abstract val keyPrefix: Property<String>
    @get:Input abstract val sourceLocale: Property<String>
    @get:OutputDirectory abstract val kotlinDir: DirectoryProperty
    @get:OutputDirectory abstract val catalogDir: DirectoryProperty

    @TaskAction
    fun generate() {
        val entries = StringsXml.read(stringsFiles.files.sortedBy { it.path }, keyPrefix.get())
        val json = CatalogJson.of(sourceLocale.get(), entries)
        val digest = CatalogJson.digest(json)
        catalogDir.get().file("catalog.json").asFile.writeText(json)
        catalogDir.get().file("catalog.sha256").asFile.writeText(digest + "\n")
        val pkg = packageName.get()
        val out = kotlinDir.get().asFile.resolve(pkg.replace('.', '/')).apply { mkdirs() }
        val chunks = literals(json)
        out.resolve("SchmaehCatalog.kt").writeText(
            """
            |// Generated by the Schmäh Gradle plugin. Do not edit.
            |package $pkg
            |
            |public object SchmaehCatalog {
            |    public const val DIGEST: String = "$digest"
            |    public const val BASE_URL: String = ${lit(baseUrl.orNull)}
            |    public const val PROJECT: String = ${lit(projectName.orNull)}
            |    public const val CHANNEL: String = ${lit(channel.get())}
            |    public const val KEY_PREFIX: String = ${lit(keyPrefix.get())}
            |    public val JSON: String = listOf(
            |        $chunks
            |    ).joinToString("")
            |}
            |""".trimMargin(),
        )
    }
}

internal fun lit(value: String?): String = buildString { string(value ?: "") }.replace("$", "\${'$'}")

/** [text] as string literals that each stay well below the 65535-byte class-file limit. */
internal fun literals(text: String): String = codePointChunks(text, 16_000).joinToString(",\n        ", transform = ::lit)

abstract class UploadCatalogTask : DefaultTask() {
    @get:InputFile abstract val catalog: RegularFileProperty
    @get:Input abstract val baseUrl: Property<String>
    @get:Input abstract val projectName: Property<String>
    @get:Input abstract val gitCommit: Property<String>

    init { outputs.upToDateWhen { false } }

    @TaskAction
    fun upload() {
        val token = System.getenv("SCHMAEH_ADMIN_TOKEN")?.takeIf { it.isNotBlank() }
            ?: throw GradleException("Set SCHMAEH_ADMIN_TOKEN to upload the catalog")
        val commit = gitCommit.get()
        if (!Regex("^(?:[a-f0-9]{40}|[a-f0-9]{64})$").matches(commit)) throw GradleException("Invalid git commit: $commit")
        val body = buildString { append("{\"gitCommit\":"); string(commit); append(",\"catalog\":"); append(catalog.get().asFile.readText()); append('}') }
        val url = baseUrl.get().trimEnd('/') + "/api/projects/" + pathPart(projectName.get()) + "/catalogs"
        val response = HttpClient.newHttpClient().send(
            HttpRequest.newBuilder(URI(url))
                .header("authorization", "Bearer $token")
                .header("content-type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build(),
            HttpResponse.BodyHandlers.ofString(),
        )
        if (response.statusCode() !in 200..299) throw GradleException("Catalog upload failed: HTTP ${response.statusCode()} ${response.body().take(500)}")
        logger.lifecycle("Uploaded Schmäh catalog (HTTP ${response.statusCode()})")
    }
}

internal fun pathPart(value: String): String = java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")

/** Splits [text] into pieces of at most [size] chars without separating a surrogate pair. */
internal fun codePointChunks(text: String, size: Int): List<String> {
    val chunks = ArrayList<String>()
    var start = 0
    while (start < text.length) {
        var end = minOf(start + size, text.length)
        if (end < text.length && Character.isHighSurrogate(text[end - 1])) end--
        chunks += text.substring(start, end)
        start = end
    }
    return chunks
}
