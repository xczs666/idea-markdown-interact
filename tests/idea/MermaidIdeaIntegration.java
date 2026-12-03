package com.github.markdowninteract.tests;

import com.github.markdowninteract.MarkdownInteractHtmlPanelProvider;
import com.google.gson.*;
import com.intellij.openapi.application.*;
import com.intellij.openapi.command.WriteCommandAction;
import com.intellij.openapi.command.undo.UndoManager;
import com.intellij.openapi.editor.*;
import com.intellij.openapi.fileEditor.*;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.startup.StartupActivity;
import com.intellij.openapi.util.Disposer;
import com.intellij.openapi.vfs.*;
import com.intellij.openapi.wm.*;
import com.intellij.ui.content.ContentFactory;
import com.intellij.ui.jcef.*;
import org.intellij.plugins.markdown.ui.preview.MarkdownHtmlPanel;
import org.jetbrains.annotations.NotNull;

import javax.swing.*;
import java.nio.file.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

/** Test-only startup extension; never included in the distribution. */
public final class MermaidIdeaIntegration implements StartupActivity.DumbAware {
    private static final Gson JSON = new Gson();
    private final ConcurrentHashMap<Integer, CompletableFuture<JsonObject>> replies = new ConcurrentHashMap<>();
    private final AtomicInteger ids = new AtomicInteger();
    private JBCefBrowser browser;
    private JBCefJSQuery query;
    private MarkdownHtmlPanel panel;
    private ToolWindow toolWindow;
    private Project project;
    private Path root;

