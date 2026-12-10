import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * Данные для подписи лежат в local.properties, а он не попадает в git.
 *
 * Подпись здесь не формальность: Android ставит обновление поверх старой
 * версии только если обе подписаны одним ключом. Сменить ключ потом нельзя —
 * иначе придётся удалять приложение вместе со всеми настройками.
 */
val signing = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val hasSigning = signing.getProperty("evaStoreFile")?.let { File(it).exists() } == true

android {
    namespace = "ai.theeva.vpn"
    compileSdk = 35

    defaultConfig {
        applicationId = "ai.theeva.vpn"
        // 23 — минимум, под который собран libbox.aar (см. его манифест).
        minSdk = 23
        targetSdk = 35
        versionCode = 15
        versionName = "0.9.0"

        ndk {
            // В libbox.aar сейчас только arm64 — это ~95% телефонов.
            // Для публикации ядро пересобирается с --all-arch.
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        if (hasSigning) {
            create("release") {
                storeFile = file(signing.getProperty("evaStoreFile"))
                storePassword = signing.getProperty("evaStorePassword")
                keyAlias = signing.getProperty("evaKeyAlias")
                keyPassword = signing.getProperty("evaKeyPassword")
            }
        }
    }

    buildTypes {
        release {
            // Ядро зовётся из native через gomobile-обёртку; сокращение
            // имён сломало бы связку молча, уже на телефоне.
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (hasSigning) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        // номер версии читается из кода — его показывают в настройках
        // и с ним же сравнивается последний релиз на GitHub
        buildConfig = true
    }

    packaging {
        // libbox.so большая; сжатие в apk ей не нужно
        jniLibs.useLegacyPackaging = false
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
}

dependencies {
    // Ядро sing-box, собранное скриптом scripts/build-libbox.mjs
    implementation(files("libs/libbox.aar"))

    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    implementation("androidx.lifecycle:lifecycle-service:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("com.google.android.material:material:1.12.0")

    // QR: генерация кода для передачи ключа и сканирование чужого.
    // zxing-android-embedded берёт на себя камеру и разрешения —
    // писать это на CameraX значило бы втрое больше кода ради того же.
    implementation("com.google.zxing:core:3.5.3")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")

    // Проверки на JVM. Настоящая org.json нужна потому, что в android.jar
    // лежит заглушка, которая бросает исключение на любой вызов, —
    // без неё сборку конфигурации не проверить, не запуская телефон.
    testImplementation(kotlin("test"))
    testImplementation("org.json:json:20240303")
}
