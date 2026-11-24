// CoreOps Device: our own device policy app (Android Device Owner). Plain Java, no libraries.
plugins {
    id("com.android.application")
}

android {
    namespace = "co.coreops.device"
    compileSdk = 37

    defaultConfig {
        applicationId = "co.coreops.device"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Signed with the local debug key until the company creates its own release key
            // (see mdm-android/README.md). Android checks the signature during QR enrollment.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}
