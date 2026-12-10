package com.github.markdowninteract;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.intellij.ide.BrowserUtil;
import com.intellij.openapi.Disposable;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.application.ReadAction;
import com.intellij.openapi.command.WriteCommandAction;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.editor.ScrollType;
import com.intellij.openapi.editor.ex.util.EditorUtil;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.fileEditor.OpenFileDescriptor;
import com.intellij.openapi.ide.CopyPasteManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.wm.IdeFocusManager;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.util.Disposer;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.openapi.vfs.VirtualFileManager;
import com.intellij.openapi.vfs.newvfs.BulkFileListener;
import com.intellij.openapi.vfs.newvfs.events.VFileEvent;
import com.intellij.ui.jcef.JBCefBrowser;
import com.intellij.ui.jcef.JBCefJSQuery;
import com.intellij.util.Alarm;
import kotlin.Unit;
import kotlin.coroutines.Continuation;
import org.cef.browser.CefBrowser;
import org.cef.browser.CefFrame;
import org.cef.handler.CefLoadHandlerAdapter;
import org.cef.handler.CefRequestHandlerAdapter;
import org.cef.network.CefRequest;
import org.intellij.plugins.markdown.ui.preview.MarkdownHtmlPanel;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import javax.swing.JComponent;
import java.awt.datatransfer.StringSelection;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;

public final class MarkdownInteractHtmlPanel implements MarkdownHtmlPanel, Disposable.Parent {
    private static final Gson GSON = new Gson();
    private static final Logger LOG = Logger.getInstance(MarkdownInteractHtmlPanel.class);
    private static final long SYNC_SUPPRESSION_MILLIS = 600;
    private static final String TEXT_EDITING_SCRIPT = resourceText("preview-text-editing.js");
    private static final String TEXT_EDITING_CSS = resourceText("preview-text-editing.css");
    private final @Nullable Project project;
    private final @Nullable VirtualFile initialFile;
    private final JBCefBrowser browser;
    private final JBCefJSQuery bridge;
    private final Alarm renderAlarm;
    private final Alarm sourceScrollAlarm;
    private final Object lifecycleLock = new Object();
    private final AtomicLong renderGeneration = new AtomicLong();
    private final AtomicLong renderInvalidation = new AtomicLong();
    private final List<ScrollListener> scrollListeners = new CopyOnWriteArrayList<>();
    private volatile boolean disposed;
    private volatile boolean hasSuccessfulRender;
    private volatile boolean tocOpen = true;
    private volatile int requestedSourceOffset;
    private volatile int previewSourceOffset;
    private volatile int previewSourceLine = 1;
    private volatile int previewScrollTop;
    private volatile String openDetailsJson = "[]";
    private volatile int tocX = -1;
    private volatile int tocY = -1;
    private volatile int tocLayoutWidth = -1;
    private volatile int tocLayoutHeight = -1;
    private volatile long suppressEditorToPreviewUntil;
    private volatile int pendingEditorSourceOffset;
    private volatile boolean pendingEditorScrollSmooth;
    private volatile VirtualFile currentFile;
    private volatile String renderedContent = "";
    private volatile VirtualFile renderedFile;
    private volatile long renderedInvalidation = -1;
    private volatile String renderedSettings = "";
    private volatile long renderedDocumentStamp;
    private volatile long previewPage;
    private volatile boolean textEditing;
    private volatile int textEditScrollTop = -1;
    private volatile String previewUrl = "";

