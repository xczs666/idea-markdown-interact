package com.github.markdowninteract;

import com.intellij.ide.BrowserUtil;
import com.intellij.openapi.actionSystem.ActionUpdateThread;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.CommonDataKeys;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.vfs.VirtualFile;
import org.jetbrains.annotations.NotNull;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

public final class ExportMarkdownInteractPdfAction extends AnAction {
    private static final List<String> CHROME_PATHS = List.of(
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Chromium.app/Contents/MacOS/Chromium"
    );

    @Override public void update(@NotNull AnActionEvent event) { event.getPresentation().setEnabledAndVisible(ExportMarkdownInteractHtmlAction.isMarkdown(event.getData(CommonDataKeys.VIRTUAL_FILE))); }
    @Override public @NotNull ActionUpdateThread getActionUpdateThread() { return ActionUpdateThread.BGT; }

    @Override
    public void actionPerformed(@NotNull AnActionEvent event) {
        VirtualFile file = event.getData(CommonDataKeys.VIRTUAL_FILE);
        if (!ExportMarkdownInteractHtmlAction.isMarkdown(file)) return;
        String content = ExportMarkdownInteractHtmlAction.content(event, file);
        if (content == null) return;
        try {
            Path chrome = CHROME_PATHS.stream().map(Path::of).filter(Files::isExecutable).findFirst()
                .orElseThrow(() -> new IllegalStateException("Chrome, Edge, or Chromium was not found"));
            Path cache = MarkdownInteractRuntimeService.systemDirectory().resolve("pdf");
            Path input = Path.of(file.getPath());
            Path output = input.resolveSibling(file.getNameWithoutExtension() + ".pdf");
            MarkdownInteractRuntimeService.getInstance().exportPdf(file.getPath(), content, chrome, output, cache).whenComplete((result, error) -> {
                if (error != null) ExportMarkdownInteractHtmlAction.notifyError(error);
                else ApplicationManager.getApplication().invokeLater(() -> BrowserUtil.browse(output.toUri()));
            });
        } catch (Exception error) { ExportMarkdownInteractHtmlAction.notifyError(error); }
    }
}
