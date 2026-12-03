# Install and use Markdown Interact

Markdown Interact adds source navigation and text editing to Markdown previews in
IntelliJ IDEA. The current package supports macOS on Apple Silicon and Intel,
IDEA 2022.3 or later, the bundled Markdown plugin, and Node.js 18 or later. Intel
hardware acceptance has not been performed.

## Install

1. Open **Settings → Plugins → Marketplace**, search for **Markdown Interact**,
   and click **Install**. Restart the IDE if prompted.
2. While the first Marketplace version is under review, download the universal
   ZIP from [GitHub Releases](https://github.com/xczs666/idea-markdown-interact/releases)
   and use **Settings → Plugins → ⚙ → Install Plugin from Disk…** instead.
3. Leave the bundled **Markdown** plugin enabled.

After installation, the **Installed** tab should list Markdown Interact as
enabled. This screenshot shows the installed 0.1.8 plugin in IDEA 2022.3.3:

![Verify that Markdown Interact is installed and enabled](screenshots/install-plugin.png)

## Select the preview engine

1. Open **Settings → Languages & Frameworks → Markdown**.
2. Set **Preview rendering engine** to **Markdown Interact**. Older IDEA versions
   call this setting **Preview providers**.
3. Click **Apply → OK**.
4. Open a `.md` file and choose **Editor and Preview** or **Preview** in the editor
   toolbar.

**Installing the plugin does not select its preview engine automatically.**

The actual IDEA 2022.3.3 settings below use the older **Preview providers** label.
Select **Markdown Interact** and the **Editor and Preview** layout:

![Select Markdown Interact in the Markdown preview settings](screenshots/enable-preview-engine.png)

## Try the preview

Open the [synthetic demo document](examples/preview-demo.md). It contains a
Mermaid flowchart, a PlantUML sequence diagram and ordinary Markdown text.

![Mermaid, PlantUML and the floating table of contents](screenshots/preview-overview.png)

The overview shows the actual preview renderer. The document contains only
synthetic examples; no IDE chrome or private project content is included.

## Navigate and edit

- **Single-click** a diagram label to locate and select its verified source field.
- **Double-click** a diagram label or ordinary Markdown text to open its editor.
- **⌘+Enter / Ctrl+Enter** applies an edit; **Enter** inserts a new line;
  **Esc** cancels. Use the IDE's Undo command to undo an applied edit.
- **定位源码 (Locate source)** closes the editing box and focuses the source
  without submitting the draft.
- Generated or ambiguous diagram labels locate related source and explain when
  direct editing is unavailable.

![Double-click a Mermaid label to open its text editor](screenshots/preview-edit-label.png)

The label editor screenshot uses the actual renderer and editing UI with a local
test bridge. It demonstrates the editing controls without IDE chrome. Standalone
browser exports remain static.

## Export and troubleshoot

Right-click a Markdown editor to open a static browser preview or export a PDF.
PDF export requires an installed Chrome, Edge or Chromium browser. Browser, HTML
and PDF output do not include the IDE's editing controls.

If rendering cannot start, check **Settings → Tools → Markdown Interact** and
the detected Node.js executable. The rendering dependencies are bundled and
extracted locally; npm is not needed after installation.

Windows, Linux and remote development have not been validated. Rendering runs in
local processes; documents may load local or remote resources they reference.