    @Override public void runActivity(@NotNull Project project) {
        String output = System.getProperty("markdowninteract.integration.directory");
        if (output == null) return;
        this.project = project; root = Path.of(output);
        ApplicationManager.getApplication().executeOnPooledThread(() -> {
            try { run(); log("PASS", "All IDEA integration checks passed"); }
            catch (Throwable error) { log("FAIL", error.toString()); error.printStackTrace(); }
            finally {
                edt(() -> { if (query != null) Disposer.dispose(query); if (panel != null) Disposer.dispose(panel); if (toolWindow != null) ToolWindowManager.getInstance(project).unregisterToolWindow(toolWindow.getId()); });
                try { Files.writeString(root.resolve("finished"), "done"); } catch (Exception ignored) { }
                ApplicationManager.getApplication().invokeLater(() ->
                    ((com.intellij.openapi.application.ex.ApplicationEx) ApplicationManager.getApplication()).exit(true, true));
            }
        });
    }
    private void log(String kind, String message) {
        try { Files.writeString(root.resolve("result.jsonl"), JSON.toJson(java.util.Map.of("kind", kind, "message", message)) + "\n", StandardOpenOption.CREATE, StandardOpenOption.APPEND); }
        catch (Exception error) { throw new RuntimeException(error); }
    }
    private void run() throws Exception {
        VirtualFile all = file("all.md");
        edt(() -> {
            panel = new MarkdownInteractHtmlPanelProvider().createHtmlPanel(project, all);
            try { var field = panel.getClass().getDeclaredField("browser"); field.setAccessible(true); browser = (JBCefBrowser) field.get(panel); }
            catch (Exception error) { throw new RuntimeException(error); }
            query = JBCefJSQuery.create(browser);
            query.addHandler(text -> { JsonObject reply = JsonParser.parseString(text).getAsJsonObject(); var pending = replies.remove(reply.get("id").getAsInt()); if (pending != null) pending.complete(reply); return new JBCefJSQuery.Response(""); });
            toolWindow = ToolWindowManager.getInstance(project).registerToolWindow("Markdown Interact Integration", true, ToolWindowAnchor.RIGHT);
            toolWindow.getContentManager().addContent(ContentFactory.SERVICE.getInstance().createContent(panel.getComponent(), "Preview", false));
            toolWindow.activate(null);
            var frame = WindowManager.getInstance().getFrame(project);
            if (frame != null) frame.toFront();
            if (java.awt.Desktop.isDesktopSupported()) java.awt.Desktop.getDesktop().requestForeground(true);
            panel.setHtml("", 0, all.toNioPath());
        });
        log("WAITING_FOR_FOREGROUND", "Bring the isolated Markdown Interact integration window to the foreground if macOS did not activate it");
        waitUntil(() -> onEdt(() -> java.awt.KeyboardFocusManager.getCurrentKeyboardFocusManager().getActiveWindow() != null), 120000, "Test application foreground activation");
        waitJs("window.__markdownInteractIdeaBridge && document.body.innerText.includes('Integration All') && window.markdownInteractRenderState?.status !== 'rendering'", 120000);
        JsonObject status = js("({state:window.markdownInteractRenderState,ua:navigator.userAgent,url:location.href})");
        log("ENVIRONMENT", status.toString());
        check(status.getAsJsonObject("state").get("status").getAsString().equals("success"), "Every diagram must render in the IDEA browser");
        log("PASS", "All registered Mermaid types rendered in IDEA");
        verifySourceButtonKeepsPreview();
        verifyPreviewNavigationScroll();
        verifyTableInteractions();
        String initial = Files.readString(root.resolve("edit.md"));
        VirtualFile edit = file("edit.md");
        Document document = ReadAction.compute(() -> FileDocumentManager.getInstance().getDocument(edit));
        edt(() -> { FileEditorManager.getInstance(project).openTextEditor(new OpenFileDescriptor(project, edit), true); panel.setHtml("", 0, edit.toNioPath()); });
        waitJs("window.__markdownInteractIdeaBridge && document.body.innerText.includes('Integration Edit')", 30000);
        click("A", false);
        waitUntil(() -> onEdt(() -> { Editor editor = FileEditorManager.getInstance(project).getSelectedTextEditor(); return editor != null && "A".equals(editor.getSelectionModel().getSelectedText()); }), 15000, "Source selection");
        check(onEdt(() -> FileEditorManager.getInstance(project).getSelectedTextEditor().getCaretModel().getOffset()) == initial.indexOf("A -->"), "Caret must be at the exact source field");
        log("PASS", "Single click selected the exact source and placed the caret");
        js("(()=>{document.querySelector('.markdown-interact-mermaid').scrollIntoView({block:'center'});return true})()");
        waitJs("scrollY > 0", 10000);
        click("审批", true); waitJs("document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false", 15000);
        int beforeScroll = js("({top:Math.round(scrollY)})").get("top").getAsInt();
        js("(()=>{document.querySelector('.markdown-interact-label-editor textarea').value='通过';document.querySelector('.markdown-interact-label-editor button').click();return true})()");
        waitUntil(() -> ReadAction.compute(() -> document.getText().contains("通过")), 15000, "Explicit label edit");
        waitJs("!document.querySelector('.markdown-interact-label-editor') && document.querySelector('.markdown-interact-mermaid')?.textContent.includes('通过')", 15000);
        check(ReadAction.compute(document::getText).equals(initial.replace("审批", "通过")), "Only the explicit display name may change");
        log("PASS", "Explicit display name editing preserved the identifier");
        waitJs("window.__markdownInteractIdeaBridge && Math.abs(scrollY-" + beforeScroll + ") <= 2", 10000);
        log("PASS", "Preview scrolling was restored after an edit and page replacement");
        String beforeRename = ReadAction.compute(document::getText);
        click("A", true); waitJs("document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false", 15000);
        js("(()=>{document.querySelector('.markdown-interact-label-editor textarea').value='Request';document.querySelector('.markdown-interact-label-editor button').click();return true})()");
        String renamed = beforeRename.replace(" A ", " Request ").replace("--> A", "--> Request");
        waitUntil(() -> ReadAction.compute(document::getText).equals(renamed), 15000, "Linked identifier edit");
        waitJs("!document.querySelector('.markdown-interact-label-editor')", 15000);
        edt(() -> UndoManager.getInstance(project).undo(FileEditorManager.getInstance(project).getSelectedEditor(edit)));
        check(ReadAction.compute(document::getText).equals(beforeRename), "One undo must restore all linked replacements");
        edt(() -> UndoManager.getInstance(project).redo(FileEditorManager.getInstance(project).getSelectedEditor(edit)));
        check(ReadAction.compute(document::getText).equals(renamed), "One redo must reapply all linked replacements");
        log("PASS", "Linked rename used one IDEA undo/redo operation");
        waitJs("window.__markdownInteractIdeaBridge && document.querySelector('.markdown-interact-mermaid')?.textContent.includes('Request')", 15000);
        click("通过", true); waitJs("document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false", 15000);
        edt(() -> WriteCommandAction.runWriteCommandAction(project, () -> document.insertString(document.getTextLength(), "\nExternal change\n")));
        js("(()=>{document.querySelector('.markdown-interact-label-editor textarea').value='Rejected draft';document.querySelector('.markdown-interact-label-editor button').click();return true})()");
        waitJs("document.querySelector('.markdown-interact-label-message')?.textContent.includes('Source changed')", 15000);
        check(ReadAction.compute(document::getText).equals(renamed + "\nExternal change\n"), "Conflicting edit must not partially write");
        check(js("({draft:document.querySelector('.markdown-interact-label-editor textarea').value})").get("draft").getAsString().equals("Rejected draft"), "Conflicting edit must retain the draft");
        // A synthetic DOM click does not activate the macOS application as a
        // physical click would. Restore that precondition for the focus check.
        edt(() -> {
            var frame = WindowManager.getInstance().getFrame(project);
            if (frame != null) frame.toFront();
            if (java.awt.Desktop.isDesktopSupported()) java.awt.Desktop.getDesktop().requestForeground(true);
        });
        js("(()=>{[...document.querySelectorAll('.markdown-interact-label-editor button')].find(b=>b.textContent==='定位源码').click();return true})()");
        waitJs("!document.querySelector('.markdown-interact-label-editor')", 10000);
        waitUntil(() -> onEdt(() -> "通过".equals(FileEditorManager.getInstance(project).getSelectedTextEditor().getSelectionModel().getSelectedText())), 10000, "Source button navigation");
        log("FOCUS", onEdt(() -> "Owner=" + java.util.Optional.ofNullable(java.awt.KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner()).map(owner -> owner.getClass().getName()).orElse("none")
            + "; source showing=" + FileEditorManager.getInstance(project).getSelectedTextEditor().getContentComponent().isShowing()));
        waitUntil(() -> onEdt(() -> { var owner = java.awt.KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner(); return owner != null && SwingUtilities.isDescendingFrom(owner, FileEditorManager.getInstance(project).getSelectedTextEditor().getContentComponent()); }), 10000, "Source editor focus");
        log("PASS", "Source button closed the editor, retained a rejected draft until closure, and focused source");
        waitJs("window.__markdownInteractIdeaBridge && document.body.innerText.includes('External change')", 15000);
        log("PASS", "Closing the conflicting edit refreshed the changed source before checking navigation protection");
        String url = browser.getCefBrowser().getURL();
        js("(()=>{location.href='data:text/html,untrusted';return true})()");
        Thread.sleep(500);
        check(browser.getCefBrowser().getURL().equals(url), "Untrusted top-level navigation must be blocked");
        log("PASS", "Navigation cannot transfer the editing bridge to an untrusted page");
    }
    private void verifyTableInteractions() throws Exception {
        String source = "# Integration Table\n\n| Same | Same |\n| --- | --- |\n| a\\|b | **Same** |\n| Same | Same |\n";
        Files.writeString(root.resolve("table.md"), source);
        VirtualFile table = file("table.md");
        Editor editor = onEdt(() -> FileEditorManager.getInstance(project).openTextEditor(new OpenFileDescriptor(project, table, 0), true));
        Document document = editor.getDocument();
        edt(() -> panel.setHtml("", 0, table.toNioPath()));
        waitJs("window.__markdownInteractIdeaBridge && document.querySelector('tbody tr:last-child td:last-child')?.dataset.markdownInteractMarkdown", 30000);
        String url = browser.getCefBrowser().getURL();
        js("(()=>{document.querySelector('tbody tr:last-child td:last-child').dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));return true})()");
        waitUntil(() -> onEdt(() -> editor.getCaretModel().getOffset() == source.lastIndexOf("Same")
            && "Same".equals(editor.getSelectionModel().getSelectedText())), 10000, "Exact repeated table cell selection");
        check(browser.getCefBrowser().getURL().equals(url), "Table source navigation must retain the preview page");
        log("PASS", "Table single click selected the exact repeated cell without reloading");
        js("(()=>{const cell=document.querySelector('tbody tr:first-child td:last-child strong');for(const [type,detail] of [['click',1],['click',2],['dblclick',2]])cell.dispatchEvent(new MouseEvent(type,{bubbles:true,detail}));return true})()");
        waitJs("document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false", 15000);
        check(js("({value:document.querySelector('.markdown-interact-label-editor textarea').value})").get("value").getAsString().equals("**Same**"), "Double click must edit only the formatted cell");
        Thread.sleep(650);
        check(onEdt(() -> editor.getCaretModel().getOffset()) == source.lastIndexOf("Same"), "Double click must cancel its single-click source navigation");
        js("(()=>{document.querySelector('.markdown-interact-label-editor textarea').value='**Changed**';document.querySelector('.markdown-interact-label-editor button').click();return true})()");
        waitUntil(() -> ReadAction.compute(document::getText).equals(source.replace("**Same**", "**Changed**")), 15000, "Cell-only edit");
        waitJs("!document.querySelector('.markdown-interact-label-editor') && document.querySelector('tbody td strong')?.textContent === 'Changed'", 15000);
        edt(() -> UndoManager.getInstance(project).undo(FileEditorManager.getInstance(project).getSelectedEditor(table)));
        check(ReadAction.compute(document::getText).equals(source), "One undo must restore the edited cell and preserve all other cells");
        edt(() -> UndoManager.getInstance(project).redo(FileEditorManager.getInstance(project).getSelectedEditor(table)));
        check(ReadAction.compute(document::getText).equals(source.replace("**Same**", "**Changed**")), "One redo must reapply only the edited cell");
        log("PASS", "Table double click edited only its cell, cancelled navigation, and supported IDEA undo/redo");
    }