    MarkdownInteractHtmlPanel(@Nullable Project project, @Nullable VirtualFile virtualFile) {
        this.project = project;
        this.initialFile = virtualFile;
        this.currentFile = virtualFile;
        browser = JBCefBrowser.createBuilder().setEnableOpenDevToolsMenuItem(true).build();
        browser.setPageBackgroundColor("#ffffff");
        bridge = JBCefJSQuery.create(browser);
        bridge.addHandler(this::handleBridgeMessage);
        // Only plugin-created pages may host the document editing bridge.
        // In particular, raw Markdown HTML must not redirect into another page
        // and inherit the trusted bridge there.
        browser.getJBCefClient().addRequestHandler(new CefRequestHandlerAdapter() {
            @Override public boolean onBeforeBrowse(CefBrowser cefBrowser, CefFrame frame, CefRequest request,
                                                     boolean userGesture, boolean redirect) {
                return frame.isMain() && !request.getURL().split("#", 2)[0].equals(previewUrl);
            }
        }, browser.getCefBrowser());
        browser.getJBCefClient().addLoadHandler(new CefLoadHandlerAdapter() {
            @Override
            public void onLoadEnd(CefBrowser cefBrowser, CefFrame frame, int httpStatusCode) {
                if (frame.isMain()) installBridge();
            }
        }, browser.getCefBrowser());
        renderAlarm = new Alarm(Alarm.ThreadToUse.POOLED_THREAD, this);
        sourceScrollAlarm = new Alarm(Alarm.ThreadToUse.POOLED_THREAD, this);
        if (project != null) {
            project.getMessageBus().connect(this).subscribe(VirtualFileManager.VFS_CHANGES, new BulkFileListener() {
                @Override public void after(@NotNull List<? extends VFileEvent> events) {
                    VirtualFile file = currentFile;
                    if (file != null && events.stream().anyMatch(event -> isPreviewResource(event.getPath()))) {
                        renderInvalidation.incrementAndGet();
                        scheduleRender(file);
                    }
                }
            });
        }
        Disposer.register(this, browser);
        Disposer.register(this, bridge);
        loadPreviewHtml(messagePage("Waiting for Markdown content…", false));
    }

    @Override public @NotNull JComponent getComponent() { return browser.getComponent(); }

    @Override
    public void setHtml(@NotNull String ignoredHtml, int initialScrollOffset, @NotNull Path filePath) {
        VirtualFile file = LocalFileSystem.getInstance().findFileByNioFile(filePath);
        setHtmlForFile(initialScrollOffset, file);
    }

    /**
     * IntelliJ 2026.1's Markdown plugin still invokes the historical VirtualFile overload.
     * Keep this overload alongside the Path API so the plugin remains binary-compatible
     * with both Markdown preview implementations.
     */
    public void setHtml(@NotNull String ignoredHtml, int initialScrollOffset, @NotNull VirtualFile file) {
        setHtmlForFile(initialScrollOffset, file);
    }

    private void setHtmlForFile(int initialScrollOffset, @Nullable VirtualFile file) {
        if (disposed) return;
        if (file == null) file = initialFile;
        if (file == null) return;
        if (currentFile != file) { textEditing = false; textEditScrollTop = -1; }
        requestedSourceOffset = initialScrollOffset;
        currentFile = file;
        logEditorScrollInput("setHtml", file, initialScrollOffset);
        scheduleRender(file);
    }

    @Override public void reloadWithOffset(int offset) {
        if (disposed) return;
        requestedSourceOffset = offset;
        renderInvalidation.incrementAndGet();
        VirtualFile file = currentFile != null ? currentFile : initialFile;
        if (file != null) logEditorScrollInput("reloadWithOffset", file, offset);
        if (file != null) scheduleRender(file);
    }

    @Override public void scrollToMarkdownSrcOffset(int offset, boolean smooth) {
        if (disposed) return;
        requestedSourceOffset = offset;
        VirtualFile file = currentFile != null ? currentFile : initialFile;
        if (file != null) logEditorScrollInput("scrollToMarkdownSrcOffset", file, offset);
        if (System.currentTimeMillis() < suppressEditorToPreviewUntil) return;
        synchronized (lifecycleLock) {
            if (disposed || sourceScrollAlarm.isDisposed()) return;
            pendingEditorSourceOffset = offset;
            pendingEditorScrollSmooth = smooth;
            sourceScrollAlarm.cancelAllRequests();
            sourceScrollAlarm.addRequest(() -> {
                if (!disposed && System.currentTimeMillis() >= suppressEditorToPreviewUntil) {
                    executeScroll(pendingEditorSourceOffset, pendingEditorScrollSmooth);
                }
            }, 40);
        }
    }

