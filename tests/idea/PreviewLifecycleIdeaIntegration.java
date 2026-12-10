package com.github.markdowninteract.tests;

import com.github.markdowninteract.MarkdownInteractHtmlPanelProvider;
import com.github.markdowninteract.MarkdownInteractRuntimeService;
import com.github.markdowninteract.MarkdownInteractSettings;
import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.application.ApplicationInfo;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.application.ReadAction;
import com.intellij.openapi.application.ex.ApplicationEx;
import com.intellij.openapi.command.WriteCommandAction;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.FileEditor;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.fileEditor.TextEditorWithPreview;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.project.DumbService;
import com.intellij.openapi.startup.StartupActivity;
import com.intellij.openapi.util.Disposer;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.wm.WindowManager;
import com.intellij.ui.jcef.JBCefBrowser;
import org.intellij.plugins.markdown.settings.MarkdownSettings;
import org.intellij.plugins.markdown.ui.preview.MarkdownHtmlPanel;
import org.jetbrains.annotations.NotNull;

import java.lang.reflect.Field;
import java.lang.management.ManagementFactory;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Map;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

/** Runs only in the isolated, full-IDE preview lifecycle test sandbox. */
public final class PreviewLifecycleIdeaIntegration implements StartupActivity.DumbAware {
    private static final Gson JSON = new Gson();
    private static final String PROBE_PREFIX = "#markdown-interact-lifecycle=";
    private final AtomicInteger ids = new AtomicInteger();
    private Project project;
    private Path root;
    private MarkdownHtmlPanel panel;
    private JBCefBrowser browser;
    private TextEditorWithPreview activeEditor;
    private int performanceProbeTimeouts;
    private JsonObject performanceViewport;
    private boolean measuringPerformance;

    @Override public void runActivity(@NotNull Project project) {
        String output = System.getProperty("markdowninteract.lifecycle.directory");
        if (output == null) return;
        root = Path.of(output);
        // Never close or change the configuration of the user's running IDE.
        if (!Path.of(PathManager.getConfigPath()).equals(root.resolve("config"))) {
            throw new IllegalStateException("Preview lifecycle tests require an isolated IDE configuration");
        }
        this.project = project;
        ApplicationManager.getApplication().executeOnPooledThread(() -> {
            try {
                boolean performanceOnly = Boolean.getBoolean("markdowninteract.performance.only");
                if (!performanceOnly) runChecks();
                if (!System.getProperty("markdowninteract.performance.mode", "off").equals("off")) runPerformanceChecks();
                log("PASS", performanceOnly ? "All preview performance checks passed in IDEA"
                    : "All preview lifecycle checks passed in IDEA");
                Files.writeString(root.resolve("passed"), "passed");
                if (Boolean.getBoolean("markdowninteract.lifecycle.keepOpen")) {
                    waitUntil(() -> Files.exists(root.resolve("release")), "Screenshot inspection", 180000);
                }
            } catch (Throwable error) {
                log("FAIL", error.toString());
                error.printStackTrace();
            } finally {
                ApplicationManager.getApplication().invokeLater(() ->
                    ((ApplicationEx) ApplicationManager.getApplication()).exit(true, true));
            }
        });
    }

