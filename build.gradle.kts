import java.security.MessageDigest
import java.util.HexFormat
import java.net.URI
import java.io.File
import org.jetbrains.intellij.platform.gradle.tasks.ComposedJarTask
import groovy.json.JsonSlurper
import org.jetbrains.intellij.platform.gradle.IntelliJPlatformType

plugins {
    java
    id("org.jetbrains.intellij.platform") version "2.18.1"
}

group = "com.github.markdowninteract"
version = "0.1.13"

// Keep plugin artifacts independent of the repository and Gradle project name.
val pluginArtifactName = "markdown-interact"

base {
    archivesName.set(pluginArtifactName)
}

val targetArch = providers.gradleProperty("targetArch").orElse("universal").get()

require(targetArch in setOf("universal", "arm64", "x64")) {
    "targetArch must be universal, arm64 or x64, but was $targetArch"
}
// The only shipped native module, fsevents, contains both macOS architectures.
val npmTargetArch = if (targetArch == "universal") "arm64" else targetArch

val bundledRuntimeDir = layout.buildDirectory.dir("generated/bundled-runtime/$targetArch")
val npmRuntimeDir = bundledRuntimeDir.map { it.dir("npm") }
val plantUmlRuntimeDir = bundledRuntimeDir.map { it.dir("plantuml") }
val bundledRuntimeProperties = bundledRuntimeDir.map { it.file("bundled-runtime.properties") }
val plantUmlSha256 = "e620ae095a2ba0134d3c33fd5ae34ff01e785f3df1796c0898802b8761a033a8"
val mermaidVersion = "12.4.0"
val mermaidIntegrity = "8f682fb06505792ff9dd67582e5f47e46d98b4c657f46fcf942bd5dc4e4f7f88f95d29cad7d0f06b353ac248bb39370a79829e77bfaaba34432e1cbc355db306"
val mermaidResourcesDir = layout.buildDirectory.dir("generated/mermaid-resources")
val thirdPartySourcesDir = layout.buildDirectory.dir("generated/third-party-sources")
val zenumlIntegrity = "3b90e244e0e8155360ba0395968c5c0d799df9b5defec6c6943877a279f3b84e045ad8135b0680956b8f3ce5db53d4044acced9c3e06b67bbb76bfad60b144d0"
val zenumlCoreIntegrity = "a9e40c6a9b84d1711330bda6470d8c208acc0a37190614434b05b5d3ffeaf1743e572131ce4027dfd542070c486db3dd4c1b7a8099da0418b117d03886c23170"

val plantUmlRuntime = configurations.create("plantUmlRuntime") {
    isCanBeConsumed = false
    isCanBeResolved = true
}

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
    }
}

dependencies {
    plantUmlRuntime("net.sourceforge.plantuml:plantuml:1.2026.6")

    intellijPlatform {
        intellijIdeaCommunity("2022.3.3")
        bundledPlugin("org.intellij.plugins.markdown")
    }
}

