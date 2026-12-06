import java.net.URI
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing: values come from ~/.gradle/gradle.properties or environment variables
// (PHONEBOX_STORE_FILE, PHONEBOX_STORE_PASSWORD, PHONEBOX_KEY_ALIAS, PHONEBOX_KEY_PASSWORD).
// Without them, release builds fall back to the debug key so the project still builds anywhere.
fun signingValue(name: String): String? =
    (project.findProperty(name) as String?) ?: System.getenv(name)

// Wake word: the sherpa-onnx AAR (52 MB) and its keyword-spotting model are too large for the repository. The build
// fetches them from the official k2-fsa/sherpa-onnx GitHub releases into libs/ (git-ignored), checks their SHA-256 and
// fetches nothing while a verified copy is there.
val sherpaOnnxVersion = "2.0.3"
val sherpaOnnxSha256 = "4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50"
val kwsModel = "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01"
val kwsModelSha256 = "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a"
// The files of the model archive that go into the APK under assets/kws/. README.md carries the model's licence
// (Apache License 2.0).
val kwsModelFiles = listOf(
    "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "decoder-epoch-12-avg-2-chunk-16-left-64.onnx",
    "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "tokens.txt",
    "README.md",
)

/** Downloads [url] to [file] and fails the build when its SHA-256 is not [sha256]. A verified copy is kept. */
abstract class VerifiedDownload : DefaultTask() {
    @get:Input abstract val url: Property<String>
    @get:Input abstract val sha256: Property<String>
    @get:OutputFile abstract val file: RegularFileProperty

    @TaskAction
    fun download() {
        val target = file.get().asFile
        if (target.isFile && sha256Of(target) == sha256.get()) return
        target.parentFile.mkdirs()
        val part = File(target.parentFile, target.name + ".part")
        logger.lifecycle("Downloading ${url.get()}")
        val connection = URI(url.get()).toURL().openConnection()
        connection.connectTimeout = 30_000
        connection.readTimeout = 60_000
        connection.getInputStream().use { input -> part.outputStream().use { input.copyTo(it) } }
        val actual = sha256Of(part)
        if (actual != sha256.get()) {
            part.delete()
            throw GradleException("${url.get()} has SHA-256 $actual, not the pinned ${sha256.get()}. " +
                "The download was deleted. Check the URL and the value in app/build.gradle.kts.")
        }
        Files.move(part.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }

    private fun sha256Of(f: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { input ->
            val buffer = ByteArray(1 shl 16)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}

/** Puts the listed files of the model archive into [outputDir]/kws/ (a generated assets folder). */
abstract class KwsAssets : DefaultTask() {
    @get:InputFile abstract val archive: RegularFileProperty
    @get:Input abstract val files: ListProperty<String>
    @get:OutputDirectory abstract val outputDir: DirectoryProperty
    @get:Inject abstract val fs: FileSystemOperations
    @get:Inject abstract val archives: ArchiveOperations

    @TaskAction
    fun extract() {
        val wanted = files.get()
        fs.sync {
            from(archives.tarTree(archives.bzip2(archive))) {
                include(wanted.map { "*/$it" })
                eachFile { path = "kws/$name" }
            }
            includeEmptyDirs = false
            into(outputDir)
        }
        val missing = wanted.filterNot { outputDir.file("kws/$it").get().asFile.isFile }
        if (missing.isNotEmpty()) throw GradleException("The model archive has no $missing")
    }
}

val fetchSherpaOnnx = tasks.register<VerifiedDownload>("fetchSherpaOnnx") {
    url.set("https://github.com/k2-fsa/sherpa-onnx/releases/download/v$sherpaOnnxVersion/sherpa-onnx-$sherpaOnnxVersion.aar")
    sha256.set(sherpaOnnxSha256)
    file.set(layout.projectDirectory.file("libs/sherpa-onnx-$sherpaOnnxVersion.aar"))
}
val fetchKwsModel = tasks.register<VerifiedDownload>("fetchKwsModel") {
    url.set("https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/$kwsModel.tar.bz2")
    sha256.set(kwsModelSha256)
    file.set(layout.projectDirectory.file("libs/$kwsModel.tar.bz2"))
}
val dexterModelSha256 = "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498"
val fetchDexterModel = tasks.register<VerifiedDownload>("fetchDexterModel") {
    url.set("https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip")
    sha256.set(dexterModelSha256)
    file.set(layout.buildDirectory.file("generated/dexterAssets/dexter-model.zip"))
}
tasks.named("preBuild") { dependsOn(fetchSherpaOnnx, fetchKwsModel) }

android {
    sourceSets.getByName("main").assets.srcDir(fetchDexterModel.map { it.file.get().asFile.parentFile })
    namespace = "net.oxog.phonebox.deskpanel"
    compileSdk = 35

    defaultConfig {
        applicationId = "net.oxog.phonebox.deskpanel"
        minSdk = 21 // Android 5.0; see CONTRIBUTING.md before changing it
        targetSdk = 35
        versionCode = 57
        versionName = "0.10.3"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // the app copies the wake-word model out of the APK again when this changes
        buildConfigField("String", "KWS_MODEL_SHA256", "\"$kwsModelSha256\"")
        buildConfigField("String", "DEXTER_MODEL_SHA256", "\"$dexterModelSha256\"")
        // sherpa-onnx's native libraries: the ARM phones only (the AAR also has x86 and x86_64)
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
    }

    // the wake-word model files stay uncompressed in the APK
    androidResources { noCompress += "onnx" }

    packaging {
        // libsherpa-onnx-jni.so needs only libonnxruntime.so (readelf); the C and C++ APIs are for other languages
        jniLibs { excludes += listOf("**/libsherpa-onnx-c-api.so", "**/libsherpa-onnx-cxx-api.so") }
    }

    signingConfigs {
        val storeFile = signingValue("PHONEBOX_STORE_FILE")
        if (storeFile != null && file(storeFile).exists()) {
            create("release") {
                this.storeFile = file(storeFile)
                storePassword = signingValue("PHONEBOX_STORE_PASSWORD")
                keyAlias = signingValue("PHONEBOX_KEY_ALIAS")
                keyPassword = signingValue("PHONEBOX_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    lint {
        // Unsupported framework calls can crash old phones before the panel opens.
        fatal += "NewApi"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

// The model files reach the APK from a generated assets folder of each variant.
androidComponents {
    onVariants { variant ->
        val extract = tasks.register<KwsAssets>("${variant.name}KwsAssets") {
            archive.set(fetchKwsModel.flatMap { it.file })
            files.set(kwsModelFiles)
        }
        variant.sources.assets?.addGeneratedSourceDirectory(extract, KwsAssets::outputDir)
    }
}

dependencies {
    implementation(files(fetchSherpaOnnx.flatMap { it.file }))
    implementation("com.alphacephei:vosk-android:0.3.75@aar")
    implementation("net.java.dev.jna:jna:5.18.1@aar")
    implementation("androidx.webkit:webkit:1.12.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    testImplementation("junit:junit:4.13.2")
    // android.jar's org.json is a stub on the JVM; the real one lets the unit tests build and read JSON
    testImplementation("org.json:json:20240303")
}

// ManifestTest reads the manifest file itself: a changed manifest must run the unit tests again
tasks.withType<Test>().configureEach { inputs.file("src/main/AndroidManifest.xml") }
