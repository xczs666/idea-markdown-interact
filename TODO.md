# Markdown Interact TODO

## Completed MVP

- [x] Register `Markdown Interact` as an IntelliJ Markdown Preview Provider.
- [x] Render unsaved editor content through a persistent Markdown Interact renderer.
- [x] Render PlantUML code fences as inline SVG.
- [x] Reuse Crossnote GitHub preview and code themes.
- [x] Resolve local images and relative resources from the Markdown directory.
- [x] Debounce edits and discard stale render results.
- [x] Preserve the last successful preview when a later render fails.
- [x] Provide Node, Crossnote, PlantUML, and refresh-delay settings.
- [x] Support editor-to-preview source-line scrolling.
- [x] Provide an editor context-menu action to open the current Markdown in a browser.
- [x] Show a collapsible floating table of contents.

## Phase 2: Navigation

- [x] Synchronize preview scrolling back to the editor.
- [x] Navigate to Markdown source when preview content is clicked.
- [x] Open local Markdown links in IDEA instead of navigating JCEF.
- [x] Preserve the exact scroll position and expanded sections after rendering.
- [x] Highlight the active heading in the floating table of contents.
- [x] Add a setting to position, resize, or disable the floating table of contents.

## Phase 2: Runtime

- [x] Add a runtime test button with Node, Crossnote, and PlantUML versions.
- [x] Install pinned Crossnote 0.9.31 into the IDEA system directory on request.
- [x] Use npm package integrity verification during runtime installation.
- [x] Support offline runtime directories through the runtime path setting.
- [x] Add configurable render timeouts, stale-result cancellation, and process diagnostics.
- [x] Watch PlantUML includes, images, and referenced CSS for changes.

## Phase 2: Rendering

- [x] Keep the fixed Crossnote GitHub light rendering profile by product decision.
- [x] Render all registered Mermaid types locally, including the official ZenUML extension.
- [x] Keep Vega, WaveDrom, and MathJax scripting out of scope by product decision.
- [x] Keep the existing local resource behavior instead of introducing project-root restrictions.
- [x] Add browser-open and PDF export actions.
- [x] Add a copy-PlantUML-SVG action.
- [x] Edit verified PlantUML text fields by double click in the IDEA preview.
- [x] Edit verified Markdown paragraphs, headings, lists, quotes, tables, and ordinary code blocks by double click.
- [x] Focus the source editor and select the target text when navigating from the preview.
- [x] Add Mermaid semantic field binding, display-name editing and linked identifier renaming.
- [x] Validate every replacement before one atomic, undoable document write.
- [x] Distinguish generated Mermaid output from unverified source mappings.
- [x] Wait for shared diagram/resource completion before delivering a PDF.

## Quality

- [x] Add a repeatable sidecar protocol and rendering smoke test.
- [ ] Add IntelliJ fixture tests for provider selection and editor updates.
- [ ] Add UI integration tests for links, scrolling, and the floating TOC.
- [x] Add real-renderer and headless-browser tests for PlantUML and Markdown editing, source conflicts, navigation ranges, and IME input.
- [x] Add a Mermaid type registry/field matrix and Node 18 browser/export regression tests.
- [x] Add a repeatable, test-only full IDEA startup extension for source selection, editing, conflicts and undo/redo.
- [x] Verify live IDEA focus, caret, document writes, undo/redo, and preview scroll restoration in isolated full IDEA 2022.3.3 and 2026.1.1 instances on macOS ARM64.
- [ ] Accept physical IME behavior and additional desktop architectures on their actual devices.
- [ ] Remove deprecated IntelliJ API usages.
- [x] Declare compatibility for builds `223` through `261.*`.
- [ ] Fix reported compatibility issues on specific IntelliJ Platform versions.