    public @Nullable Object scrollTo(@NotNull Editor editor, int visualLine, @NotNull Continuation<? super Unit> continuation) {
        int sourceOffset = ReadAction.compute(() -> EditorUtil.getVisualLineEndOffset(editor, visualLine));
        VirtualFile file = currentFile != null ? currentFile : initialFile;
        if (file != null) LOG.info("Markdown Interact scroll input: source=scrollTo, visualLine=" + visualLine
            + ", sourceOffset=" + sourceOffset + ", line=" + sourceLineForOffset(file, sourceOffset)
            + ", file=" + file.getPath());
        scrollToMarkdownSrcOffset(sourceOffset, true);
        return Unit.INSTANCE;
    }

    @Override public void addScrollListener(@NotNull ScrollListener listener) { scrollListeners.add(listener); }
    @Override public void removeScrollListener(@NotNull ScrollListener listener) { scrollListeners.remove(listener); }
    @Override public @Nullable Project getProject() { return project; }
    @Override public @Nullable VirtualFile getVirtualFile() { return currentFile; }
    // Disposer releases children before calling dispose(). Stop accepting callbacks
    // before the alarms and browser are released, including during child disposal.
    @Override public void beforeTreeDispose() { dispose(); }

    @Override public void dispose() {
        synchronized (lifecycleLock) {
            if (disposed) return;
            disposed = true;
            renderGeneration.incrementAndGet();
        }
    }

    private void scheduleRender(VirtualFile file) {
        synchronized (lifecycleLock) {
            if (disposed || renderAlarm.isDisposed()) return;
            long generation = renderGeneration.incrementAndGet();
            renderAlarm.cancelAllRequests();
            renderAlarm.addRequest(() -> render(file, generation), MarkdownInteractSettings.getInstance().getState().refreshDelayMillis);
        }
    }

    private void render(VirtualFile file, long generation) {
        if (disposed || textEditing || !file.isValid()) return;
        long invalidation = renderInvalidation.get();
        String settings = GSON.toJson(MarkdownInteractSettings.getInstance().getState());
        RenderSource source = ReadAction.compute(() -> {
            Document document = FileDocumentManager.getInstance().getDocument(file);
            return document == null ? null : new RenderSource(document.getText(), document.getModificationStamp());
        });
        if (source == null) { showError(generation, "Unable to read Markdown document"); return; }
        String content = source.content();
        // Closing an inline editor also requests a render when nothing changed.
        // Retain the live page and diagrams in that case; explicit reloads and
        // dependent-resource changes still invalidate the rendered content.
        if (hasSuccessfulRender && file.equals(renderedFile) && content.equals(renderedContent)
            && invalidation == renderedInvalidation && settings.equals(renderedSettings)) {
            if (generation == renderGeneration.get()) {
                renderedDocumentStamp = source.stamp();
                textEditScrollTop = -1;
            }
            return;
        }
        MarkdownInteractRuntimeService.getInstance().render(file.getPath(), content).whenComplete((html, error) -> {
            if (disposed || generation != renderGeneration.get()) return;
            if (error != null) showError(generation, rootMessage(error)); else showHtml(generation, html, file, source, invalidation, settings);
        });
    }

    private record RenderSource(String content, long stamp) { }

    private void showHtml(long generation, String html, VirtualFile file, RenderSource source, long invalidation, String settings) {
        ApplicationManager.getApplication().invokeLater(() -> {
            if (disposed || textEditing || generation != renderGeneration.get()) return;
            renderedContent = source.content();
            renderedFile = file;
            renderedInvalidation = invalidation;
            renderedSettings = settings;
            renderedDocumentStamp = source.stamp();
            previewPage++;
            previewSourceOffset = requestedSourceOffset;
            previewSourceLine = sourceLineForOffset(file, previewSourceOffset);
            hasSuccessfulRender = true;
            loadPreviewHtml(html);
        });
    }

