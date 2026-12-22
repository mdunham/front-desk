plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.consultmatt.buildtest"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        // Not the real app's id, so this can never collide with Front Desk.
        applicationId = "com.consultmatt.buildtest"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "proof-1"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            // Throwaway key that the build tool makes by itself. The real app gets Matthew's key.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.1")
}
