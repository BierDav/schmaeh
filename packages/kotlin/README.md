# Schmäh for Kotlin

Kotlin Multiplatform client for Schmäh: it serves published translations to running apps,
falls back to the bundled source strings, and keeps the last verified bundle for offline use.
It speaks the same protocol as the npm client in [`packages/client`](../client/README.md).

| Module | Artifact | What it does |
| --- | --- | --- |
| `runtime` | `io.github.bierdav.schmaeh:runtime` | Fetching, ETag revalidation, offline cache, locale fallback, ICU formatting (JVM, Android, iOS, macOS, wasmJs, JS) |
| `compose` | `io.github.bierdav.schmaeh:compose` | `schmaehString(Res.string.x)` / `schmaehPluralString(Res.plurals.x, n)` for Compose Multiplatform |
| `gradle-plugin` | plugin id `io.github.bierdav.schmaeh` | Converts `composeResources/values/strings.xml` into a v1 catalog, generates `SchmaehCatalog`, uploads the catalog, bundles translations |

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

## Bundled translations

Without them, an app shows its source strings until it has reached Schmäh once. To ship the current
translations, let CI bundle them:

```kotlin
schmaeh {
    // …
    bundleTranslations = providers.environmentVariable("CI").isPresent
}
```

and pass the generated `schmaehTranslations` to the client:

```kotlin
SchmaehConfig(/* … */ bundled = schmaehTranslations)
```

`bundleSchmaehTranslations` then runs before compilation. It sends the catalog to Schmäh and gets the
published translations of these strings. It needs no token, and Schmäh does not need to have imported
the commit yet: strings that did not change have their translations. If Schmäh cannot be reached, the
build fails, so a release never goes out without them by accident. With `false`, `schmaehTranslations`
is empty and the build needs no network. If `bundleTranslations` is not set, nothing is generated.

- **Android, iOS, macOS and JVM** have every language compiled in, and work offline from the first start.
- **wasmJs and JS** get one file per language, `schmaeh/<locale>.<digest>.json`, in the resources of the
  module. A browser loads only the languages it shows, relative to the page's base URL. Apply the plugin
  in the module that builds the web app, because Kotlin does not copy the resources of other modules.

Published translations replace bundled ones as soon as the client has them.

## Runtime

```kotlin
val client = SchmaehClient(
    SchmaehConfig(
        baseUrl = SchmaehCatalog.BASE_URL,
        project = SchmaehCatalog.PROJECT,
        channel = SchmaehCatalog.CHANNEL,
        catalog = Catalog.parse(SchmaehCatalog.JSON),
        bundled = schmaehTranslations, // with bundleTranslations, see above
    ),
    http = HttpClient(),
    storage = defaultStorage("my-app"), // JVM, Apple, web; Android: defaultStorage(context)
)
client.start(appScope) // revalidates release.json every 60 s (If-None-Match; on web via the browser cache)
```

The SDK depends only on `ktor-client-core`, so `HttpClient()` needs a Ktor engine on the classpath
of each target, for example (version `3.6.2`):

```kotlin
kotlin.sourceSets {
    androidMain.dependencies { implementation("io.ktor:ktor-client-okhttp:3.6.2") }
    jvmMain.dependencies { implementation("io.ktor:ktor-client-okhttp:3.6.2") }
    appleMain.dependencies { implementation("io.ktor:ktor-client-darwin:3.6.2") }
    webMain.dependencies { implementation("io.ktor:ktor-client-js:3.6.2") } // wasmJs and js
}
```

In the browser, `release.json` and bundles are fetched cross-origin. The Schmäh server sends
`Access-Control-Allow-Origin: *` on the public `/v1` routes. The client sends no `If-None-Match`
there, because that header would force a CORS preflight; the browser's HTTP cache revalidates
instead, as with the npm client.

`client.translations` is a `StateFlow<Translations>`. It starts with the bundled source strings,
so the first frame never waits for the network. For each key it walks the RFC 4647 lookup chain
(`de-AT-x-formal` → `de-AT-x-formal`, `de-AT`, `de`) down to the source, ignores unknown keys and
values whose placeholders or ICU branches don't match the catalog, and formats with the source
when a translation fails. A release 404 means "no published translations"; network errors keep the cached
bundle. Bundled translations stand in for a language that Schmäh does not offer or that was never downloaded. Bundles are verified against their digest before they are used or stored.

Storage is pluggable (`SchmaehStorage`). `defaultStorage` is provided on JVM, Apple (iOS/macOS) and
web targets with the same signature, `defaultStorage(app: String)`; Android takes a `Context`
instead. JVM and Apple use `FileStorage` in the user's cache directory. On wasmJs and JS,
`WebStorage` keeps entries in `localStorage` under `<app>:<key>`. When `localStorage` is
unavailable or full, it does nothing. `MemoryStorage` is available everywhere.

Since every target except Android has `defaultStorage(app)`, shared code can declare
`expect fun schmaehStorage(): SchmaehStorage` and make each `actual` call `defaultStorage("my-app")`.
On Android, the `actual` passes in the application `Context`.

### Languages

`client.availableLocales` is a `StateFlow<Set<String>>` of the locales (sorted BCP 47 tags) that
have a published bundle for this catalog, taken from the last valid `release.json`. It is empty
before the first refresh and when nothing is published (404), apart from bundled languages. Offline, it comes from the release
cached in storage. `client.sourceLocale` is the locale of the bundled strings. A language picker
offers both, so it follows what is actually published:

```kotlin
val published by client.availableLocales.collectAsState()
val languages = listOf(client.sourceLocale) + (published - client.sourceLocale)
```

The npm client has the same list as `await client.availableLocales()`.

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
./gradlew :runtime:wasmJsNodeTest :runtime:jsNodeTest :runtime:macosArm64Test   # same common tests on other targets
```

The common tests run on Node.js for wasmJs and JS. The browser test tasks are disabled, so
`./gradlew check` does not need Chrome.

```sh
./gradlew publishAllPublicationsToReleaseRepository   # static Maven repo in build/maven
```
