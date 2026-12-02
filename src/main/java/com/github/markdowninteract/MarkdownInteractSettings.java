package com.github.markdowninteract;

import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.components.PersistentStateComponent;
import com.intellij.openapi.components.State;
import com.intellij.openapi.components.Storage;
import org.jetbrains.annotations.NotNull;

@State(name = "MarkdownInteractSettings", storages = @Storage("markdownInteract.xml"))
public final class MarkdownInteractSettings implements PersistentStateComponent<MarkdownInteractSettings.StateData> {
    public static final class StateData {
        public String nodePath = "";
        public String crossnoteModulePath = "";
        public String plantUmlJarPath = "";
        public int refreshDelayMillis = 300;
        public int renderTimeoutMillis = 30000;
        public boolean floatingTocEnabled = true;
        public String floatingTocPosition = "right";
        public int floatingTocWidth = 300;
    }

    private StateData state = new StateData();

    public static MarkdownInteractSettings getInstance() {
        return ApplicationManager.getApplication().getService(MarkdownInteractSettings.class);
    }

    @Override
    public @NotNull StateData getState() {
        return state;
    }

    @Override
    public void loadState(@NotNull StateData state) {
        this.state = state;
    }
}
