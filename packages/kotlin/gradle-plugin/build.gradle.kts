plugins {
    alias(libs.plugins.kotlin.jvm)
    `java-gradle-plugin`
    `maven-publish`
}

kotlin { jvmToolchain(17) }

dependencies {
    compileOnly(libs.kotlin.gradle.plugin.api)
    testImplementation(kotlin("test"))
    testImplementation(gradleTestKit())
}

gradlePlugin {
    plugins {
        create("schmaeh") {
            id = "io.github.bierdav.schmaeh"
            implementationClass = "io.github.bierdav.schmaeh.gradle.SchmaehPlugin"
            displayName = "Schmäh catalog"
            description = "Builds a Schmäh catalog from Compose strings.xml and uploads it"
        }
    }
}

tasks.test {
    systemProperty("schmaeh.fixtures", rootProject.projectDir.resolve("../../tests/fixtures").canonicalPath)
    systemProperty("schmaeh.kotlin", libs.versions.kotlin.get())
}
