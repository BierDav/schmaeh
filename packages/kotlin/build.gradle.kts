plugins {
    alias(libs.plugins.kotlin.multiplatform) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.compose) apply false
    alias(libs.plugins.android.kmp.library) apply false
}

// `./gradlew publishAllPublicationsToReleaseRepository` writes a static Maven repository to build/maven.
subprojects {
    group = rootProject.group
    version = rootProject.version
    pluginManager.withPlugin("maven-publish") {
        extensions.configure<PublishingExtension> {
            repositories { maven { name = "release"; url = rootProject.layout.buildDirectory.dir("maven").get().asFile.toURI() } }
            publications.withType<MavenPublication>().configureEach {
                pom {
                    name.set("Schmäh ${project.name}")
                    description.set("Kotlin SDK for Schmäh translation delivery")
                    url.set("https://github.com/BierDav/schmaeh")
                    licenses { license { name.set("Apache-2.0"); url.set("https://www.apache.org/licenses/LICENSE-2.0") } }
                    scm { url.set("https://github.com/BierDav/schmaeh") }
                }
            }
        }
    }
}