    private void installBridge() {
        if (!hasSuccessfulRender || disposed || !browser.getCefBrowser().getURL().split("#", 2)[0].equals(previewUrl)) return;
        String send = bridge.inject("JSON.stringify(payload)");
        String script = "Promise.resolve(window.markdownInteractReady).then(() => { if(window.__markdownInteractIdeaBridge||location.href.split('#')[0]!=="
            + GSON.toJson(previewUrl) + ")return; window.__markdownInteractIdeaBridge=true;" +
            "const send=(message)=>{const payload={...message,page:" + previewPage + "};" + send + "};" +
            "const editStyle=document.createElement('style');editStyle.textContent=" + GSON.toJson(TEXT_EDITING_CSS) + ";document.head.append(editStyle);" +
            TEXT_EDITING_SCRIPT + ";window.markdownInteractInstallTextEditing(send);" +
            "const debug=(phase,detail)=>send({type:'scrollDebug',phase,...detail});" +
            "let suppressSyncUntil=0,lastSentLine=-1,scrollFrame=0;" +
            "const anchors=()=>[...document.querySelectorAll('[data-source-line][data-source-offset][data-source-end]')].filter(n=>!n.closest('.markdown-interact-floating-toc, .md-toc, svg')).map(n=>({node:n,line:Number(n.dataset.sourceLine||1),offset:Number(n.dataset.sourceOffset),end:Number(n.dataset.sourceEnd)})).filter(a=>Number.isFinite(a.offset)&&Number.isFinite(a.end));" +
            "const sourceAnchor=(items,offset)=>{let target=items[0];for(const item of items){if(item.offset>offset)break;target=item;}return target;};" +
            "const visibleAnchor=items=>{for(let i=0;i<items.length;i++){const rect=items[i].node.getBoundingClientRect();if(rect.top+rect.height>=0)return i>0&&rect.top>8?items[i-1]:items[i];}return items[items.length-1];};" +
            "window.markdownInteractSyncToSourceOffset=(offset,smooth)=>{const items=anchors();if(!items.length){debug('editorToPreviewNoAnchors',{offset});return;}const target=sourceAnchor(items,offset);const bounds=target.node.getBoundingClientRect();const ratio=target.end>target.offset?Math.max(0,Math.min(1,(offset-target.offset)/(target.end-target.offset))):0;const beforeTop=Math.round(scrollY);const targetTop=Math.round(bounds.top+scrollY+bounds.height*ratio);debug('editorToPreview',{offset,anchorCount:items.length,targetLine:target.line,targetOffset:target.offset,targetEnd:target.end,ratio,targetTop,beforeTop});suppressSyncUntil=Date.now()+" + SYNC_SUPPRESSION_MILLIS + ";scrollTo({top:targetTop,behavior:smooth?'smooth':'auto'});setTimeout(()=>debug('editorToPreviewResult',{offset,targetLine:target.line,targetTop,beforeTop,afterTop:Math.round(scrollY)}),700);};" +
            "const toc=document.querySelector('.markdown-interact-floating-toc');if(toc){toc.open=" + tocOpen + ";" +
            (tocX >= 0 ? "window.markdownInteractApplyTocLayout&&window.markdownInteractApplyTocLayout({x:" + tocX + ",y:" + tocY + ",width:" + tocLayoutWidth + ",height:" + tocLayoutHeight + "});" : "") +
            "window.addEventListener('markdown-interact-toc-layout',e=>send({type:'tocLayout',...e.detail}));}" +
            "const savedOpen=" + openDetailsJson + ";document.querySelectorAll('body details:not(.markdown-interact-floating-toc)').forEach((d,i)=>d.open=savedOpen.includes(i));" +
            "document.querySelectorAll('p.plantuml, .markdown-interact-mermaid').forEach((p,i)=>{const svg=p.querySelector('svg');if(!svg)return;" +
            "const b=document.createElement('button');b.textContent='复制 SVG';b.className='markdown-interact-copy-svg';" +
            "b.onclick=(e)=>{e.stopPropagation();send({type:'copySvg',svg:svg.outerHTML});};p.prepend(b);});" +
            "const sync=()=>{scrollFrame=0;const items=anchors();if(!items.length)return;const active=visibleAnchor(items);const line=active.line;const bounds=active.node.getBoundingClientRect();const ratio=bounds.height>0?Math.max(0,Math.min(1,-bounds.top/bounds.height)):0;const offset=Math.round(active.offset+(active.end-active.offset)*ratio);" +
            "if(Date.now()>=suppressSyncUntil&&line!==lastSentLine){lastSentLine=line;debug('previewToEditor',{line,offset,anchorCount:items.length,scrollTop:Math.round(scrollY)});send({type:'scroll',line,offset,top:Math.round(scrollY)});}"
            + "document.querySelectorAll('.markdown-interact-floating-toc a').forEach(a=>a.classList.toggle('active',a.hash==='#'+active.id));};" +
            "addEventListener('scroll',()=>{if(!scrollFrame)scrollFrame=requestAnimationFrame(sync)},{passive:true});" +
            "document.addEventListener('click',e=>{const a=e.target.closest('a');if(a&&a.getAttribute('href')){const href=a.getAttribute('href');" +
            "if(href.startsWith('#'))return;" +
            "e.preventDefault();send({type:'link',href:a.href});return;}const n=e.target.closest('[data-source-line]');" +
            "if(n&&!e.target.closest('.markdown-interact-floating-toc'))send({type:'navigate',line:Number(n.dataset.sourceLine||1)});});" +
            "document.addEventListener('toggle',e=>{if(e.target.classList.contains('markdown-interact-floating-toc'))send({type:'toc',open:e.target.open});" +
            "else send({type:'details',openDetails:[...document.querySelectorAll('body details:not(.markdown-interact-floating-toc)')].map((d,i)=>d.open?i:-1).filter(i=>i>=0)});},true);" +
            "new ResizeObserver(()=>{if(!scrollFrame)scrollFrame=requestAnimationFrame(sync)}).observe(document.body);" +
            (textEditScrollTop >= 0 ? "if(!window.__markdownInteractPendingScroll){suppressSyncUntil=Date.now()+600;scrollTo(0," + textEditScrollTop + ");}" : "if(!window.__markdownInteractPendingScroll)window.markdownInteractSyncToSourceOffset(" + previewSourceOffset + ",false);") +
            "if(window.__markdownInteractPendingScroll){const p=window.__markdownInteractPendingScroll;delete window.__markdownInteractPendingScroll;window.markdownInteractSyncToSourceOffset(p.offset,p.smooth);}" +
            "sync();});";
        textEditScrollTop = -1;
        browser.getCefBrowser().executeJavaScript(script, browser.getCefBrowser().getURL(), 0);
    }

