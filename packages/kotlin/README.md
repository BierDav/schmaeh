# Schmäh for Kotlin

Kotlin Multiplatform client for Schmäh: it serves published translations to running apps,
falls back to the bundled source strings, and keeps the last verified bundle for offline use.
It speaks the same protocol as the npm client in [`packages/client`](../client/README.md).

| Module | Artifact | What it does |
| --- | --- | --- |
| `runtime` | `io.github.bierdav.schmaeh:runtime` | Fetching, ETag revalidation, offline cache, locale fallback, ICU formatting (JVM, Android, iOS, macOS) |
| `compose` | `io.github.bierdav.schmaeh:compose` | `schmaehString(Res.string.x)` / `schmaehPluralString(Res.plurals.x, n)` for Compose Multiplatform |
| `gradle-plugin` | plugin id `io.github.bierdav.schmaeh` | Converts `composeResources/values/strings.xml` into a v1 catalog, generates `SchmaehCatalog`, uploads the catalog |

## Install

The artifacts are published as a static Maven repository; no credentials are needed.

```kotlin
// settings.gradle.kts
pluginManagement {
    repositories {
        maven("https://bierdav.github.io/schmaeh/maven")
        gradlePluginPortal()
        mavenCentral()
    }
}
dependencyResolutionManagement {
    repositories {
        maven("https://bierdav.github.io/schmaeh/maven")
        google()
        mavenCentral()
    }
}
```

```kotlin
// shared/build.gradle.kts
plugins { id("io.github.bierdav.schmaeh") version "<version>" }

schmaeh {
    baseUrl = "https://translations.example.com"
    project = "my-app"
    channel = "production"
    packageName = "com.example.i18n"
}

kotlin.sourceSets.commonMain.dependencies {
    implementation("io.github.bierdav.schmaeh:compose:<version>")
}
```

## Catalog

`generateSchmaehCatalog` runs before compilation. It reads the `strings*.xml` files in
`src/commonMain/composeResources/values` (or `schmaeh.stringsFiles`) and:

- turns `<string>` without format arguments into a `text` entry;
- turns `<string>` with `%1$s` / `%1$d` into an `icu` entry with `{arg1}` placeholders and declared
  `string` / `number` arguments;
- turns `<plurals>` into `{quantity, plural, one {…} other {…}}` with the number argument `quantity`;
- skips `translatable="false"`.

It writes `build/schmaeh/catalog.json`, its digest (SHA-256 of the RFC 8785 canonical JSON) and the
generated object `SchmaehCatalog` with `DIGEST`, `BASE_URL`, `PROJECT`, `CHANNEL` and `JSON`.

Upload a catalog from CI after each release build:

```sh
SCHMAEH_ADMIN_TOKEN=… ./gradlew uploadSchmaehCatalog
```

The token is read from the environment only. The git commit comes from `-Pschmaeh.gitCommit`,
`GITHUB_SHA`, or `git rev-parse HEAD`.

## Runtime

```kotlin
val client = SchmaehClient(
    SchmaehConfig(
        baseUrl = SchmaehCatalog.BASE_URL,
        project = SchmaehCatalog.PROJECT,
        channel = SchmaehCatalog.CHANNEL,
        catalog = Catalog.parse(SchmaehCatalog.JSON),
    ),
    http = HttpClient(),
    storage = defaultStorage("my-app"), // JVM; Android: defaultStorage(context)
)
client.start(appScope) // revalidates release.json every 60 s with If-None-Match
```

`client.translations` is a `StateFlow<Translations>`. It starts with the bundled source strings,
so the first frame never waits for the network. For each key it walks the RFC 4647 lookup chain
(`de-AT-x-formal` → `de-AT-x-formal`, `de-AT`, `de`) down to the source, ignores unknown keys and
values whose placeholders or ICU branches don't match the catalog, and formats with the source
when a translation fails. A release 404 means "no translations"; network errors keep the cached
bundle. Bundles are verified against their digest before they are used or stored.

Storage is pluggable (`SchmaehStorage`). `FileStorage` is the default on the JVM and Android;
other targets use `MemoryStorage` unless you pass your own.

## Compose

```kotlin
SchmaehProvider(client) {
    Text(schmaehString(Res.string.greeting, name))
    Text(schmaehPluralString(Res.plurals.episodes, count, count))
}
```

Lookups use the resource key. Without a Schmäh translation, the compiled resource is used.
Positional arguments become `arg1`, `arg2`, …; plural strings also get `quantity`.

## Formatting

ICU MessageFormat 1 subset, shared with the npm client: plain arguments, `select`, `plural`,
`selectordinal`, `#`, exact `=N` matches, `offset:` and apostrophe escaping. CLDR plural rules are
data in `Plurals.kt`; to add a locale, add its rule strings. No ICU4J.

## Build and publish

```sh
cd packages/kotlin
./gradlew :runtime:jvmTest :gradle-plugin:test
./gradlew publishAllPublicationsToReleaseRepository   # static Maven repo in build/maven
```