    private void verifySourceButtonKeepsPreview() throws Exception {
        Path fixture = root.resolve("navigation-fixture.json");
        if (Files.exists(fixture)) {
            JsonObject input = JsonParser.parseString(Files.readString(fixture)).getAsJsonObject();
            verifyUnchangedPreviewNavigation(file(input.get("file").getAsString()), input.get("label").getAsString());
        }
        String source = "# Source navigation\n\n" + "Navigation paragraph.\n\n".repeat(30)
            + "```plantuml\n@startuml\nAlice -> Bob: Navigation target\n@enduml\n```\n\n"
            + "Navigation paragraph.\n\n".repeat(30);
        Files.writeString(root.resolve("source-navigation.md"), source);
        verifyUnchangedPreviewNavigation(file("source-navigation.md"), "Navigation target");
        verifyRenderInvalidation(file("source-navigation.md"));
    }

    private void verifyUnchangedPreviewNavigation(VirtualFile file, String label) throws Exception {
        Editor editor = onEdt(() -> FileEditorManager.getInstance(project).openTextEditor(new OpenFileDescriptor(project, file, 0), true));
        edt(() -> panel.setHtml("", 0, file.toNioPath()));
        String selector = "[...document.querySelectorAll('p.plantuml svg text')].find(n=>n.textContent.trim()===" + JSON.toJson(label) + ")";
        waitJs("window.__markdownInteractIdeaBridge && !!(" + selector + ")", 30000);
        js("(()=>{(" + selector + ").scrollIntoView({block:'center'});return true})()");
        Thread.sleep(750);
        boolean stable = true;
        for (String action : new String[] { "single click", "cancel", "source button" }) {
            if (!action.equals("single click")) {
                js("(()=>{(" + selector + ").dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));return true})()");
                waitJs("document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false", 15000);
            }
            String url = browser.getCefBrowser().getURL();
            js("(()=>{window.__sourceNavigationSvg=document.querySelector('p.plantuml svg');return true})()");
            if (action.equals("single click")) {
                js("(()=>{(" + selector + ").dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));return true})()");
            } else {
                String button = action.equals("cancel") ? "取消 Esc" : "定位源码";
                js("(()=>{[...document.querySelectorAll('.markdown-interact-label-editor button')].find(b=>b.textContent===" + JSON.toJson(button) + ").click();return true})()");
            }
            if (!action.equals("cancel")) {
                waitUntil(() -> onEdt(() -> label.equals(editor.getSelectionModel().getSelectedText())), 10000, "Source selection");
            }
            waitJs("!document.querySelector('.markdown-interact-label-editor')", 10000);
            Thread.sleep(1400);
            boolean samePage = browser.getCefBrowser().getURL().equals(url);
            boolean sameDiagram = js("({same:window.__sourceNavigationSvg === document.querySelector('p.plantuml svg')})").get("same").getAsBoolean();
            log("PREVIEW_NAVIGATION", action + ": samePage=" + samePage + ", sameDiagram=" + sameDiagram);
            stable &= samePage && sameDiagram;
            waitJs("window.__markdownInteractIdeaBridge && !!(" + selector + ")", 30000);
        }
        check(stable, "Locating unchanged source or cancelling must not reload the preview page or replace the diagram");
        log("PASS", "Source navigation and cancellation retained the preview page and rendered diagram");
    }