    private JBCefJSQuery.Response handleBridgeMessage(String message) {
        JsonObject event = GSON.fromJson(message, JsonObject.class);
        if (disposed || !event.has("page") || event.get("page").getAsLong() != previewPage) return new JBCefJSQuery.Response("");
        String type = event.get("type").getAsString();
        if (type.equals("scroll")) {
            previewScrollTop = event.get("top").getAsInt();
            previewSourceOffset = event.get("offset").getAsInt();
            suppressEditorToPreviewUntil = System.currentTimeMillis() + SYNC_SUPPRESSION_MILLIS;
            syncEditor(previewSourceOffset, event.get("line").getAsInt());
        }
        else if (type.equals("navigate")) navigateToSource(event);
        else if (type.equals("link")) openLink(event.get("href").getAsString());
        else if (type.equals("toc")) tocOpen = event.get("open").getAsBoolean();
        else if (type.equals("tocLayout")) {
            tocX = event.get("x").getAsInt(); tocY = event.get("y").getAsInt();
            tocLayoutWidth = event.get("width").getAsInt(); tocLayoutHeight = event.get("height").getAsInt();
        }
        else if (type.equals("details")) openDetailsJson = event.get("openDetails").toString();
        else if (type.equals("copySvg")) CopyPasteManager.getInstance().setContents(new StringSelection(event.get("svg").getAsString()));
        else if (type.equals("textEditing")) {
            textEditing = event.get("open").getAsBoolean();
            textEditScrollTop = event.get("top").getAsInt();
            if (!textEditing && currentFile != null) scheduleRender(currentFile);
        }
        else if (type.equals("locatePlantUmlText") || type.equals("locateMermaidText") || type.equals("locateMarkdownText")) locatePreviewText(event);
        else if (type.equals("mapPlantUmlText") || type.equals("commitPlantUmlText")
            || type.equals("mapMermaidText") || type.equals("commitMermaidText")
            || type.equals("mapMarkdownText") || type.equals("commitMarkdownText")) editPreviewText(event);
        else if (type.equals("scrollDebug")) LOG.info("Markdown Interact scroll debug: " + event);
        return new JBCefJSQuery.Response("");
    }

