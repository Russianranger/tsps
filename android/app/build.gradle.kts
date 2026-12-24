plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// What the scripts in android/scripts make: the world, the web client and the launcher's pages (assets),
// and Node.js with the program that starts it (jniLibs).
val made: File = rootDir.resolve("build")
val run = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "io.github.russianranger.tsps"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.russianranger.tsps"
        minSdk = 29
        // Android 14's rules for foreground services say nothing for a game world; a sideloaded app may stay on 13's.
        targetSdk = 33
        versionCode = run
        versionName = "0.1.$run"
    }

    signingConfigs {
        // The public test key, which versions up to 0.1.35 had. scripts/sign.mjs then gives an APK the app's own.
        getByName("debug") {
            storeFile = rootDir.resolve("signing/test.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "x86_64")
            isUniversalApk = false
        }
    }

    sourceSets["main"].assets.srcDir(made.resolve("assets"))
    sourceSets["main"].jniLibs.srcDir(made.resolve("jniLibs"))
    androidResources { noCompress += "zip" }
    packaging.jniLibs {
        useLegacyPackaging = true // unpacked at install, because one of them is run as a program
        keepDebugSymbols += "**/*.so"
    }

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { disable += "ExpiredTargetSdkVersion" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303") // Android's own is only a stub in unit tests
}