    private void runPerformanceChecks() throws Exception {
        measuringPerformance = true;
        int warmups = Integer.getInteger("markdowninteract.performance.warmups", 3);
        int iterations = Integer.getInteger("markdowninteract.performance.samples", 20);
        Path fixturePath = root.resolve("project/performance.md");
        check(Files.isRegularFile(fixturePath), "The deterministic performance fixture must exist");
        VirtualFile fixture = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(fixturePath);
        edt(() -> {
            MarkdownSettings settings = MarkdownSettings.getInstance(project);
            settings.setPreviewPanelProviderInfo(new MarkdownInteractHtmlPanelProvider().getProviderInfo());
            settings.setSplitLayout(TextEditorWithPreview.Layout.SHOW_PREVIEW);
            configurePerformanceWindow();
        });
        long firstStart = System.nanoTime();
        open(fixture);
        waitPerformanceReady(null, null, 120000);
        double firstPreview = elapsedMillis(firstStart);
        log("PERFORMANCE", "First performance fixture preview ready in " + firstPreview + " ms (informational)");
        DumbService.getInstance(project).waitForSmartMode();
        log("PERFORMANCE", "Project indexing completed before warmup and steady-state samples");
        edt(this::configurePerformanceWindow);
        waitPerformanceReady(null, null);
        Map<String, List<Double>> samples = new LinkedHashMap<>();
        Map<String, List<Integer>> probeTimeouts = new LinkedHashMap<>();
        for (String name : List.of("reload", "source_update", "burst_update", "reopen")) samples.put(name, new ArrayList<>());
        for (String name : samples.keySet()) probeTimeouts.put(name, new ArrayList<>());
        Map<String, Long> resourcesBefore = resources();
        AtomicInteger updates = new AtomicInteger();
        for (int round = -warmups; round < iterations; round++) {
            if (round == 0) {
                performanceViewport = js("({width:innerWidth,height:innerHeight,visibility:document.visibilityState})");
                check(performanceViewport.get("visibility").getAsString().equals("visible"), "The performance preview must be visible");
                log("PERFORMANCE", "Measured viewport: " + performanceViewport);
            }
            // Rotate the operation order to avoid always measuring one case
            // immediately after a new browser instance or a source edit.
            List<String> names = new ArrayList<>(samples.keySet());
            for (int step = 0; step < names.size(); step++) {
                String name = names.get(Math.floorMod(round + step, names.size()));
                int timeoutsBefore = performanceProbeTimeouts;
                long start = System.nanoTime();
                switch (name) {
                    case "reload": {
                        String previous = browser.getCefBrowser().getURL().split("#", 2)[0];
                        edt(() -> panel.reloadWithOffset(0));
                        waitPerformanceReady(null, previous);
                        break;
                    }
                    case "source_update":
                    case "burst_update": {
                        int changes = name.equals("burst_update") ? 5 : 1;
                        String marker = "Performance update " + updates.addAndGet(changes);
                        var document = ReadAction.compute(() -> FileDocumentManager.getInstance().getDocument(fixture));
                        edt(() -> WriteCommandAction.runWriteCommandAction(project, () -> {
                            for (int index = changes - 1; index >= 0; index--) {
                                document.insertString(document.getTextLength(), "\nPerformance update " + (updates.get() - index) + "\n");
                            }
                        }));
                        waitPerformanceReady(marker, null);
                        break;
                    }
                    case "reopen":
                        edt(() -> FileEditorManager.getInstance(project).closeFile(fixture));
                        open(fixture);
                        waitPerformanceReady(null, null);
                        break;
                    default:
                        throw new IllegalStateException("Unknown performance operation: " + name);
                }
                double elapsed = elapsedMillis(start);
                int timeouts = performanceProbeTimeouts - timeoutsBefore;
                if (round >= 0) {
                    samples.get(name).add(elapsed);
                    probeTimeouts.get(name).add(timeouts);
                }
                Files.writeString(root.resolve("performance-samples.jsonl"), JSON.toJson(Map.of(
                    "metric", name, "iteration", round, "warmup", round < 0, "milliseconds", elapsed, "probeTimeouts", timeouts))
                    + "\n", StandardOpenOption.CREATE, StandardOpenOption.APPEND);
            }
            log("PERFORMANCE", "Completed " + (round < 0 ? "warmup " + (round + warmups + 1) : "sample " + (round + 1)));
        }
        JsonObject viewport = js("({width:innerWidth,height:innerHeight,visibility:document.visibilityState})");
        check(viewport.equals(performanceViewport), "The performance viewport must remain unchanged");
        String runtime = MarkdownInteractRuntimeService.getInstance().checkRuntime().get(30, TimeUnit.SECONDS);
        var settings = MarkdownInteractSettings.getInstance().getState();
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("schemaVersion", 1);
        result.put("protocol", "idea-preview-performance-v4");
        result.put("samples", samples);
        result.put("probeTimeouts", probeTimeouts);
        result.put("warmups", warmups);
        result.put("iterations", iterations);
        result.put("firstPreviewMs", firstPreview);
        result.put("environment", Map.of("javaVersion", System.getProperty("java.runtime.version"),
            "javaVendor", System.getProperty("java.vendor"), "osVersion", System.getProperty("os.version"),
            "osArch", System.getProperty("os.arch"), "runtime", runtime, "viewport", viewport,
            "ideBuild", ApplicationInfo.getInstance().getBuild().asStringWithoutProductCode(),
            "chromiumExtraArgs", System.getProperty("ide.browser.jcef.extra.args", ""),
            "readinessProbe", Map.of("timeoutMillis", 100, "pollMillis", 5, "transitionGuard", true, "viewportGuard", true)));
        result.put("settings", Map.of("refreshDelayMillis", settings.refreshDelayMillis,
            "renderTimeoutMillis", settings.renderTimeoutMillis, "floatingTocEnabled", settings.floatingTocEnabled,
            "floatingTocPosition", settings.floatingTocPosition, "floatingTocWidth", settings.floatingTocWidth,
            "layout", "SHOW_PREVIEW", "windowWidth", 1280, "windowHeight", 960, "toolWindows", "hidden"));
        result.put("resources", Map.of("before", resourcesBefore, "after", resources()));
        String ideLog = Files.readString(root.resolve("log/idea.log"));
        check(!ideLog.contains("Alarm - Already disposed") && !ideLog.contains("Plugin to blame: Markdown Interact"),
            "Performance samples must not include preview plugin errors");
        Files.writeString(root.resolve("performance.json"), JSON.toJson(result) + "\n");
        log("PASS", "Performance samples include ready headings, six tables, three diagrams and the editing bridge");
    }