    private void locatePreviewText(JsonObject event) {
        VirtualFile file = currentFile;
        String content = renderedContent;
        long page = previewPage;
        String request = event.get("request").getAsString();
        if (disposed || project == null || file == null) return;
        String method = switch (event.get("type").getAsString()) {
            case "locateMarkdownText" -> "mapMarkdownText";
            case "locateMermaidText" -> "mapMermaidText";
            default -> "mapPlantUmlText";
        };
        MarkdownInteractRuntimeService.getInstance().editPreviewText(method, file.getPath(), content, event)
            .whenComplete((result, error) -> ApplicationManager.getApplication().invokeLater(() -> {
                if (disposed || project.isDisposed() || page != previewPage || file != currentFile || textEditing) return;
                Document document = FileDocumentManager.getInstance().getDocument(file);
                if (document == null || !document.getText().equals(content)) return;
                replyPreviewRequest(page, request, result, error == null ? null : rootMessage(error), "markdownInteractReceiveSourceLocation");
            }));
    }

    private void editPreviewText(JsonObject event) {
        String type = event.get("type").getAsString();
        boolean commit = type.startsWith("commit"), markdown = type.endsWith("MarkdownText"), mermaid = type.endsWith("MermaidText");
        VirtualFile file = currentFile;
        String content = renderedContent;
        long page = previewPage;
        long stamp = renderedDocumentStamp;
        String request = event.get("request").getAsString();
        if (disposed) return;
        if (project == null || file == null) {
            replyTextEdit(page, request, null, "Text editing requires an open project and source document.");
            return;
        }
        textEditing = true;
        JsonObject edit = event.deepCopy();
        ApplicationManager.getApplication().executeOnPooledThread(() -> {
            String current = ReadAction.compute(() -> {
                Document document = FileDocumentManager.getInstance().getDocument(file);
                return document == null ? null : document.getText();
            });
            if (!content.equals(current)) {
                replyTextEdit(page, request, null, "Source changed. Copy your draft, close the text editor, and refresh the preview.");
                return;
            }
            String method = markdown ? (commit ? "prepareMarkdownTextEdit" : "mapMarkdownText")
                : mermaid ? (commit ? "prepareMermaidTextEdit" : "mapMermaidText")
                : (commit ? "preparePlantUmlTextEdit" : "mapPlantUmlText");
            MarkdownInteractRuntimeService.getInstance().editPreviewText(method, file.getPath(), content, edit).whenComplete((result, error) -> {
                if (error != null) { replyTextEdit(page, request, null, rootMessage(error)); return; }
                if (!commit) { replyTextEdit(page, request, result, null); return; }
                ApplicationManager.getApplication().invokeLater(() -> {
                    if (disposed || project.isDisposed() || page != previewPage || file != currentFile || !textEditing) return;
                    try {
                        WriteCommandAction.writeCommandAction(project).withName(markdown ? "Edit Markdown Text" : mermaid ? "Edit Mermaid Text" : "Edit PlantUML Text").run(() -> {
                            Document document = FileDocumentManager.getInstance().getDocument(file);
                            if (document == null || !document.isWritable()) throw new IllegalStateException("The source document is read-only");
                            if (document.getModificationStamp() != stamp || !document.getText().equals(content)) throw new IllegalStateException("Source changed during validation. Your draft has been kept.");
                            java.util.List<SourceEditPlan.Replacement> edits = new java.util.ArrayList<>();
                            if (result.has("changes")) {
                                for (var element : result.getAsJsonArray("changes")) {
                                    JsonObject item = element.getAsJsonObject();
                                    edits.add(new SourceEditPlan.Replacement(item.get("from").getAsInt(), item.get("to").getAsInt(),
                                        item.get("expected").getAsString(), item.get("replacement").getAsString()));
                                }
                            } else {
                                edits.add(new SourceEditPlan.Replacement(result.get("from").getAsInt(), result.get("to").getAsInt(),
                                    result.get("expected").getAsString(), result.get("replacement").getAsString()));
                            }
                            // Validate the entire plan before the first mutation; one command owns all ranges.
                            for (SourceEditPlan.Replacement item : SourceEditPlan.validate(content, edits)) {
                                document.replaceString(item.from(), item.to(), item.replacement());
                            }
                        });
                        JsonObject response = new JsonObject(); response.addProperty("committed", true);
                        replyTextEdit(page, request, response, null);
                    } catch (Exception failure) { replyTextEdit(page, request, null, rootMessage(failure)); }
                });
            });
        });
    }

