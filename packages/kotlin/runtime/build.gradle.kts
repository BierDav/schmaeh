plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.android.kmp.library)
    `maven-publish`
}

kotlin {
    explicitApi()
    jvmToolchain(17)
    jvm()
    android {
        namespace = "io.github.bierdav.schmaeh"
        compileSdk { version = release(37) { minorApiLevel = 1 } } // Compose 1.13 requires API 37.1
        minSdk = 24
    }
    iosArm64()
    iosSimulatorArm64()
    macosArm64()

    sourceSets {
        commonMain.dependencies {
            api(libs.coroutines.core)
            api(libs.ktor.client.core)
            api(libs.serialization.json)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation(libs.coroutines.test)
            implementation(libs.ktor.client.mock)
        }
    }
}

tasks.withType<Test>().configureEach {
    systemProperty("schmaeh.fixtures", rootProject.projectDir.resolve("../../tests/fixtures").canonicalPath)
}
