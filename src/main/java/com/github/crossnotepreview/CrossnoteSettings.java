package com.github.crossnotepreview;

import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.components.PersistentStateComponent;
import com.intellij.openapi.components.State;
import com.intellij.openapi.components.Storage;
import org.jetbrains.annotations.NotNull;

@State(name = "CrossnotePreviewSettings", storages = @Storage("crossnotePreview.xml"))
public final class CrossnoteSettings implements PersistentStateComponent<CrossnoteSettings.StateData> {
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

    public static CrossnoteSettings getInstance() {
        return ApplicationManager.getApplication().getService(CrossnoteSettings.class);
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