    private void replyTextEdit(long page, String request, @Nullable JsonObject response, @Nullable String error) {
        replyPreviewRequest(page, request, response, error, "markdownInteractReceiveTextEdit");
    }

    private void replyPreviewRequest(long page, String request, @Nullable JsonObject response, @Nullable String error, String callback) {
        ApplicationManager.getApplication().invokeLater(() -> {
            if (disposed || page != previewPage) return;
            JsonObject payload = response == null ? new JsonObject() : response;
            if (error != null) payload.addProperty("error", error);
            browser.getCefBrowser().executeJavaScript("window." + callback + "&&window." + callback + "("
                + GSON.toJson(request) + "," + GSON.toJson(payload) + ");", browser.getCefBrowser().getURL(), 0);
        });
    }

    private static String resourceText(String name) {
        try (InputStream source = MarkdownInteractHtmlPanel.class.getResourceAsStream("/markdown-interact/" + name)) {
            if (source == null) throw new IOException("Missing preview resource: " + name);
            return new String(source.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException error) { throw new IllegalStateException(error); }
    }

    private void syncEditor(int offset, int line) {
        previewSourceLine = line;
        ApplicationManager.getApplication().invokeLater(() -> scrollListeners.forEach(listener -> listener.onScroll(offset)));
    }

    private void navigateToSource(JsonObject event) {
        if (project == null || currentFile == null) return;
        VirtualFile file = currentFile;
        String content = renderedContent;
        long page = previewPage;
        int line = Math.max(0, event.get("line").getAsInt() - 1);
        ApplicationManager.getApplication().invokeLater(() -> {
            if (disposed || project.isDisposed() || !file.isValid() || file != currentFile || page != previewPage) return;
            // Source navigation scrolls the editor and triggers Markdown's
            // editor-to-preview callback. Keep that callback from moving the
            // diagram away from the node the user just clicked.
            suppressEditorToPreviewUntil = System.currentTimeMillis() + SYNC_SUPPRESSION_MILLIS;
            sourceScrollAlarm.cancelAllRequests();
            Editor editor = FileEditorManager.getInstance(project).openTextEditor(new OpenFileDescriptor(project, file, line, 0), true);
            if (editor == null || editor.isDisposed()) return;
            Document document = editor.getDocument();
            int targetLine = Math.min(line, document.getLineCount() - 1);
            int from = document.getLineStartOffset(targetLine), to = document.getLineEndOffset(targetLine);
            if (event.has("from") && event.has("to")) {
                int start = event.get("from").getAsInt(), end = event.get("to").getAsInt();
                SourceEditPlan.Range range = SourceEditPlan.relocate(content, document.getText(), start, end);
                if (range != null) { from = range.from(); to = range.to(); }
            }
            editor.getCaretModel().moveToOffset(from);
            editor.getSelectionModel().setSelection(from, to);
            editor.getScrollingModel().scrollToCaret(ScrollType.CENTER);
            editor.getScrollingModel().runActionOnScrollingFinished(() ->
                suppressEditorToPreviewUntil = System.currentTimeMillis() + SYNC_SUPPRESSION_MILLIS);
            ToolWindowManager.getInstance(project).activateEditorComponent();
            IdeFocusManager focus = IdeFocusManager.getInstance(project);
            focus.doWhenFocusSettlesDown(() -> {
                if (!disposed && !project.isDisposed() && file == currentFile && page == previewPage && !editor.isDisposed()) {
                    focus.requestFocus(editor.getContentComponent(), true);
                }
            });
        });
    }

    private void openLink(String href) {
        if (project == null) { BrowserUtil.browse(href); return; }
        try {
            URI uri = URI.create(href);
            if (uri.getScheme() != null && !uri.getScheme().equals("file")) { BrowserUtil.browse(uri); return; }
            Path target = uri.getScheme() == null ? Path.of(currentFile.getParent().getPath()).resolve(href) : Path.of(uri);
            VirtualFile file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(target.normalize());
            if (file != null) ApplicationManager.getApplication().invokeLater(() -> new OpenFileDescriptor(project, file).navigate(true));
        } catch (Exception error) { BrowserUtil.browse(href); }
    }

    private void executeScroll(int offset, boolean smooth) {
        previewSourceOffset = offset;
        browser.getCefBrowser().executeJavaScript(scrollScript(offset, smooth), browser.getCefBrowser().getURL(), 0);
    }

    private boolean isPreviewResource(String path) {
        if (project == null || project.getBasePath() == null || !path.startsWith(project.getBasePath())) return false;
        String lower = path.toLowerCase();
        return lower.endsWith(".puml") || lower.endsWith(".plantuml") || lower.endsWith(".iuml") || lower.endsWith(".css")
            || lower.endsWith(".svg") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".gif");
    }