java {
    toolchain {
        languageVersion.set(JavaLanguageVersion.of(17))
    }
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

intellijPlatform {
    projectName.set(pluginArtifactName)
    pluginConfiguration {
        name = "Markdown Interact"
        version = project.version.toString()

        ideaVersion {
            sinceBuild = "223"
            untilBuild = provider { null }
        }
    }
    pluginVerification {
        ides {
            val localIdePath = providers.gradleProperty("verificationIdePath").orNull
            // The Gradle verifier IDE resolver requires 233+, unlike the compile baseline.
            if (localIdePath != null) local(file(localIdePath))
            else create(IntelliJPlatformType.IntellijIdeaCommunity, "2023.3.8")
        }
    }
    signing {
        providers.environmentVariable("PRIVATE_KEY_FILE").orNull?.let { privateKeyFile.set(file(it)) }
        providers.environmentVariable("CERTIFICATE_CHAIN_FILE").orNull?.let { certificateChainFile.set(file(it)) }
        password = providers.environmentVariable("PRIVATE_KEY_PASSWORD")
    }
}

tasks {
    named("verifyPluginSignature") {
        dependsOn("signPlugin")
    }
    withType<AbstractArchiveTask>().configureEach {
        isPreserveFileTimestamps = false
        isReproducibleFileOrder = true
    }
    val prepareThirdPartySources = register("prepareThirdPartySources") {
        inputs.file("runtime/third-party-sources.json")
        outputs.dir(thirdPartySourcesDir)
        doLast {
            @Suppress("UNCHECKED_CAST")
            val sources = JsonSlurper().parse(file("runtime/third-party-sources.json")) as List<Map<String, String>>
            val destination = thirdPartySourcesDir.get().asFile
            delete(destination)
            destination.mkdirs()
            for (source in sources) {
                val name = requireNotNull(source["filename"])
                require(File(name).name == name) { "Source archive filename must be a basename" }
                val archive = layout.buildDirectory.file("downloads/$name").get().asFile
                archive.parentFile.mkdirs()
                if (!archive.exists()) {
                    val connection = URI(requireNotNull(source["url"])).toURL().openConnection()
                    connection.connectTimeout = 30_000
                    connection.readTimeout = 60_000
                    val partial = File(archive.path + ".part")
                    try {
                        connection.getInputStream().use { input -> partial.outputStream().use { input.copyTo(it) } }
                        check(partial.renameTo(archive)) { "Could not save third-party source archive" }
                    } finally { partial.delete() }
                }
                check(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(archive.readBytes())) == source["sha256"]) {
                    "Third-party source checksum mismatch: $name"
                }
                copy { from(archive); into(destination) }
            }
            copy { from("runtime/third-party-sources.json"); into(destination) }
        }
    }
    // Use the standalone browser distribution. It includes every core diagram and
    // layout without executing Mermaid's Node >=22 package in the Node 18 sidecar.
    val prepareMermaidResources = register("prepareMermaidResources") {
        inputs.property("version", mermaidVersion)
        inputs.property("integrity", mermaidIntegrity)
        inputs.property("zenumlIntegrity", zenumlIntegrity)
        inputs.property("zenumlCoreIntegrity", zenumlCoreIntegrity)
        inputs.property("resourceLayout", 3)
        outputs.dir(mermaidResourcesDir)
        doLast {
            delete(mermaidResourcesDir)
            val archive = layout.buildDirectory.file("downloads/mermaid-$mermaidVersion.tgz").get().asFile
            archive.parentFile.mkdirs()
            if (!archive.exists()) {
                val connection = URI("https://registry.npmjs.org/mermaid/-/mermaid-$mermaidVersion.tgz").toURL().openConnection()
                connection.connectTimeout = 30_000
                connection.readTimeout = 60_000
                val download = File(archive.path + ".part")
                try {
                    connection.getInputStream().use { input -> download.outputStream().use { input.copyTo(it) } }
                    download.renameTo(archive).also { check(it) { "Could not save Mermaid archive" } }
                } finally { download.delete() }
            }
            check(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-512").digest(archive.readBytes())) == mermaidIntegrity) {
                "Mermaid checksum does not match the pinned artifact"
            }
            copy {
                from(tarTree(resources.gzip(archive))) {
                    include("package/dist/mermaid.min.js", "package/LICENSE", "package/THIRD_PARTY_NOTICES")
                    eachFile { path = "markdown-interact/" + when (name) {
                        "LICENSE" -> "MERMAID_LICENSE"
                        "THIRD_PARTY_NOTICES" -> "MERMAID_THIRD_PARTY_NOTICES"
                        else -> name
                    } }
                    includeEmptyDirs = false
                }
                into(mermaidResourcesDir)
            }
            for ((name, url, integrity) in listOf(
                Triple("mermaid-zenuml-1.0.1", "https://registry.npmjs.org/@mermaid-js/mermaid-zenuml/-/mermaid-zenuml-1.0.1.tgz", zenumlIntegrity),
                Triple("zenuml-core-3.49.2", "https://registry.npmjs.org/@zenuml/core/-/core-3.49.2.tgz", zenumlCoreIntegrity)
            )) {
                val vendor = layout.buildDirectory.file("downloads/$name.tgz").get().asFile
                if (!vendor.exists()) {
                    val connection = URI(url).toURL().openConnection()
                    connection.connectTimeout = 30_000; connection.readTimeout = 60_000
                    val partial = File(vendor.path + ".part")
                    try {
                        connection.getInputStream().use { input -> partial.outputStream().use { input.copyTo(it) } }
                        check(partial.renameTo(vendor)) { "Could not save ZenUML archive" }
                    } finally { partial.delete() }
                }
                check(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-512").digest(vendor.readBytes())) == integrity) { "ZenUML checksum mismatch" }
                val vendorLicense = if (name.startsWith("mermaid-")) "MERMAID_ZENUML_LICENSE" else "ZENUML_LICENSE"
                copy {
                    from(tarTree(resources.gzip(vendor))) {
                        include("package/dist/mermaid-zenuml.js", "package/LICENSE")
                        eachFile { path = "markdown-interact/" + if (this.name == "LICENSE") vendorLicense else this.name }
                        includeEmptyDirs = false
                    }
                    into(mermaidResourcesDir)
                }
            }
        }
    }
    withType<org.gradle.api.tasks.compile.JavaCompile>().configureEach {
        options.release.set(17)
    }

    wrapper {
        gradleVersion = "9.6.1"
    }

    // The IntelliJ Platform Gradle plugin can only build searchable options for 233+.
    // The settings page remains usable on the declared 223 baseline without this index.
    named("buildSearchableOptions") {
        enabled = false
    }

    val prepareNpmManifest = register<Copy>("prepareNpmManifest") {
        from("runtime/package.json")
        from("runtime/package-lock.json")
        into(npmRuntimeDir)
    }

    val installBundledCrossnote = register<Exec>("installBundledCrossnote") {
        dependsOn(prepareNpmManifest)
        inputs.file("runtime/package.json")
        inputs.file("runtime/package-lock.json")
        inputs.property("targetArch", targetArch)
        inputs.property("npmTarget", "darwin-$npmTargetArch")
        outputs.dir(npmRuntimeDir.map { it.dir("node_modules") })
        workingDir(npmRuntimeDir)
        commandLine(
            providers.environmentVariable("NPM_EXECUTABLE").orElse("npm").get(),
            "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund",
            "--registry=https://registry.npmjs.org",
            "--os=darwin", "--cpu=$npmTargetArch"
        )
    }

    val prepareBundledPlantUml = register<Sync>("prepareBundledPlantUml") {
        inputs.property("plantUmlSha256", plantUmlSha256)
        from(plantUmlRuntime)
        include("plantuml-1.2026.6.jar")
        into(plantUmlRuntimeDir)
        doLast {
            val plantUml = plantUmlRuntimeDir.get().file("plantuml-1.2026.6.jar").asFile
            val digest = MessageDigest.getInstance("SHA-256").digest(plantUml.readBytes())
            check(HexFormat.of().formatHex(digest) == plantUmlSha256) {
                "PlantUML checksum does not match the pinned artifact"
            }
        }
    }

    val generateBundledRuntimeProperties = register("generateBundledRuntimeProperties") {
        inputs.property("targetArch", targetArch)
        inputs.property("pluginVersion", project.version.toString())
        outputs.file(bundledRuntimeProperties)
        doLast {
            val destination = bundledRuntimeProperties.get().asFile
            destination.parentFile.mkdirs()
            destination.writeText(
                "runtime.version=${project.version}-crossnote-0.9.31-plantuml-1.2026.6-mermaid-12.4.0-zenuml-1.0.1\n" +
                    "platform=darwin\n" +
                    "architecture=$targetArch\n"
            )
        }
    }

    val bundledRuntimeArchive = register<Zip>("bundledRuntimeArchive") {
        dependsOn(installBundledCrossnote, prepareBundledPlantUml, generateBundledRuntimeProperties)
        archiveFileName.set("bundled-runtime.zip")
        destinationDirectory.set(bundledRuntimeDir.map { it.dir("archive") })
        isPreserveFileTimestamps = false
        isReproducibleFileOrder = true
        from(npmRuntimeDir.map { it.dir("node_modules") }) {
            into("node_modules")

            // Crossnote's npm package contains development/editor assets that the
            // plugin-side Markdown renderer never loads. Keep the full lockfile
            // for reproducible installs, but do not ship those assets.
            exclude("**/*.map")
            exclude("**/*.d.ts")
            exclude("**/*.d.cts")
            exclude("**/*.d.mts")
            exclude("**/*.tsbuildinfo")
            exclude("**/*.md")
            exclude("**/*.markdown")
            // Upstream CI configuration is not a runtime resource and can carry
            // service tokens published accidentally in old npm packages.
            exclude("**/.coveralls.yml")
            exclude("**/.travis.yml")
            exclude("**/.github/**")
            exclude("monaco-editor/**")
            exclude("@monaco-editor/**")
            exclude("qiniu/**")
            exclude("typescript/**")
            exclude("sharp/**")
            exclude("@img/sharp-darwin-*/**")
            exclude("@img/sharp-libvips-darwin-*/**")
        }
        from(plantUmlRuntimeDir) { into("plantuml") }
        from(bundledRuntimeProperties)
    }

    named<ProcessResources>("processResources") {
        dependsOn(prepareThirdPartySources)
        from(thirdPartySourcesDir) { into("META-INF/third-party-sources") }
        dependsOn(prepareMermaidResources)
        from(mermaidResourcesDir)
        dependsOn(bundledRuntimeArchive, generateBundledRuntimeProperties)
        from(bundledRuntimeArchive.flatMap { it.archiveFile }) { into("markdown-interact") }
        from(bundledRuntimeProperties) { into("markdown-interact") }
        from("LICENSE") { into("META-INF") }
        from("THIRD_PARTY_NOTICES.md") {
            into("META-INF")
            rename { "MARKDOWN_INTERACT_NOTICES.md" }
        }
    }

    val generateThirdPartyNotices = register<Exec>("generateThirdPartyNotices") {
        dependsOn(installBundledCrossnote)
        inputs.file("scripts/generate-third-party-notices.cjs")
        inputs.dir(npmRuntimeDir.map { it.dir("node_modules") })
        outputs.file(bundledRuntimeDir.map { it.file("THIRD_PARTY_NOTICES.md") })
        commandLine(
            providers.environmentVariable("NODE_EXECUTABLE").orElse("node").get(),
            "scripts/generate-third-party-notices.cjs",
            npmRuntimeDir.get().asFile.resolve("node_modules").path,
            bundledRuntimeDir.get().asFile.resolve("THIRD_PARTY_NOTICES.md").path
        )
    }

    named<ProcessResources>("processResources") {
        dependsOn(generateThirdPartyNotices)
        from(bundledRuntimeDir.map { it.file("THIRD_PARTY_NOTICES.md") }) { into("META-INF") }
    }

    named<ComposedJarTask>("composedJar") {
        archiveBaseName.set(pluginArtifactName)
    }

    named<Zip>("buildPlugin") {
        archiveBaseName.set(pluginArtifactName)
    }

    val assembleMacDistribution = register<Copy>("assembleMacDistribution") {
        dependsOn(named("buildPlugin"))
        inputs.property("targetArch", targetArch)
        from(named<Zip>("buildPlugin").flatMap { it.archiveFile }) {
            rename { "$pluginArtifactName-${project.version}-macos-$targetArch.zip" }
        }
        into(layout.buildDirectory.dir("releases"))
    }
}