    private void configurePerformanceWindow() {
        var frame = WindowManager.getInstance().getFrame(project);
        check(frame != null, "The performance project must have an IDEA frame");
        frame.setExtendedState(java.awt.Frame.NORMAL);
        frame.setBounds(0, 0, 1280, 960);
        var manager = ToolWindowManager.getInstance(project);
        for (String id : manager.getToolWindowIds()) {
            var window = manager.getToolWindow(id);
            if (window != null) window.hide(null);
        }
    }

    private void waitPerformanceReady(String marker, String previousPage) throws Exception {
        waitPerformanceReady(marker, previousPage, 30000);
    }

    private void waitPerformanceReady(String marker, String previousPage, int timeout) throws Exception {
        String condition = "window.__markdownInteractIdeaBridge && document.querySelector('h1')?.textContent.trim() === 'Preview performance fixture'"
            + " && document.querySelectorAll('table').length === 6 && document.querySelectorAll('svg').length >= 3"
            + " && window.markdownInteractRenderState?.status === 'success'";
        if (marker != null) condition += " && document.body.innerText.includes(" + JSON.toJson(marker) + ")";
        if (previousPage != null) condition += " && location.href.split('#')[0] !== " + JSON.toJson(previousPage);
        if (performanceViewport != null) condition += " && document.visibilityState === 'visible' && innerWidth === "
            + performanceViewport.get("width").getAsInt() + " && innerHeight === " + performanceViewport.get("height").getAsInt();
        String ready = condition;
        waitUntil(() -> {
            // Navigating the old page's hash can be blocked after previewUrl has
            // advanced. Do not let that obsolete page add the functional probe's
            // two-second timeout to a render measurement.
            boolean currentPage = onEdt(() -> {
                refreshBrowser();
                if ((Boolean) field(panel, "disposed") || browser.isDisposed() || !(Boolean) field(panel, "hasSuccessfulRender")) return false;
                String page = browser.getCefBrowser().getURL().split("#", 2)[0];
                return page.equals(field(panel, "previewUrl")) && !browser.getCefBrowser().isLoading()
                    && (previousPage == null || !page.equals(previousPage));
            });
            if (!currentPage) return false;
            try { return js("({ready:!!(" + ready + ")})", 100).get("ready").getAsBoolean(); }
            catch (TimeoutException error) { performanceProbeTimeouts++; return false; }
            catch (Exception error) { throw new IllegalStateException(error); }
        }, "Performance fixture DOM and diagrams ready", timeout, 10);
    }

