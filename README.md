# Markdown Interact

[Source](https://github.com/xczs666/idea-markdown-interact) ·
[Issues](https://github.com/xczs666/idea-markdown-interact/issues) ·
[Privacy](PRIVACY.md) · [MIT license](LICENSE)

The repository and Gradle project are named `idea-markdown-interact`. The plugin
directory, JAR and installable ZIP use `markdown-interact`; the IDEA display name
is Markdown Interact. The plugin ID is `com.github.markdowninteract`.

Interactive Markdown previews for IntelliJ IDEA, powered by Crossnote. PlantUML and Mermaid code fences render as inline SVG, with source navigation and text editing inside IDEA.

## Install and enable

1. Install **Markdown Interact** from the JetBrains Marketplace, or use
   **Settings → Plugins → ⚙ → Install Plugin from Disk…** with the release ZIP.
   Restart IDEA if prompted.
2. Open **Settings → Languages & Frameworks → Markdown** (macOS: **IntelliJ IDEA → Settings…**).
3. Set **Preview rendering engine** to **Markdown Interact**, then click **Apply → OK**.
   Older IDEA versions call this setting **Preview providers**.
4. Open a `.md` file and select **Editor and Preview** or **Preview** in the editor toolbar.

**Installing the plugin does not automatically change IDEA's preview rendering
engine. This selection is required to use the interactive preview.** Runtime
paths can be changed under **Settings → Tools → Markdown Interact** if needed.

See the [installation and usage guide](docs/getting-started.md) for the complete
steps, screenshots and editing shortcuts.

![Markdown Interact preview](docs/screenshots/preview-overview.png)

The screenshots use the [synthetic demo document](docs/examples/preview-demo.md).
They show the actual preview renderer; IDE chrome is not included.

The preview also includes a collapsible floating table of contents. Dragging it while expanded or collapsed saves its latest position; reopening preserves that position and restores the expanded dimensions, adjusting only as needed to remain inside the viewport. Markdown editor context menus provide `使用 Markdown Interact 在浏览器中打开` for rendering the current unsaved content in the default browser.

An additional context-menu action exports PDF without the floating table of contents. The preview supports bidirectional source navigation, local Markdown links, active TOC highlighting, PlantUML SVG copying, resource refresh, and preservation of scroll and expanded-section state.

## Edit PlantUML text

In the IDEA preview, double-click a PlantUML label to edit its complete text field. Enter inserts a newline, Command+Enter or Ctrl+Enter submits, and Esc cancels. A successful submission updates the current editor document through one IDEA undoable command and refreshes the diagram at the current preview position.

Single-click a PlantUML label, or a diagram shape/arrow containing one label, to locate and select the verified text field in the source. Repeated labels retain their own source positions. A label without a verified local source field falls back to its PlantUML fence. A pending single-click location is canceled when another click or double click takes over.

The editor verifies the label's source with renderer probes before opening the field and validates the proposed diagram before writing. Repeated labels are bound to their actual source ranges. Quoted names retain aliases, and rich text retains its existing formatting. If the source or an included dependency changes, submission is rejected and the input stays available to copy. Preview replacement is paused while the text editor is open; close it to resume refreshing. Drafts last only for the current preview session.

Generated text, ambiguous fields, and fields from includes or Markdown containers without a verified local source range offer source navigation. The standalone browser view and HTML/PDF exports remain static. The mapping and validation logic is adapted from `obsidian-diagram-ink` under its MIT license.

## Edit Markdown text

Double-click a paragraph, heading, list item, quotation, table, or ordinary code block in the IDEA preview to edit its original Markdown fragment. Formatting markers, links, task markers, indentation, and quotation prefixes remain visible in the input so they can be retained or edited. Tables open as a complete Markdown table. Command+Enter or Ctrl+Enter submits; Esc cancels. Writes use the same document conflict checks and undoable command as diagram edits, preserving the document's line endings.

The renderer binds fragments only while it can verify the preprocessed source lines against the current Markdown. TOC, images, front matter, and one-line import placeholders retain surrounding source mappings; generated/imported content and raw HTML have no writable local fragment. An unsupported preprocessing rewrite leaves content from that point available through source navigation instead of assigning guessed ranges. Standalone browser views and exports contain no editing metadata.

`定位源码` closes the text editor without submitting its draft, then focuses the source editor, places the caret, selects the corresponding fragment, and centers it in view. The preview stays at the clicked position during source navigation; subsequent manual editor scrolling continues to synchronize normally. Ordinary preview clicks select the corresponding source line. Single-click links retain their navigation behavior; double-click Markdown links to edit the containing fragment.

## Edit Mermaid text

Write a fenced `mermaid` block. Single-click a label to select its verified source field; double-click to edit it with the same keyboard shortcuts as PlantUML. `A["审批"] --> B` edits `审批` while preserving `A`. For `A --> B`, editing `A` renames that identifier and its verified references within the current diagram, in one undoable operation. A caption containing several independent source fields offers a field selector.

Mermaid `12.4.0` and the official ZenUML extension are bundled locally. All 38 registered diagram detectors have render fixtures, covering 34 semantic families and 44 syntax/layout variants. Editing uses the pinned renderer's semantic model and two independent rendering probes before accepting a source binding; ambiguous or unverified fields keep source navigation available. Mapping failures are reported as implementation gaps, separately from generated output.

Automatically generated numbering, calculated totals/percentages, coordinate ticks, default template captions and renderer information locate their related source and explain why they cannot be edited directly. Browser/HTML/PDF output is static. PDF export waits for diagrams, images and fonts; failures preserve the previous PDF. See [Mermaid coverage, architecture and validation](docs/mermaid-support.md) for the field matrix, limitations and reproducible tests.

## Requirements

- IntelliJ IDEA 2022.3–2026.1 (builds 223 through 261.*), with the bundled Markdown plugin and JCEF
- macOS on Apple Silicon or Intel; use the universal ZIP
- Node.js 18 or later; npm is not required after the plugin is built
- Write access to the IDEA system directory

Each universal macOS plugin ZIP bundles Crossnote `0.9.31`, PlantUML `1.2026.6`, Mermaid `12.4.0`, the ZenUML extension `1.0.1`, and the locked npm dependency tree. On first render the plugin extracts those resources, without executing npm or accessing the network, under the current IDEA system directory:

```text
<IDEA system>/markdown-interact/runtime/bundled
```

The plugin auto-detects Node.js from `PATH` and common Homebrew, Volta, asdf, and nvm locations. Node must be version 18 or later; the universal package accepts both arm64 and x64 Node.js processes. Crossnote and PlantUML paths remain available only as advanced overrides under `Settings → Tools → Markdown Interact`.

PDF export remains macOS-only and requires Google Chrome, Microsoft Edge, or Chromium in one of the paths currently detected by the plugin.

## Build

```bash
./build-plugin.sh
# or explicitly: ./build-plugin.sh universal
# legacy separate packages: ./build-plugin.sh all
```

The installable Marketplace candidate is `build/releases/markdown-interact-<version>-macos-universal.zip`. Building requires JDK 17+, Node.js 22.9+ with npm 11.20.0, and network access to resolve the locked build-time dependencies and the IDEA 2022.3.3 platform baseline. CI pins this npm version to use the same lockfile resolver as the validated local build; the installed plugin still supports Node.js 18+. The package keeps only the Crossnote runtime files used by this plugin: source maps, declarations, documentation, the editor bundle, the Qiniu upload path, and the Sharp native image path are omitted from the installable ZIP. The generated runtime notice is included in the plugin JAR as `META-INF/THIRD_PARTY_NOTICES.md`.

The Gradle wrapper pins the build tool version. Run `./gradlew verifyPluginStructure verifyPlugin` for structure and API verification against IDEA 2023.3.8. The compile baseline remains IDEA 2022.3.3; the Gradle verifier's IDE resolver requires 2023.3 or later. To check an installed IDE instead, pass `-PverificationIdePath=/path/to/IDE`. API verification does not replace live interaction testing. Intel hardware, Windows, Linux and remote development have not been validated.

Original plugin code is MIT-licensed. Third-party licenses and corresponding source archives are included in the plugin JAR; see [third-party notices](THIRD_PARTY_NOTICES.md). Read [Privacy](PRIVACY.md) before previewing sensitive documents: local rendering can still load resources referenced by the document.

For rendering smoke tests, run `./test-sidecar.sh`. The text editing regression suite uses a local Crossnote installation, the pinned PlantUML JAR, Java 17+, and Google Chrome:

```bash
CROSSNOTE_MODULE_PATH=/path/to/node_modules/crossnote \
PLANTUML_JAR=/path/to/plantuml-1.2026.6.jar \
node --test tests/plantuml-editing.test.cjs
```

`MARKDOWN_INTERACT_TEST_BROWSER` overrides the default macOS Chrome executable path. Tests use temporary Markdown files and a separate headless browser. They cover diagram and Markdown source mapping, conflict rejection, includes, multiline/repeated text, formatting, lists, tables, code, CRLF, source-navigation ranges, IME input, and browser editing gestures. They do not exercise IDEA's live focus, caret, document, undo, or scroll integration.

## Replacing an earlier local build

Version 0.1.9 uses the new plugin ID `com.github.markdowninteract`. It is a separate
plugin from earlier local builds, rather than an automatic update. Uninstall the
previous plugin, install the new package, restart when prompted, and select
**Markdown Interact** again in the Markdown preview settings.

Plugin packages, actions, notifications, saved settings and preview resources now
use Markdown Interact identities. Previous settings are not imported; re-enter
custom runtime paths if needed. Managed runtime, browser output and PDF caches
still use `<IDEA system>/markdown-interact`. Old cache directories are untouched.
Crossnote remains the third-party rendering engine, so its package name,
configuration fields, source tokens and license notices retain their real names.
