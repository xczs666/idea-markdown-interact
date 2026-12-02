package com.github.markdowninteract;

import com.intellij.openapi.options.Configurable;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.ui.Messages;
import com.intellij.openapi.ui.TextFieldWithBrowseButton;
import com.intellij.openapi.fileChooser.FileChooserDescriptorFactory;
import com.intellij.ui.components.JBTextField;
import com.intellij.ui.components.JBCheckBox;
import com.intellij.util.ui.FormBuilder;
import org.jetbrains.annotations.Nls;
import org.jetbrains.annotations.Nullable;

import javax.swing.JComponent;
import javax.swing.JPanel;
import javax.swing.JComboBox;
import javax.swing.JButton;
import javax.swing.Box;
import java.util.Objects;

public final class MarkdownInteractConfigurable implements Configurable {
    private TextFieldWithBrowseButton nodePath;
    private TextFieldWithBrowseButton crossnoteModulePath;
    private TextFieldWithBrowseButton plantUmlJarPath;
    private JBTextField refreshDelay;
    private JBTextField renderTimeout;
    private JBCheckBox floatingTocEnabled;
    private JComboBox<String> floatingTocPosition;
    private JBTextField floatingTocWidth;
    private JPanel panel;

    @Override
    public @Nls String getDisplayName() {
        return "Markdown Interact";
    }

    @Override
    public @Nullable JComponent createComponent() {
        nodePath = new TextFieldWithBrowseButton();
        nodePath.addBrowseFolderListener(
            "Select Node Executable",
            null,
            null,
            FileChooserDescriptorFactory.createSingleFileDescriptor()
        );

        crossnoteModulePath = new TextFieldWithBrowseButton();
        crossnoteModulePath.addBrowseFolderListener(
            "Select Crossnote Module Directory",
            null,
            null,
            FileChooserDescriptorFactory.createSingleFolderDescriptor()
        );

        plantUmlJarPath = new TextFieldWithBrowseButton();
        plantUmlJarPath.addBrowseFolderListener(
            "Select PlantUML JAR",
            null,
            null,
            FileChooserDescriptorFactory.createSingleFileDescriptor("jar")
        );

        refreshDelay = new JBTextField();
        renderTimeout = new JBTextField();
        floatingTocEnabled = new JBCheckBox("Show floating table of contents");
        floatingTocPosition = new JComboBox<>(new String[]{"right", "left"});
        floatingTocWidth = new JBTextField();
        JButton testRuntime = new JButton("Test Runtime");
        testRuntime.addActionListener(event -> MarkdownInteractRuntimeService.getInstance().checkRuntime().whenComplete((result, error) ->
            ApplicationManager.getApplication().invokeLater(() -> {
                if (error == null) Messages.showInfoMessage(result, "Markdown Interact Runtime");
                else Messages.showErrorDialog(rootMessage(error), "Markdown Interact Runtime");
            })));
        JButton installRuntime = new JButton("Extract/Repair Bundled Runtime");
        installRuntime.addActionListener(event -> MarkdownInteractRuntimeService.getInstance().repairBundledRuntime().whenComplete((result, error) ->
            ApplicationManager.getApplication().invokeLater(() -> {
                if (error == null) { reset(); Messages.showInfoMessage("Bundled runtime extracted to " + result, "Markdown Interact Runtime"); }
                else Messages.showErrorDialog(rootMessage(error), "Markdown Interact Runtime");
            })));
        Box runtimeActions = Box.createHorizontalBox();
        runtimeActions.add(testRuntime);
        runtimeActions.add(Box.createHorizontalStrut(8));
        runtimeActions.add(installRuntime);
        panel = FormBuilder.createFormBuilder()
            .addLabeledComponent("Node executable (blank = auto-detect):", nodePath)
            .addLabeledComponent("Crossnote module directory (advanced override; blank = bundled):", crossnoteModulePath)
            .addLabeledComponent("PlantUML JAR (advanced override; blank = bundled):", plantUmlJarPath)
            .addComponent(runtimeActions)
            .addLabeledComponent("Refresh delay (ms):", refreshDelay)
            .addLabeledComponent("Render timeout (ms):", renderTimeout)
            .addComponent(floatingTocEnabled)
            .addLabeledComponent("Floating TOC position:", floatingTocPosition)
            .addLabeledComponent("Floating TOC width:", floatingTocWidth)
            .addComponentFillVertically(new JPanel(), 0)
            .getPanel();
        reset();
        return panel;
    }

    @Override
    public boolean isModified() {
        MarkdownInteractSettings.StateData state = MarkdownInteractSettings.getInstance().getState();
        return !Objects.equals(nodePath.getText(), state.nodePath)
            || !Objects.equals(crossnoteModulePath.getText(), state.crossnoteModulePath)
            || !Objects.equals(plantUmlJarPath.getText(), state.plantUmlJarPath)
            || parseInt(refreshDelay, 300, 100, 5000) != state.refreshDelayMillis
            || parseInt(renderTimeout, 30000, 1000, 120000) != state.renderTimeoutMillis
            || floatingTocEnabled.isSelected() != state.floatingTocEnabled
            || !Objects.equals(floatingTocPosition.getSelectedItem(), state.floatingTocPosition)
            || parseInt(floatingTocWidth, 300, 220, 520) != state.floatingTocWidth;
    }

    @Override
    public void apply() {
        MarkdownInteractSettings.StateData state = MarkdownInteractSettings.getInstance().getState();
        state.nodePath = nodePath.getText().trim();
        state.crossnoteModulePath = crossnoteModulePath.getText().trim();
        state.plantUmlJarPath = plantUmlJarPath.getText().trim();
        state.refreshDelayMillis = parseInt(refreshDelay, 300, 100, 5000);
        state.renderTimeoutMillis = parseInt(renderTimeout, 30000, 1000, 120000);
        state.floatingTocEnabled = floatingTocEnabled.isSelected();
        state.floatingTocPosition = selected(floatingTocPosition);
        state.floatingTocWidth = parseInt(floatingTocWidth, 300, 220, 520);
        MarkdownInteractRuntimeService.getInstance().restart();
    }

    @Override
    public void reset() {
        if (nodePath == null) {
            return;
        }
        MarkdownInteractSettings.StateData state = MarkdownInteractSettings.getInstance().getState();
        nodePath.setText(state.nodePath);
        crossnoteModulePath.setText(state.crossnoteModulePath);
        plantUmlJarPath.setText(state.plantUmlJarPath);
        refreshDelay.setText(Integer.toString(state.refreshDelayMillis));
        renderTimeout.setText(Integer.toString(state.renderTimeoutMillis));
        floatingTocEnabled.setSelected(state.floatingTocEnabled);
        floatingTocPosition.setSelectedItem(state.floatingTocPosition);
        floatingTocWidth.setText(Integer.toString(state.floatingTocWidth));
    }

    @Override
    public void disposeUIResources() {
        panel = null;
        nodePath = null;
        crossnoteModulePath = null;
        plantUmlJarPath = null;
        refreshDelay = null;
    }

    private static int parseInt(JBTextField field, int fallback, int minimum, int maximum) {
        try {
            return Math.max(minimum, Math.min(maximum, Integer.parseInt(field.getText().trim())));
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    private static String selected(JComboBox<String> comboBox) {
        Object value = comboBox.getSelectedItem();
        return value == null ? "" : value.toString();
    }

    private static String rootMessage(Throwable error) {
        while (error.getCause() != null) error = error.getCause();
        return error.getMessage() == null ? error.toString() : error.getMessage();
    }
}