    private static double elapsedMillis(long start) { return (System.nanoTime() - start) / 1_000_000.0; }

    private static Map<String, Long> resources() {
        var memory = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
        return Map.of("heapUsedBytes", memory.getUsed(), "heapCommittedBytes", memory.getCommitted(),
            "jvmUptimeMillis", ManagementFactory.getRuntimeMXBean().getUptime());
    }

    private void runChecks() throws Exception {
        Path fixture = root.resolve("project/lifecycle.md");
        Files.writeString(fixture, "# Preview lifecycle regression\n\n"
            + "| Item | Status |\n| --- | --- |\n| Preview | Ready |\n\n"
            + "```plantuml\n@startuml\nAlice -> Bob: Rendered in IDEA\n@enduml\n```\n\n"
            + "```mermaid\nflowchart LR\n A[Source] --> B[Preview]\n```\n");
        VirtualFile file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(fixture);
        check(file != null, "Lifecycle fixture must exist");
        verifyDisposalCallbacks(file);
        edt(() -> {
            MarkdownSettings settings = MarkdownSettings.getInstance(project);
            settings.setPreviewPanelProviderInfo(new MarkdownInteractHtmlPanelProvider().getProviderInfo());
            settings.setSplitLayout(TextEditorWithPreview.Layout.SHOW_EDITOR_AND_PREVIEW);
        });
        TextEditorWithPreview editor = open(file);
        verifyRendered("Preview lifecycle regression", 2);
        log("PASS", "The real Markdown split editor rendered its heading, table, PlantUML and Mermaid");

        for (int i = 0; i < 3; i++) {
            String url = browser.getCefBrowser().getURL();
            edt(() -> panel.reloadWithOffset(0));
            waitUntil(() -> !browser.getCefBrowser().getURL().equals(url), "Explicit reload", 30000);
            verifyRendered("Preview lifecycle regression", 2);
        }
        log("PASS", "Three consecutive reloads retained a rendered preview");
        var document = ReadAction.compute(() -> FileDocumentManager.getInstance().getDocument(file));
        edt(() -> WriteCommandAction.runWriteCommandAction(project,
            () -> document.insertString(document.getTextLength(), "\nAutomatic refresh verified\n")));
        waitJs("document.body.innerText.includes('Automatic refresh verified')");
        log("PASS", "A source edit automatically refreshed the real preview");

        edt(() -> editor.setLayout(TextEditorWithPreview.Layout.SHOW_EDITOR));
        edt(() -> editor.setLayout(TextEditorWithPreview.Layout.SHOW_EDITOR_AND_PREVIEW));
        connect(editor);
        verifyRendered("Preview lifecycle regression", 2);
        log("PASS", "Switching between source and split view preserved rendering");

        MarkdownHtmlPanel closed = panel;
        edt(() -> {
            FileEditorManager.getInstance(project).closeFile(file);
        });
        verifyLateCallbacks(closed, file);
        open(file);
        verifyRendered("Preview lifecycle regression", 2);
        log("PASS", "Closing and reopening the Markdown tab created a working preview");

        Path reported = root.resolve("project/reported.md");
        if (Files.exists(reported)) {
            VirtualFile original = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(reported);
            open(original);
            verifyRendered(null, 3);
            log("PASS", "The reported document rendered its heading, tables and three diagrams in IDEA");
        }
        JsonObject state = js("({title:document.querySelector('h1')?.textContent,tables:document.querySelectorAll('table').length,"
            + "svgs:document.querySelectorAll('svg').length,bridge:!!window.__markdownInteractIdeaBridge,"
            + "visible:document.visibilityState,width:innerWidth,height:innerHeight,ua:navigator.userAgent})");
        log("RENDERED", state.toString());
        String ideLog = Files.readString(root.resolve("log/idea.log"));
        check(!ideLog.contains("Alarm - Already disposed") && !ideLog.contains("Plugin to blame: Markdown Interact"),
            "The integration run must not log disposed-alarm or Markdown Interact plugin errors");
        log("PASS", "The IDEA log contains no disposed-alarm or Markdown Interact plugin errors");
    }