    private void verifyRenderInvalidation(VirtualFile file) throws Exception {
        String url = browser.getCefBrowser().getURL();
        edt(() -> panel.setHtml("", 0, file.toNioPath()));
        Thread.sleep(800);
        check(browser.getCefBrowser().getURL().equals(url), "Repeated unchanged Markdown updates must retain the preview page");
        edt(() -> panel.reloadWithOffset(0));
        waitUntil(() -> !browser.getCefBrowser().getURL().equals(url), 15000, "Explicit preview reload");
        waitJs("window.__markdownInteractIdeaBridge && !!document.querySelector('p.plantuml svg')", 15000);
        log("PASS", "Repeated unchanged updates retained the page and explicit reload still replaced it");

        String resourceUrl = browser.getCefBrowser().getURL();
        js("(()=>{const label=[...document.querySelectorAll('p.plantuml svg text')].find(n=>n.textContent.trim()==='Navigation target');label.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));return true})()");
        waitJs("document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false", 15000);
        Files.writeString(root.resolve("navigation-dependency.css"), "/* Resource update " + System.nanoTime() + " */");
        file("navigation-dependency.css").refresh(false, false);
        Thread.sleep(800);
        check(browser.getCefBrowser().getURL().equals(resourceUrl), "Resource updates must wait until the inline editor closes");
        js("(()=>{[...document.querySelectorAll('.markdown-interact-label-editor button')].find(b=>b.textContent==='取消 Esc').click();return true})()");
        waitUntil(() -> !browser.getCefBrowser().getURL().equals(resourceUrl), 15000, "Deferred resource refresh");
        waitJs("window.__markdownInteractIdeaBridge && !!document.querySelector('p.plantuml svg')", 15000);
        log("PASS", "Resource invalidation survived a deferred render while the inline editor was open");

        String contentUrl = browser.getCefBrowser().getURL();
        Document document = ReadAction.compute(() -> FileDocumentManager.getInstance().getDocument(file));
        edt(() -> {
            WriteCommandAction.runWriteCommandAction(project, () -> document.insertString(document.getTextLength(), "\nUpdated preview content\n"));
            panel.setHtml("", 0, file.toNioPath());
        });
        waitUntil(() -> !browser.getCefBrowser().getURL().equals(contentUrl), 15000, "Changed Markdown refresh");
        waitJs("window.__markdownInteractIdeaBridge && document.body.innerText.includes('Updated preview content')", 15000);
        log("PASS", "Changed Markdown still refreshed the preview content");
    }

