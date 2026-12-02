package com.github.markdowninteract;

import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.ui.jcef.JBCefApp;
import org.intellij.plugins.markdown.ui.preview.MarkdownHtmlPanel;
import org.intellij.plugins.markdown.ui.preview.MarkdownHtmlPanelProvider;
import org.jetbrains.annotations.NotNull;

public final class MarkdownInteractHtmlPanelProvider extends MarkdownHtmlPanelProvider {
    private static final ProviderInfo INFO = new ProviderInfo(
        "Markdown Interact",
        MarkdownInteractHtmlPanelProvider.class.getName()
    );

    @Override
    public @NotNull MarkdownHtmlPanel createHtmlPanel() {
        return new MarkdownInteractHtmlPanel(null, null);
    }

    @Override
    public @NotNull MarkdownHtmlPanel createHtmlPanel(@NotNull Project project, @NotNull VirtualFile virtualFile) {
        return new MarkdownInteractHtmlPanel(project, virtualFile);
    }

    @Override
    public @NotNull AvailabilityInfo isAvailable() {
        return JBCefApp.isSupported() ? AvailabilityInfo.AVAILABLE : AvailabilityInfo.UNAVAILABLE;
    }

    @Override
    public @NotNull ProviderInfo getProviderInfo() {
        return INFO;
    }
}