    private void verifyDisposalCallbacks(VirtualFile file) {
        edt(() -> {
            MarkdownHtmlPanel stale = new MarkdownInteractHtmlPanelProvider().createHtmlPanel(project, file);
            AtomicReference<Throwable> failure = new AtomicReference<>();
            Disposer.register(stale, () -> {
                try { verifyLateCallbacks(stale, file); }
                catch (Throwable error) { failure.set(error); }
            });
            Disposer.dispose(stale);
            if (failure.get() != null) throw new AssertionError("Callback during child disposal", failure.get());
            verifyLateCallbacks(stale, file);
        });
        log("PASS", "Callbacks during child disposal and after panel disposal were ignored");
    }

    private void verifyLateCallbacks(MarkdownHtmlPanel stale, VirtualFile file) {
        long generation = ((AtomicLong) field(stale, "renderGeneration")).get();
        stale.setHtml("", 0, file);
        stale.setHtml("", 0, file.toNioPath());
        stale.reloadWithOffset(0);
        stale.scrollToMarkdownSrcOffset(0, false);
        check(((AtomicLong) field(stale, "renderGeneration")).get() == generation,
            "A disposed panel must not enqueue renders or change the render generation");
    }

    private TextEditorWithPreview open(VirtualFile file) throws Exception {
        AtomicReference<TextEditorWithPreview> result = new AtomicReference<>();
        edt(() -> {
            for (FileEditor editor : FileEditorManager.getInstance(project).openFile(file, true)) {
                if (editor instanceof TextEditorWithPreview split) {
                    split.setLayout(measuringPerformance ? TextEditorWithPreview.Layout.SHOW_PREVIEW
                        : TextEditorWithPreview.Layout.SHOW_EDITOR_AND_PREVIEW);
                    result.set(split);
                }
            }
        });
        check(result.get() != null, "The file must open through IDEA's Markdown split editor");
        connect(result.get());
        return result.get();
    }

    private void connect(TextEditorWithPreview editor) throws Exception {
        activeEditor = editor;
        waitUntil(() -> onEdt(() -> field(editor.getPreviewEditor(), "panel") != null), "Preview panel creation", 30000);
        edt(this::refreshBrowser);
    }

    private void refreshBrowser() {
        // MarkdownPreviewFileEditor can replace the panel asynchronously during
        // attachment. Probe the instance that is currently visible in the editor.
        MarkdownHtmlPanel next = (MarkdownHtmlPanel) field(activeEditor.getPreviewEditor(), "panel");
        if (next == null || panel == next) return;
        panel = next;
        check(panel.getClass().getName().equals("com.github.markdowninteract.MarkdownInteractHtmlPanel"),
            "IDEA must select Markdown Interact as its preview provider");
        browser = (JBCefBrowser) field(panel, "browser");
    }

