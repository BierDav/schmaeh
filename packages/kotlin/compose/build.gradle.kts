import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.android.kmp.library)
    `maven-publish`
}

kotlin {
    explicitApi()
    jvmToolchain(17)
    jvm()
    android {
        namespace = "io.github.bierdav.schmaeh.compose"
        compileSdk { version = release(37) { minorApiLevel = 1 } } // Compose 1.13 requires API 37.1
        minSdk = 24
    }
    iosArm64()
    iosSimulatorArm64()
    macosArm64()
    @OptIn(ExperimentalWasmDsl::class)
    wasmJs { browser() }
    js { browser() }

    sourceSets {
        commonMain.dependencies {
            api(project(":runtime"))
            api(libs.compose.runtime)
            implementation(libs.compose.ui)
            api(libs.compose.resources)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation(libs.coroutines.test)
            implementation(libs.ktor.client.mock)
        }
    }
}
