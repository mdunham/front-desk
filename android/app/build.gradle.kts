import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The number of commits on main, so each new build installs over the last (docs/PLAN.md).
val commits = providers.exec { commandLine("git", "rev-list", "--count", "HEAD") }.standardOutput.asText.get().trim().toInt()

// Matthew's signing key, when the cloud environment has it. It is written outside the repository and never printed.
val keystore = System.getenv("ANDROID_KEYSTORE_B64")?.takeIf { it.isNotBlank() }
val keystorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")

android {
    namespace = "com.consultmatt.frontdesk"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "com.consultmatt.frontdesk"
        minSdk = 29
        targetSdk = 36
        versionCode = commits
        versionName = "0.$commits"
    }

    signingConfigs {
        if (keystore != null) create("owner") {
            val file = File(gradle.gradleUserHomeDir, "frontdesk.jks")
            file.writeBytes(Base64.getMimeDecoder().decode(keystore))
            storeFile = file
            storePassword = keystorePassword
            keyAlias = "frontdesk"
            keyPassword = keystorePassword
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            // Without his key, a throwaway one. Updating then means uninstalling first.
            signingConfig = signingConfigs.findByName("owner") ?: signingConfigs.getByName("debug")
        }
    }
}

dependencies {
    // Compose draws the screens; activity-compose puts them in the app.
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.1")
    // Android has no WebSocket of its own, and "Talk to the draft" needs one.
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Tests only: JUnit runs them, and org.json stands in for the copy built into Android.
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}

// The computer's Java drops the Origin header unless told not to. Android's sends it.
tasks.withType<Test>().configureEach { systemProperty("sun.net.http.allowRestrictedHeaders", "true") }