    private void verifyRendered(String heading, int svgCount) throws Exception {
        String title = heading == null ? "!!document.querySelector('h1')"
            : "document.querySelector('h1')?.textContent.trim() === " + JSON.toJson(heading);
        waitJs("window.__markdownInteractIdeaBridge && " + title + " && document.querySelectorAll('table').length > 0"
            + " && document.querySelectorAll('svg').length >= " + svgCount
            + " && window.markdownInteractRenderState?.status === 'success'");
    }

    private void waitJs(String condition) throws Exception {
        try {
            waitUntil(() -> {
                try { return js("({ready:!!(" + condition + ")})").get("ready").getAsBoolean(); }
                catch (TimeoutException error) { return false; }
                catch (Exception error) { throw new IllegalStateException(error); }
            }, "Rendered DOM: " + condition, 120000);
        } catch (TimeoutException error) {
            log("DOM_TIMEOUT", js("({title:document.querySelector('h1')?.textContent,render:window.markdownInteractRenderState,"
                + "bridge:!!window.__markdownInteractIdeaBridge,body:document.body.innerText.slice(0,250),url:location.href})").toString());
            throw error;
        }
    }

    private JsonObject js(String expression) throws Exception {
        return js(expression, 2000);
    }

    private JsonObject js(String expression, int timeoutMillis) throws Exception {
        int id = ids.incrementAndGet();
        // The fragment transports test results without installing a second JS
        // query after browser creation. It preserves the trusted page's base URL.
        String send = "location.hash=" + JSON.toJson(PROBE_PREFIX) + "+encodeURIComponent(JSON.stringify(payload));";
        edt(() -> {
            refreshBrowser();
            browser.getCefBrowser().executeJavaScript("Promise.resolve().then(()=>" + expression
                + ").then(value=>{const payload={id:" + id + ",value};" + send
                + "},error=>{const payload={id:" + id + ",error:String(error)};" + send + "});",
                browser.getCefBrowser().getURL(), 0);
        });
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMillis);
        while (System.nanoTime() < deadline) {
            String url = browser.getCefBrowser().getURL();
            int marker = url.indexOf(PROBE_PREFIX);
            if (marker >= 0) {
                String payload = URLDecoder.decode(url.substring(marker + PROBE_PREFIX.length()), StandardCharsets.UTF_8);
                JsonObject response = JsonParser.parseString(payload).getAsJsonObject();
                if (response.get("id").getAsInt() == id) {
                    if (response.has("error")) throw new IllegalStateException(response.get("error").getAsString());
                    return response.getAsJsonObject("value");
                }
            }
            Thread.sleep(timeoutMillis <= 100 ? 5 : 25);
        }
        throw new TimeoutException("The embedded IDEA browser did not answer the DOM probe; disposed=" + field(panel, "disposed")
            + "; url=" + browser.getCefBrowser().getURL());
    }

    private static Object field(Object target, String name) {
        try {
            Field field = target.getClass().getDeclaredField(name);
            field.setAccessible(true);
            return field.get(target);
        } catch (ReflectiveOperationException error) { throw new IllegalStateException(error); }
    }

    private static void waitUntil(BooleanSupplier condition, String description, int timeout) throws Exception {
        waitUntil(condition, description, timeout, 100);
    }

    private static void waitUntil(BooleanSupplier condition, String description, int timeout, int pollMillis) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeout);
        while (!condition.getAsBoolean()) {
            if (System.nanoTime() > deadline) throw new TimeoutException(description);
            Thread.sleep(pollMillis);
        }
    }

    private static void edt(Runnable action) { ApplicationManager.getApplication().invokeAndWait(action); }

    private static <T> T onEdt(Supplier<T> action) {
        AtomicReference<T> value = new AtomicReference<>();
        edt(() -> value.set(action.get()));
        return value.get();
    }

    private void log(String kind, String message) {
        try { Files.writeString(root.resolve("result.jsonl"), JSON.toJson(Map.of("kind", kind, "message", message))
            + "\n", StandardOpenOption.CREATE, StandardOpenOption.APPEND); }
        catch (Exception error) { throw new IllegalStateException(error); }
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
