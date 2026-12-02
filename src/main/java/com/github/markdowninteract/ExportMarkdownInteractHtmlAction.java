package com.github.markdowninteract;

import com.intellij.ide.BrowserUtil;
import com.intellij.notification.NotificationGroupManager;
import com.intellij.notification.NotificationType;
import com.intellij.openapi.actionSystem.ActionUpdateThread;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.CommonDataKeys;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.application.ReadAction;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.vfs.VirtualFile;
import org.jetbrains.annotations.NotNull;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

public final class ExportMarkdownInteractHtmlAction extends AnAction {
    @Override public void update(@NotNull AnActionEvent event) { event.getPresentation().setEnabledAndVisible(isMarkdown(event.getData(CommonDataKeys.VIRTUAL_FILE))); }
    @Override public @NotNull ActionUpdateThread getActionUpdateThread() { return ActionUpdateThread.BGT; }

    @Override
    public void actionPerformed(@NotNull AnActionEvent event) {
        VirtualFile file = event.getData(CommonDataKeys.VIRTUAL_FILE);
        if (!isMarkdown(file)) return;
        String content = content(event, file);
        if (content == null) return;
        MarkdownInteractRuntimeService.getInstance().renderForBrowser(file.getPath(), content).whenComplete((html, error) -> {
            if (error != null) { notifyError(error); return; }
            try {
                Path input = Path.of(file.getPath());
                Path output = input.resolveSibling(file.getNameWithoutExtension() + ".html");
                Files.writeString(output, html, StandardCharsets.UTF_8);
                ApplicationManager.getApplication().invokeLater(() -> BrowserUtil.browse(output.toUri()));
            } catch (Exception writeError) { notifyError(writeError); }
        });
    }

    static String content(AnActionEvent event, VirtualFile file) {
        try {
            Editor editor = event.getData(CommonDataKeys.EDITOR);
            return editor == null ? Files.readString(Path.of(file.getPath())) : ReadAction.compute(editor.getDocument()::getText);
        } catch (Exception error) { notifyError(error); return null; }
    }

    static boolean isMarkdown(VirtualFile file) {
        String extension = file == null ? null : file.getExtension();
        return extension != null && (extension.equalsIgnoreCase("md") || extension.equalsIgnoreCase("markdown"));
    }

    static void notifyError(Throwable error) {
        while (error.getCause() != null) error = error.getCause();
        String message = error.getMessage() == null ? error.toString() : error.getMessage();
        ApplicationManager.getApplication().invokeLater(() -> NotificationGroupManager.getInstance().getNotificationGroup("Markdown Interact")
            .createNotification("Markdown Interact export failed", message, NotificationType.ERROR).notify(null));
    }
}
