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

Releases publish a static Maven repository tarball (`schmaeh-kotlin-maven.tgz`) as an OCI artifact
at `ghcr.io/bierdav/schmaeh-kotlin:<version>` and as a GitHub Release asset. Public consumers need
no credentials.

Pull it from GHCR with [ORAS](https://oras.land/) and extract it into a local Maven directory
(in CI, `oras-project/setup-oras@v1` installs ORAS):

```sh
oras pull ghcr.io/bierdav/schmaeh-kotlin:<version>
mkdir -p .gradle/schmaeh-maven
tar -xzf schmaeh-kotlin-maven.tgz -C .gradle/schmaeh-maven
```

Without ORAS, the same tarball is attached to the GitHub release:
`curl -fL https://github.com/bierdav/schmaeh/releases/download/v<version>/schmaeh-kotlin-maven.tgz`.

Point Gradle at the extracted directory in `settings.gradle.kts`. `pluginManagement` must stay the
first block and cannot read values declared outside it, so repeat the path:

```kotlin
// settings.gradle.kts
pluginManagement {
    repositories {
        maven(file(".gradle/schmaeh-maven"))
        gradlePluginPortal()
        mavenCentral()
    }
}
dependencyResolutionManagement {
    repositories {
        maven(file(".gradle/schmaeh-maven"))
        google()
        mavenCentral()
    }
}
```

Then apply the plugin and depend on the Compose (or runtime) module:

```kotlin
// shared/build.gradle.kts
plugins { id("io.github.bierdav.schmaeh") version "<version>" }

schmaeh {
    baseUrl = "https://translations.example.com"
    project = "my-app"
    channel = "stable"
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
generated object `SchmaehCatalog` with `DIGEST`, `BASE_URL`, `PROJECT`, `CHANNEL`, `KEY_PREFIX` and `JSON`.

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
    storage = defaultStorage("my-app"), // JVM / Apple; Android: defaultStorage(context)
)
client.start(appScope) // revalidates release.json every 60 s with If-None-Match
```

The SDK depends only on `ktor-client-core`, so `HttpClient()` needs a Ktor engine on the classpath
of each target, for example (version `3.6.2`):

```kotlin
kotlin.sourceSets {
    androidMain.dependencies { implementation("io.ktor:ktor-client-okhttp:3.6.2") }
    jvmMain.dependencies { implementation("io.ktor:ktor-client-okhttp:3.6.2") }
    appleMain.dependencies { implementation("io.ktor:ktor-client-darwin:3.6.2") }
}
```

`client.translations` is a `StateFlow<Translations>`. It starts with the bundled source strings,
so the first frame never waits for the network. For each key it walks the RFC 4647 lookup chain
(`de-AT-x-formal` → `de-AT-x-formal`, `de-AT`, `de`) down to the source, ignores unknown keys and
values whose placeholders or ICU branches don't match the catalog, and formats with the source
when a translation fails. A release 404 means "no translations"; network errors keep the cached
bundle. Bundles are verified against their digest before they are used or stored.

Storage is pluggable (`SchmaehStorage`). `FileStorage` (`defaultStorage`) is provided on JVM,
Android, and Apple (iOS/macOS) targets; `MemoryStorage` is available everywhere.

## Compose

```kotlin
SchmaehProvider(client, keyPrefix = SchmaehCatalog.KEY_PREFIX) {
    Text(schmaehString(Res.string.greeting, name))
    Text(schmaehPluralString(Res.plurals.episodes, count, count))
}
```

Lookups use the resource key (prefixed with `keyPrefix` if configured). Without a Schmäh
translation, or if formatting fails, the compiled Compose resource is used. Positional arguments
become `arg1`, `arg2`, …; plural strings also receive `quantity`.

## Formatting

ICU MessageFormat 1 subset, shared with the npm client: plain arguments, `select`, `plural`,
`selectordinal`, `#`, exact `=N` matches, and apostrophe escaping. Plural offsets, markup, and
custom formatters are rejected per the protocol. CLDR plural rules are data in `Plurals.kt`; to
add a locale, add its rule strings. No ICU4J.

## Build and publish

```sh
cd packages/kotlin
./gradlew :runtime:jvmTest :compose:jvmTest :gradle-plugin:test
./gradlew publishAllPublicationsToReleaseRepository   # static Maven repo in build/maven
```