    private String scrollScript(int offset, boolean smooth) {
        return "if(window.markdownInteractSyncToSourceOffset){window.markdownInteractSyncToSourceOffset(" + offset + "," + smooth
            + ");}else{window.__markdownInteractPendingScroll={offset:" + offset + ",smooth:" + smooth + "};}";
    }

    private static int sourceLineForOffset(VirtualFile file, int offset) {
        return ReadAction.compute(() -> {
            Document document = FileDocumentManager.getInstance().getDocument(file);
            if (document == null) return 1;
            return document.getLineNumber(Math.max(0, Math.min(offset, document.getTextLength()))) + 1;
        });
    }

    private static void logEditorScrollInput(String source, VirtualFile file, int offset) {
        LOG.info("Markdown Interact scroll input: source=" + source + ", offset=" + offset
            + ", line=" + sourceLineForOffset(file, offset) + ", file=" + file.getPath());
    }

    private void showError(long generation, String message) {
        ApplicationManager.getApplication().invokeLater(() -> {
            if (disposed || generation != renderGeneration.get()) return;
            if (!hasSuccessfulRender) loadPreviewHtml(messagePage(message, true));
        });
    }

    private void loadPreviewHtml(String html) {
        previewUrl = Path.of(System.getProperty("java.io.tmpdir"), "markdown-interact-preview-" + UUID.randomUUID() + ".html").toUri().toString();
        browser.loadHTML(html, previewUrl);
    }

    private static String rootMessage(Throwable error) { while (error.getCause() != null) error = error.getCause(); return error.getMessage() == null ? error.toString() : error.getMessage(); }
    private static String messagePage(String message, boolean error) { return "<!doctype html><body style='font-family:sans-serif;padding:32px;color:" + (error ? "#b42318" : "#666") + "'><pre style='white-space:pre-wrap'>" + escapeHtml(message) + "</pre></body>"; }
    private static String escapeHtml(String value) { return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"); }
}
