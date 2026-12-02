package com.github.markdowninteract;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.intellij.openapi.Disposable;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.util.concurrency.AppExecutorUtil;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.FileVisitResult;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public final class MarkdownInteractRuntimeService implements Disposable {
    private static final Logger LOG = Logger.getInstance(MarkdownInteractRuntimeService.class);
    private static final Gson GSON = new Gson();
    private static final String CROSSNOTE_VERSION = "0.9.31";
    private static final String PLANTUML_VERSION = "1.2026.6";
    private static final int MIN_NODE_MAJOR = 18;
    private static final String BUNDLED_RUNTIME_ARCHIVE = "/markdown-interact/bundled-runtime.zip";
    private static final String BUNDLED_RUNTIME_PROPERTIES = "/markdown-interact/bundled-runtime.properties";

    private final AtomicLong requestIds = new AtomicLong();
    private final Map<Long, CompletableFuture<JsonObject>> pendingRequests = new ConcurrentHashMap<>();
    private final Object processLock = new Object();

    private Process process;
    private BufferedWriter writer;
    private volatile String lastError = "";

    public static MarkdownInteractRuntimeService getInstance() {
        return ApplicationManager.getApplication().getService(MarkdownInteractRuntimeService.class);
    }

    static Path systemDirectory() {
        return Path.of(PathManager.getSystemPath(), "markdown-interact");
    }

    public CompletableFuture<String> render(String filePath, String content) {
        return render(filePath, content, false, null);
    }

    public CompletableFuture<String> renderForBrowser(String filePath, String content) {
        return render(filePath, content, true, null);
    }

    public CompletableFuture<String> renderForPdf(String filePath, String content) {
        return render(filePath, content, true, false);
    }

    public CompletableFuture<JsonObject> exportPdf(String filePath, String content, Path chrome, Path output, Path cache) {
        return CompletableFuture.runAsync(() -> {
            try { ensureStarted(); } catch (IOException error) { throw new CompletionException(error); }
        }, AppExecutorUtil.getAppExecutorService()).thenCompose(ignored -> {
            JsonObject request = new JsonObject(), pdf = new JsonObject();
            request.addProperty("id", requestIds.incrementAndGet());
            request.addProperty("method", "exportPdf");
            request.addProperty("file", filePath); request.addProperty("content", content);
            pdf.addProperty("chrome", chrome.toString()); pdf.addProperty("output", output.toString()); pdf.addProperty("cache", cache.toString());
            request.add("pdf", pdf);
            return sendRequest(request, 120000).thenApply(response -> response.getAsJsonObject("result"));
        });
    }

    private CompletableFuture<String> render(String filePath, String content, boolean browserLayout, Boolean floatingTocEnabled) {
        return CompletableFuture.runAsync(() -> {
            try {
                ensureStarted();
            } catch (IOException error) {
                throw new CompletionException(error);
            }
        }, AppExecutorUtil.getAppExecutorService()).thenCompose(ignored -> sendRenderRequest(
            filePath,
            content,
            browserLayout,
            floatingTocEnabled
        ));
    }

    private CompletableFuture<String> sendRenderRequest(String filePath, String content, boolean browserLayout, Boolean floatingTocEnabled) {
        try {
            long requestId = requestIds.incrementAndGet();
            JsonObject request = new JsonObject();
            request.addProperty("id", requestId);
            request.addProperty("method", "render");
            request.addProperty("file", filePath);
            request.addProperty("content", content);
            MarkdownInteractSettings.StateData settings = MarkdownInteractSettings.getInstance().getState();
            JsonObject config = new JsonObject();
            config.addProperty("floatingTocEnabled", floatingTocEnabled == null ? settings.floatingTocEnabled : floatingTocEnabled);
            config.addProperty("floatingTocPosition", settings.floatingTocPosition);
            config.addProperty("floatingTocWidth", settings.floatingTocWidth);
            config.addProperty("browserLayout", browserLayout);
            request.add("config", config);

            return sendRequest(request, settings.renderTimeoutMillis).thenApply(response -> response.get("html").getAsString());
        } catch (Exception error) {
            return CompletableFuture.failedFuture(error);
        }
    }

    public CompletableFuture<JsonObject> editPreviewText(String method, String filePath, String content, JsonObject edit) {
        return CompletableFuture.runAsync(() -> {
            try { ensureStarted(); } catch (IOException error) { throw new CompletionException(error); }
        }, AppExecutorUtil.getAppExecutorService()).thenCompose(ignored -> {
            JsonObject request = new JsonObject();
            request.addProperty("id", requestIds.incrementAndGet());
            request.addProperty("method", method);
            request.addProperty("file", filePath);
            request.addProperty("content", content);
            request.add("edit", edit);
            return sendRequest(request, MarkdownInteractSettings.getInstance().getState().renderTimeoutMillis)
                .thenApply(response -> response.getAsJsonObject("result"));
        });
    }

    private CompletableFuture<JsonObject> sendRequest(JsonObject request, int timeoutMillis) {
        long id = request.get("id").getAsLong();
        CompletableFuture<JsonObject> result = new CompletableFuture<>();
        pendingRequests.put(id, result);
        result.whenComplete((value, error) -> pendingRequests.remove(id, result));
        try {
            synchronized (processLock) {
                if (writer == null) throw new IOException("Markdown Interact runtime is not running");
                writer.write(GSON.toJson(request));
                writer.newLine();
                writer.flush();
            }
        } catch (Exception error) { result.completeExceptionally(error); }
        return result.orTimeout(timeoutMillis, TimeUnit.MILLISECONDS);
    }

    public void restart() {
        synchronized (processLock) {
            stopProcess(new IOException("Markdown Interact runtime settings changed"));
        }
    }

    public CompletableFuture<String> checkRuntime() {
        return CompletableFuture.supplyAsync(() -> {
            try {
                RuntimePaths runtime = prepareRuntime();
                Process process = new ProcessBuilder(runtime.node().toString(), "-e",
                    "const p=require(process.argv[1]+'/package.json');process.stdout.write(process.version+' | crossnote '+p.version)", runtime.crossnote().toString())
                    .redirectErrorStream(true).start();
                String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                if (process.waitFor() != 0) throw new IOException(output);
                return output + " | PlantUML " + PLANTUML_VERSION + " ready | bundled runtime offline";
            } catch (Exception error) {
                throw new RuntimeException(error);
            }
        }, AppExecutorUtil.getAppExecutorService());
    }

    public CompletableFuture<String> repairBundledRuntime() {
        return CompletableFuture.supplyAsync(() -> {
            try {
                Path root = extractBundledRuntime(true).root();
                restart();
                return root.toString();
            } catch (Exception error) {
                throw new RuntimeException(error);
            }
        }, AppExecutorUtil.getAppExecutorService());
    }

    @Override
    public void dispose() {
        synchronized (processLock) {
            stopProcess(new IOException("Markdown Interact runtime stopped"));
        }
    }

    private void ensureStarted() throws IOException {
        synchronized (processLock) {
            if (process != null && process.isAlive()) {
                return;
            }

            RuntimePaths runtime = prepareRuntime();

            Path sidecarPath = installSidecar();
            ProcessBuilder builder = new ProcessBuilder(runtime.node().toString(), sidecarPath.toString());
            builder.environment().put("CROSSNOTE_MODULE_PATH", runtime.crossnote().toString());
            builder.environment().put("PLANTUML_JAR", runtime.plantUml().toString());
            Path javaHome = Path.of(System.getProperty("java.home"));
            Path javaBin = javaHome.resolve("bin");
            String existingPath = builder.environment().getOrDefault("PATH", "");
            builder.environment().put("JAVA_HOME", javaHome.toString());
            builder.environment().put(
                "PATH",
                existingPath.isBlank() ? javaBin.toString() : javaBin + java.io.File.pathSeparator + existingPath
            );
            process = builder.start();
            writer = new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8));
            lastError = "";

            Process startedProcess = process;
            AppExecutorUtil.getAppExecutorService().execute(() -> readResponses(startedProcess));
            AppExecutorUtil.getAppExecutorService().execute(() -> readErrors(startedProcess));
            startedProcess.onExit().thenRun(() -> handleExit(startedProcess));
        }
    }

    private void readResponses(Process startedProcess) {
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(startedProcess.getInputStream(), StandardCharsets.UTF_8)
        )) {
            String line;
            while ((line = reader.readLine()) != null) {
                JsonObject response = GSON.fromJson(line, JsonObject.class);
                long requestId = response.get("id").getAsLong();
                CompletableFuture<JsonObject> future = pendingRequests.remove(requestId);
                if (future == null) {
                    continue;
                }
                if (response.has("html") || response.has("result")) {
                    future.complete(response);
                } else {
                    String message = response.has("error")
                        ? response.get("error").getAsString()
                        : "Markdown Interact renderer returned an empty response";
                    future.completeExceptionally(new IOException(message));
                }
            }
        } catch (Exception error) {
            if (startedProcess.isAlive()) {
                LOG.warn("Failed reading renderer responses", error);
            }
        }
    }

    private void readErrors(Process startedProcess) {
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(startedProcess.getErrorStream(), StandardCharsets.UTF_8)
        )) {
            String line;
            while ((line = reader.readLine()) != null) {
                lastError = line;
                LOG.warn("Markdown Interact renderer: " + line);
            }
        } catch (IOException error) {
            if (startedProcess.isAlive()) {
                LOG.warn("Failed reading renderer errors", error);
            }
        }
    }

    private void handleExit(Process startedProcess) {
        synchronized (processLock) {
            if (process != startedProcess) {
                return;
            }
            String message = lastError.isBlank()
                ? "Markdown Interact renderer exited with code " + startedProcess.exitValue()
                : lastError;
            stopProcess(new IOException(message));
        }
    }

    private void stopProcess(Exception reason) {
        Process processToStop = process;
        process = null;
        writer = null;
        if (processToStop != null && processToStop.isAlive()) {
            // All descendants belong to this sidecar (including PDF browsers).
            // Snapshot before terminating the parent so none become orphaned.
            List<ProcessHandle> children = processToStop.descendants().toList();
            processToStop.destroy();
            children.forEach(ProcessHandle::destroy);
            CompletableFuture.delayedExecutor(3, TimeUnit.SECONDS).execute(() -> {
                children.stream().filter(ProcessHandle::isAlive).forEach(ProcessHandle::destroyForcibly);
                if (processToStop.isAlive()) processToStop.destroyForcibly();
            });
        }
        pendingRequests.values().forEach(future -> future.completeExceptionally(reason));
        pendingRequests.clear();
    }

    private Path installSidecar() throws IOException {
        Path directory = systemDirectory();
        Files.createDirectories(directory);
        for (String resource : List.of("markdown-interact-sidecar.cjs", "plantuml-editing.cjs", "plantuml-text.cjs", "markdown-editing.cjs",
            "mermaid-editing.cjs", "mermaid-fields.cjs", "mermaid-browser.js", "mermaid.min.js", "pdf-export.cjs",
            "zenuml-browser.js", "mermaid-zenuml.js")) {
            try (InputStream source = MarkdownInteractRuntimeService.class.getResourceAsStream("/markdown-interact/" + resource)) {
                if (source == null) throw new IOException("Bundled Markdown Interact resource is missing: " + resource);
                Files.copy(source, directory.resolve(resource), StandardCopyOption.REPLACE_EXISTING);
            }
        }
        return directory.resolve("markdown-interact-sidecar.cjs");
    }

    private RuntimePaths prepareRuntime() throws IOException {
        MarkdownInteractSettings.StateData settings = MarkdownInteractSettings.getInstance().getState();
        Path node = resolveNode(settings.nodePath);
        BundleInfo bundle = readBundledRuntimeInfo();
        validateNode(node, bundle);

        Path crossnote = resolveConfiguredPath(settings.crossnoteModulePath);
        Path plantUml = resolveConfiguredPath(settings.plantUmlJarPath);
        BundledRuntime bundled = null;
        if (crossnote == null || plantUml == null) {
            bundled = extractBundledRuntime(false);
        }
        if (crossnote == null) {
            crossnote = bundled.crossnote();
        } else if (!Files.isDirectory(crossnote) || !Files.isRegularFile(crossnote.resolve("package.json"))) {
            throw new IOException("Configured Crossnote module directory is invalid: " + crossnote);
        }
        if (plantUml == null) {
            plantUml = bundled.plantUml();
        } else if (!Files.isRegularFile(plantUml)) {
            throw new IOException("Configured PlantUML JAR is invalid: " + plantUml);
        }
        return new RuntimePaths(node, crossnote, plantUml);
    }

    private static Path resolveNode(String configuredPath) throws IOException {
        List<Path> candidates = new ArrayList<>();
        Path configured = resolveConfiguredPath(configuredPath);
        if (configured != null) candidates.add(configured);
        addPathCandidates(candidates, "node");
        Path home = Path.of(System.getProperty("user.home"));
        candidates.add(home.resolve(".local/bin/node"));
        candidates.add(home.resolve(".volta/bin/node"));
        candidates.add(home.resolve(".asdf/shims/node"));
        candidates.add(Path.of("/opt/homebrew/bin/node"));
        candidates.add(Path.of("/usr/local/bin/node"));
        candidates.add(Path.of("/usr/bin/node"));
        candidates.add(Path.of("/snap/bin/node"));
        addNvmCandidates(candidates, home.resolve(".nvm/versions/node"));
        String programFiles = System.getenv("ProgramFiles");
        if (programFiles != null && !programFiles.isBlank()) {
            candidates.add(Path.of(programFiles, "nodejs", "node.exe"));
        }
        return candidates.stream().filter(Files::isRegularFile).filter(Files::isExecutable).findFirst()
            .orElseThrow(() -> new IOException("Node.js was not found. Install Node.js or configure its executable under Settings → Tools → Markdown Interact."));
    }

    private static void addPathCandidates(List<Path> candidates, String executable) {
        String path = System.getenv("PATH");
        if (path == null || path.isBlank()) return;
        for (String directory : path.split(java.io.File.pathSeparator)) {
            if (!directory.isBlank()) candidates.add(Path.of(directory, executable));
        }
    }

    private static void addNvmCandidates(List<Path> candidates, Path versionsDirectory) {
        if (!Files.isDirectory(versionsDirectory)) return;
        try (var versions = Files.list(versionsDirectory)) {
            versions.sorted(java.util.Comparator.reverseOrder())
                .map(version -> version.resolve("bin/node"))
                .forEach(candidates::add);
        } catch (IOException ignored) {
        }
    }

    private static Path managedRuntimeRoot() {
        return systemDirectory().resolve("runtime/bundled");
    }

    private static BundleInfo readBundledRuntimeInfo() throws IOException {
        Properties properties = new Properties();
        try (InputStream input = MarkdownInteractRuntimeService.class.getResourceAsStream(BUNDLED_RUNTIME_PROPERTIES)) {
            if (input == null) throw new IOException("Bundled runtime metadata is missing");
            properties.load(input);
        }
        String version = properties.getProperty("runtime.version");
        String platform = properties.getProperty("platform");
        String architecture = properties.getProperty("architecture");
        if (version == null || platform == null || architecture == null) {
            throw new IOException("Bundled runtime metadata is invalid");
        }
        return new BundleInfo(version, platform, architecture);
    }

    private static void validateNode(Path node, BundleInfo bundle) throws IOException {
        Process process = new ProcessBuilder(
            node.toString(), "-p", "process.platform + '|' + process.arch + '|' + process.versions.node"
        ).redirectErrorStream(true).start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8).trim();
        try {
            if (process.waitFor() != 0) throw new IOException(output);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new IOException("Node.js version check was interrupted", error);
        }
        RuntimeCompatibility.validate(output, bundle.platform(), bundle.architecture(), MIN_NODE_MAJOR);
    }

    private static BundledRuntime extractBundledRuntime(boolean force) throws IOException {
        BundleInfo bundle = readBundledRuntimeInfo();
        byte[] archive;
        try (InputStream input = MarkdownInteractRuntimeService.class.getResourceAsStream(BUNDLED_RUNTIME_ARCHIVE)) {
            if (input == null) throw new IOException("Bundled Markdown Interact runtime is missing");
            archive = input.readAllBytes();
        }
        String checksum = sha256(archive);
        Path root = managedRuntimeRoot().resolve(bundle.version() + "-" + bundle.architecture());
        Path crossnote = root.resolve("node_modules/crossnote");
        Path plantUml = root.resolve("plantuml/plantuml-" + PLANTUML_VERSION + ".jar");
        Path stamp = root.resolve(".bundle-sha256");
        if (!force && Files.isRegularFile(crossnote.resolve("package.json")) && Files.isRegularFile(plantUml)
            && Files.isRegularFile(stamp) && checksum.equals(Files.readString(stamp, StandardCharsets.UTF_8).trim())) {
            return new BundledRuntime(root, crossnote, plantUml);
        }

        Path parent = root.getParent();
        Files.createDirectories(parent);
        Path temporary = parent.resolve(root.getFileName() + ".tmp-" + UUID.randomUUID());
        try {
            extractZip(archive, temporary);
            Files.writeString(temporary.resolve(".bundle-sha256"), checksum + "\n", StandardCharsets.UTF_8);
            if (!Files.isRegularFile(temporary.resolve("node_modules/crossnote/package.json"))
                || !Files.isRegularFile(temporary.resolve("plantuml/plantuml-" + PLANTUML_VERSION + ".jar"))) {
                throw new IOException("Bundled runtime archive is incomplete");
            }
            if (Files.exists(root)) deleteRecursively(root);
            try {
                Files.move(temporary, root, StandardCopyOption.ATOMIC_MOVE);
            } catch (java.nio.file.AtomicMoveNotSupportedException ignored) {
                Files.move(temporary, root);
            }
            return new BundledRuntime(root, crossnote, plantUml);
        } finally {
            if (Files.exists(temporary)) deleteRecursively(temporary);
        }
    }

    private static void extractZip(byte[] archive, Path targetRoot) throws IOException {
        Files.createDirectories(targetRoot);
        try (ZipInputStream input = new ZipInputStream(new java.io.ByteArrayInputStream(archive))) {
            ZipEntry entry;
            while ((entry = input.getNextEntry()) != null) {
                Path target = targetRoot.resolve(entry.getName()).normalize();
                if (!target.startsWith(targetRoot)) throw new IOException("Unsafe bundled runtime entry: " + entry.getName());
                if (entry.isDirectory()) {
                    Files.createDirectories(target);
                } else {
                    Files.createDirectories(target.getParent());
                    Files.copy(input, target, StandardCopyOption.REPLACE_EXISTING);
                }
            }
        }
    }

    private static void deleteRecursively(Path root) throws IOException {
        Files.walkFileTree(root, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attributes) throws IOException {
                Files.delete(file);
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult postVisitDirectory(Path directory, IOException error) throws IOException {
                if (error != null) throw error;
                Files.delete(directory);
                return FileVisitResult.CONTINUE;
            }
        });
    }

    private static String sha256(Path path) throws IOException {
        try (InputStream input = Files.newInputStream(path)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[8192];
            int length;
            while ((length = input.read(buffer)) >= 0) {
                digest.update(buffer, 0, length);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IOException("SHA-256 is unavailable", error);
        }
    }

    private static String sha256(byte[] content) throws IOException {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IOException("SHA-256 is unavailable", error);
        }
    }

    private static Path resolveConfiguredPath(String configuredPath) {
        if (configuredPath == null || configuredPath.isBlank()) return null;
        return expandPath(configuredPath);
    }

    private static Path expandPath(String configuredPath) {
        if (configuredPath.equals("~")) {
            return Path.of(System.getProperty("user.home"));
        }
        if (configuredPath.startsWith("~/")) {
            return Path.of(System.getProperty("user.home"), configuredPath.substring(2));
        }
        return Path.of(configuredPath);
    }

    private static void validateRuntimePath(Path path, String description) throws IOException {
        if (!Files.exists(path)) {
            throw new IOException(description + " does not exist: " + path);
        }
    }

    private record BundleInfo(String version, String platform, String architecture) {}
    private record BundledRuntime(Path root, Path crossnote, Path plantUml) {}
    private record RuntimePaths(Path node, Path crossnote, Path plantUml) {}
}