    private void verifyPreviewNavigationScroll() throws Exception {
        // An optional local copy reproduces a reported document without putting
        // that document in the repository or changing the user's source file.
        if (Files.exists(root.resolve("scroll-original.md"))) {
            verifyPreviewNavigationScroll(file("scroll-original.md"), "（不调用账单还款）", 543);
        }
        StringBuilder source = new StringBuilder("# Navigation scroll regression\n\n");
        source.append("Paragraph before the diagram.\n\n".repeat(45));
        source.append("```plantuml\n@startuml\nstart\n");
        for (int i = 0; i < 30; i++) source.append(":Navigation step ").append(i).append(";\n");
        source.append(":Navigation target;\nstop\n@enduml\n```\n\n");
        source.append("Paragraph after the diagram.\n\n".repeat(15));
        Files.writeString(root.resolve("scroll.md"), source);
        int line = source.substring(0, source.indexOf(":Navigation target;")).split("\n", -1).length;
        verifyPreviewNavigationScroll(file("scroll.md"), "Navigation target", line);
    }
    private void verifyPreviewNavigationScroll(VirtualFile file, String label, int line) throws Exception {
        Editor editor = onEdt(() -> FileEditorManager.getInstance(project).openTextEditor(new OpenFileDescriptor(project, file, 0), true));
        edt(() -> panel.setHtml("", 0, file.toNioPath()));
        String selector = "[...document.querySelectorAll('p.plantuml svg text')].find(n=>n.textContent.trim()===" + JSON.toJson(label) + ")";
        waitJs("window.__markdownInteractIdeaBridge && !!(" + selector + ")", 30000);
        js("(()=>{(" + selector + ").scrollIntoView({block:'center'});return true})()");
        Thread.sleep(750);
        int before = js("({top:Math.round(scrollY)})").get("top").getAsInt();
        AtomicInteger callbacks = new AtomicInteger();
        com.intellij.openapi.editor.event.VisibleAreaListener listener = event -> {
            callbacks.incrementAndGet();
            // The Markdown editor reports its first visible visual line back to
            // the preview, including during source-navigation animations.
            int visualLine = editor.xyToVisualPosition(new java.awt.Point(0, event.getNewRectangle().y)).line;
            int offset = com.intellij.openapi.editor.ex.util.EditorUtil.getVisualLineEndOffset(editor, visualLine);
            panel.scrollToMarkdownSrcOffset(offset, true);
        };
        edt(() -> editor.getScrollingModel().addVisibleAreaListener(listener));
        try {
            js("(()=>{window.__navigationScrollStart=scrollY;window.__navigationScrollDrift=0;window.__navigationScrollObserver=()=>{window.__navigationScrollDrift=Math.max(window.__navigationScrollDrift,Math.abs(scrollY-window.__navigationScrollStart));};addEventListener('scroll',window.__navigationScrollObserver);(" + selector + ").dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));return true})()");
            waitUntil(() -> onEdt(() -> editor.getDocument().getLineNumber(editor.getCaretModel().getOffset()) + 1 == line
                && editor.getSelectionModel().hasSelection()), 10000, "Diagram source selection at line " + line);
            Thread.sleep(1400);
            JsonObject result = js("({before:window.__navigationScrollStart,after:scrollY,drift:window.__navigationScrollDrift})");
            log("NAVIGATION_SCROLL", file.getName() + ": " + result + "; editor callbacks=" + callbacks.get());
            check(callbacks.get() > 0, "Source navigation must exercise the Markdown editor scroll callback");
            check(result.get("drift").getAsDouble() <= 2 && Math.abs(result.get("after").getAsDouble() - before) <= 2,
                "Clicking a diagram node must preserve the preview position: " + result);
            edt(() -> editor.getScrollingModel().scrollVertically(0));
            waitJs("Math.abs(scrollY-" + before + ") > 20", 10000);
            log("PASS", file.getName() + ": source navigation preserved preview position and later editor scrolling still synchronized");
        } finally {
            edt(() -> editor.getScrollingModel().removeVisibleAreaListener(listener));
            js("(()=>{removeEventListener('scroll',window.__navigationScrollObserver);return true})()");
        }
    }
    private VirtualFile file(String name) throws Exception {
        VirtualFile result = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root.resolve(name));
        if (result == null) throw new Exception("Missing test file: " + name); return result;
    }
    private void click(String text, boolean doubleClick) throws Exception {
        js("(()=>{const label=window.markdownInteractMermaid.labels(document.querySelector('.markdown-interact-mermaid svg')).find(n=>n.textContent.trim()===" + JSON.toJson(text) + ");if(!label)throw new Error('Missing label');label.dispatchEvent(new MouseEvent('" + (doubleClick ? "dblclick" : "click") + "',{bubbles:true,detail:" + (doubleClick ? 2 : 1) + "}));return true})()");
    }
    private void waitJs(String condition, int timeout) throws Exception {
        long end = System.currentTimeMillis() + timeout;
        while (System.currentTimeMillis() < end) {
            try { if (js("({ready:!!(" + condition + ")})", 1500).get("ready").getAsBoolean()) return; }
            catch (TimeoutException ignored) { }
            Thread.sleep(100);
        }
        JsonObject state = js("({message:document.querySelector('.markdown-interact-label-message')?.textContent,render:window.markdownInteractRenderState?.status,editor:!!document.querySelector('.markdown-interact-label-editor'),body:document.body.innerText.slice(-500)})");
        throw new Exception("Timed out: " + condition + "; state=" + state);
    }
    private JsonObject js(String expression) throws Exception { return js(expression, 30000); }
    private JsonObject js(String expression, int timeout) throws Exception {
        int id = ids.incrementAndGet(); var future = new CompletableFuture<JsonObject>(); replies.put(id, future);
        String send = query.inject("JSON.stringify(payload)");
        edt(() -> browser.getCefBrowser().executeJavaScript("Promise.resolve().then(()=>" + expression + ").then(value=>{const payload={id:" + id + ",value};" + send + "},error=>{const payload={id:" + id + ",error:String(error)};" + send + "});", browser.getCefBrowser().getURL(), 0));
        JsonObject response;
        try { response = future.get(timeout, TimeUnit.MILLISECONDS); } finally { replies.remove(id); }
        if (response.has("error")) throw new Exception(response.get("error").getAsString());
        JsonElement value = response.get("value"); return value != null && value.isJsonObject() ? value.getAsJsonObject() : new JsonObject();
    }
    private void waitUntil(BooleanSupplier condition, int timeout, String name) throws Exception {
        long end = System.currentTimeMillis() + timeout;
        while (!condition.getAsBoolean()) { if (System.currentTimeMillis() > end) throw new Exception(name + " timed out"); Thread.sleep(50); }
    }
    private void edt(Runnable task) { ApplicationManager.getApplication().invokeAndWait(task); }
    private <T> T onEdt(java.util.function.Supplier<T> task) {
        var result = new java.util.concurrent.atomic.AtomicReference<T>();
        edt(() -> result.set(task.get())); return result.get();
    }
    private void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }
}
