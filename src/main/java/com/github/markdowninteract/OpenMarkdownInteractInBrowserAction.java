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
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.vfs.VirtualFile;
import org.jetbrains.annotations.NotNull;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

public final class OpenMarkdownInteractInBrowserAction extends AnAction {
    @Override
    public void update(@NotNull AnActionEvent event) {
        VirtualFile file = event.getData(CommonDataKeys.VIRTUAL_FILE);
        event.getPresentation().setEnabledAndVisible(isMarkdown(file));
    }

    @Override
    public @NotNull ActionUpdateThread getActionUpdateThread() {
        return ActionUpdateThread.BGT;
    }

    @Override
    public void actionPerformed(@NotNull AnActionEvent event) {
        VirtualFile file = event.getData(CommonDataKeys.VIRTUAL_FILE);
        if (!isMarkdown(file)) {
            return;
        }
        Editor editor = event.getData(CommonDataKeys.EDITOR);
        String content;
        if (editor != null) {
            Document document = editor.getDocument();
            content = ReadAction.compute(document::getText);
        } else {
            try {
                content = Files.readString(Path.of(file.getPath()), StandardCharsets.UTF_8);
            } catch (Exception readError) {
                notifyError(rootMessage(readError));
                return;
            }
        }

        MarkdownInteractRuntimeService.getInstance()
            .renderForBrowser(file.getPath(), content)
            .whenComplete((html, error) -> {
                if (error != null) {
                    notifyError(rootMessage(error));
                    return;
                }
                try {
                    Path output = browserOutputPath(file);
                    Files.createDirectories(output.getParent());
                    Files.writeString(output, html, StandardCharsets.UTF_8);
                    ApplicationManager.getApplication().invokeLater(() -> BrowserUtil.browse(output.toUri()));
                } catch (Exception writeError) {
                    notifyError(rootMessage(writeError));
                }
            });
    }

    private static Path browserOutputPath(VirtualFile file) {
        String baseName = file.getNameWithoutExtension().replaceAll("[^A-Za-z0-9._-]", "_");
        String pathHash = Integer.toUnsignedString(file.getPath().hashCode(), 16);
        return MarkdownInteractRuntimeService.systemDirectory().resolve("browser")
            .resolve(baseName + "-" + pathHash + ".html");
    }

    private static boolean isMarkdown(VirtualFile file) {
        if (file == null || file.isDirectory()) {
            return false;
        }
        String extension = file.getExtension();
        return extension != null && (extension.equalsIgnoreCase("md") || extension.equalsIgnoreCase("markdown"));
    }

    private static void notifyError(String message) {
        ApplicationManager.getApplication().invokeLater(() ->
            NotificationGroupManager.getInstance()
                .getNotificationGroup("Markdown Interact")
                .createNotification("Unable to open Markdown Interact preview", message, NotificationType.ERROR)
                .notify(null)
        );
    }

    private static String rootMessage(Throwable error) {
        Throwable current = error;
        while (current.getCause() != null) {
            current = current.getCause();
        }
        return current.getMessage() != null ? current.getMessage() : current.toString();
    }
}
