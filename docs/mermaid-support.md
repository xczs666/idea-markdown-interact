# Mermaid support and validation

Mermaid fences use the same source selection and text editor as PlantUML. The
renderer is local; IDEA previews do not require a separate Chrome installation.
Browser pages, HTML exports and PDF exports provide static diagrams. Source
navigation and writes belong to the IDEA preview.

## Editing contract

- An explicit display name changes without renaming its identifier:
  `A["审批"] --> B` changes `审批`.
- A directly displayed identifier is renamed with its verified references in
  that diagram: `A --> B` changes `A`, rather than adding an alias.
- A combined caption can expose several independently verified source fields.
  Choose the field before changing its draft.
- Single click selects the exact source field. The source button closes the
  editor before focusing the source. Navigation can follow an unchanged prefix
  or suffix after another source edit; it never guesses through a changed field.
- All replacements use UTF-16 half-open offsets against one snapshot. Every
  range, expected string, document stamp, file and preview must still match
  before the first write. One IDEA command owns all replacements and undo/redo.
- Conflicts and invalid syntax preserve the draft. IME composition cannot
  accidentally submit. Enter inserts a newline; Command/Ctrl+Enter submits.

## Pinned resources and compatibility

| Resource | Version | Packaging |
| --- | --- | --- |
| Crossnote | 0.9.31 | Locked npm runtime |
| Mermaid | 12.4.0 | Standalone browser distribution, including all core diagrams/layouts |
| Official Mermaid ZenUML extension | 1.0.1 | Standalone browser distribution |
| ZenUML core inside the extension | 3.49.2 | Official parser and scene adapter |
| Browser control for PDF | puppeteer-core 24.43.1 | Explicit locked runtime dependency; uses an existing local browser |
| Cheerio | 1.0.0-rc.12 | Override preserving the declared Node 18 runtime baseline |

Build downloads verify pinned archive SHA-512 values. The sidecar also checks
the Mermaid and ZenUML JavaScript SHA-256 values before embedding them. MIT and
other upstream notices are packaged with the resources. The ZenUML parser hook
is tied to the verified bundle; upgrading it requires adapter revalidation.

Mermaid runs in the browser, keeping its Node package's newer engine requirement
out of the Node 18 sidecar. A small `Object.groupBy` compatibility implementation
supports Event Modeling in IDEA 2022.3's Chromium 104. Render calls are serialized
because Mermaid shares parser/configuration state.

Only plugin scripts with a per-page nonce execute. Markdown scripts and event
handlers cannot use the editing bridge. Local and HTTP(S) images, fonts and
styles retain their resource loading behavior. The bridge is installed only on
the plugin-created preview URL; other main-frame navigation is rejected.

## Coverage matrix

`tests/fixtures/mermaid-text.json` contains 44 syntax/layout fixtures. The test
checks the actual registry against 38 diagram detectors, grouped into the 34
semantic families below. Each editable core fixture is modified and every
nonempty rendered caption is audited for a verified field or an explicit
generated-output rule. `mermaid-fields.json` adds 142 field cases; edge cases
and additional tests cover references, formatting, duplicate text and conflicts.

| Semantic family | Syntax or variants | Field coverage |
| --- | --- | --- |
| Flowchart | flowchart; default, ELK, grid, layered | Node labels/IDs, edge labels, subgraphs, titles |
| Swimlane | swimlane | Nodes, edges, lane/subgraph labels |
| Agent flow | agentflow | Agent labels, connections and groups |
| Sequence | sequenceDiagram | Participants/aliases, messages, notes, fragments, titles; linked note references |
| Class | classDiagram | Class labels/IDs, members, methods, annotations, notes, relationship labels/cardinalities |
| State | stateDiagram-v2 | State names/IDs, descriptions, transitions, composite groups, notes |
| ER | erDiagram | Entity labels/IDs, attribute names/comments, relationship roles |
| Gantt | gantt | Titles, sections and task names |
| Git graph | gitGraph | Branch/commit IDs and references, tags, messages, configured main branch name |
| Pie | pie | Titles and category names |
| Mind map | mindmap | Node text and groups |
| Kanban | kanban | Columns, cards, assignees and tickets |
| Timeline | timeline | Titles, sections, periods and events |
| User journey | journey | Titles, sections, task names and actors |
| Quadrant | quadrantChart | Titles, axis/quadrant labels and points |
| XY chart | xychart | Titles, axis labels and category names, including numeric categories |
| Requirement | requirementDiagram | Names, IDs, text, document references, element types, risk and verification enums |
| Sankey | sankey-beta | Node names and linked CSV/configuration references |
| Architecture | architecture-beta | Services, groups and relationship labels |
| C4 | Context, Container, Component, Dynamic, Deployment | Names, descriptions, technologies, boundaries and relationship text |
| Block | block-beta | Block labels/IDs, groups and edges |
| Railroad | railroad, EBNF, ABNF, PEG | Rule, terminal/nonterminal and comment text |
| Tree view | treeView | Entry names and descriptions |
| Cynefin | cynefin | Explicit domain names/descriptions and transitions |
| Wardley | wardley-beta | Components/references, explicit axes/stages and annotations |
| Event modeling | eventmodeling | Frames, entities and independently writable content fields |
| Use case | usecase | Actors, use cases, boundaries, relationships and notes |
| Venn | venn-beta | Sets and explicit text |
| Ishikawa | ishikawa-beta | Root, branches and causes |
| Packet | packet-beta | Field text, including numeric labels |
| Radar | radar-beta | Axis, curve and chart labels |
| Treemap | treemap-beta | Sections, leaf names and explicit numeric values, including formatted/equal values |
| Info | info | Version output is generated; the pinned renderer does not display an explicit title |
| ZenUML | zenuml | Participants/aliases, methods/arguments, returns, conditions, groups, creation/ref participants |

Field identity combines source ranges, semantic paths and two different marker
renders. Text search and SVG label order alone cannot authorize a write.
Treemap identity follows the unsorted semantic tree even when D3 changes
display order after a numeric edit. Truncated section captions retain their full
semantic name in the editor. Separate same-name nodes retain separate
bindings. Repeated displays of one entity share its verified field.

## Generated output and boundaries

Generated rules cover sequence/ZenUML numbering, pie percentages, Sankey totals,
packet bit positions, calculated axis ticks, sequence fragment keywords, C4 and
requirement type markers, default tree roots, default Cynefin/Wardley/Event
Modeling captions, Treemap group totals, default GitGraph main and Info version
text. Double click navigates to the related declaration/configuration and
explains that there is no independent text field. Exact calculated DOM roles
are recognized before ordinary binding, even if their text equals a source value.
Calculated percentages and totals select the contributing data statements,
including repeated rows, rather than an arbitrary first row.

An ordinary field without a proven binding displays a mapping error and offers
source navigation. This is an implementation gap, never evidence that the text
is generated. The matrix verifies the listed fixtures and fields; it is not a
claim that every possible grammar/configuration combination has been tested.

Upstream boundaries in the pinned version:

- The Sankey parser accepts ASCII node names only. A non-ASCII rename is rejected
  with a specific message and retains the draft. CSV quoting and repeated node
  references, including block/flow YAML colors, are covered.
- Info displays its renderer version. Railroad does not render its explicit
  diagram title in these fixtures. Hidden/non-rendered text has no click target.
- Requirement risk and verification fields accept the parser's enum values;
  Treemap values must be finite, non-negative decimal numbers.
- Source fields inside Markdown containers, imported content, or unsupported
  preprocessing rewrites require a verified local fence; no guessed write range
  is assigned.

## Completion, export and cleanup

`markdownInteractReady` resolves after all diagrams, images and fonts settle.
`markdownInteractRenderState` distinguishes per-diagram rendering, success, error and
timeout. One graph's syntax error leaves other graphs usable. A stalled render
times out and prevents further jobs from queueing behind it. Page disposal
invalidates mappings and discards late render output.

PDF uses that same state, prints to a temporary file on the destination volume,
verifies the PDF header, closes its owned browser and then atomically replaces
the destination. Rendering/resource failures, printing failures, cancellation
and shutdown failures preserve the existing destination and clean temporary
files. The sidecar owns and cancels active exports on shutdown. Export pages
contain no IDEA source snapshots, edit sessions or parser hooks.

## Reproduce validation

Build the bundled runtime and vendor resources with Java 17+ and Gradle:

```sh
gradle prepareSandbox
```

Use the architecture generated on this machine (`arm64` below, or `x64`):

```sh
export CROSSNOTE_MODULE_PATH="$PWD/build/generated/bundled-runtime/arm64/npm/node_modules/crossnote"
export PLANTUML_JAR="$PWD/build/generated/bundled-runtime/arm64/plantuml/plantuml-1.2026.6.jar"
export MERMAID_ASSET_PATH="$PWD/build/generated/mermaid-resources/markdown-interact/mermaid.min.js"
export ZENUML_ASSET_PATH="$PWD/build/generated/mermaid-resources/markdown-interact/mermaid-zenuml.js"
node --test tests/mermaid-editing.test.cjs tests/mermaid-integration.test.cjs \
  tests/mermaid-lifecycle.test.cjs tests/plantuml-editing.test.cjs tests/source-edit-plan.test.cjs
```

`MARKDOWN_INTERACT_TEST_BROWSER` overrides the default macOS Google Chrome
executable. These tests use temporary documents and isolated headless browsers.
Run the same command with Node 18 to verify the declared runtime baseline.

For actual IDEA integration, run this separately from other desktop IDE tests
so focus assertions cannot be affected by another test window:

```sh
gradle -I tests/idea/run-integration.gradle runMermaidIdeaIntegration
```

This starts the complete configured IDEA 2022.3.3 with its bundled JBR/JCEF,
using the Gradle test instance's config/system/plugins directories. A test-only
startup extension opens temporary fixtures, checks all types, exact caret and
selection, explicit-label writes, linked rename undo/redo, rejected-draft
preservation, preview scroll restoration, source-button closure/focus and bridge
navigation protection. A tall PlantUML fixture feeds actual source-editor
visible-area changes back into the preview: clicking its node must select the
source without moving the preview, and later manual editor scrolling must still
synchronize. Its preview uses a tool window in the test project frame.
On macOS a test application wrapper starts the full IDE through Launch Services;
the test waits for foreground activation before making keyboard-focus assertions.
It exits its own IDEA instance afterwards. Inspect
`build/mermaid-idea-integration/result.jsonl` and `finished`; the Gradle task
returns a failure if the final success record is absent. Test extensions and
fixtures are excluded from product packages. Do not use a standalone CefProbe
process for validation.

## Validation recorded on December 1, 2026

All runs below used macOS ARM64. The Node regression used Node 18.20.8 and a
local Google Chrome installation. Each IDEA run used the complete IDE and its
own configuration, system and test-plugin directories, leaving the daily IDE
installation unchanged.

| Validation | Result |
| --- | --- |
| Source regression | 270/270: 228 Mermaid field cases, 11 browser/PDF cases, 2 lifecycle cases, 28 PlantUML/Markdown/TOC cases and 1 Java edit-plan suite |
| Existing sidecar smoke test | Passed using the local runtime without downloads |
| IDEA 2022.3.3, Chromium 104 | 44/44 diagram fixtures; exact selection/caret, display-name write, linked rename undo/redo, conflicts/drafts, scroll restoration, source-button closure/focus and navigation protection passed |
| IDEA 2026.1.1, Chromium 137 | The same complete IDEA integration checks passed using the installed IDE's official launcher and an isolated test configuration |
| Installable macOS ARM64 ZIP | Built successfully; required local assets and upstream licenses present; test plugin excluded |
| Extracted installable ZIP | 11/11 browser/PDF tests passed against the extracted sidecar and trimmed runtime, including all 44 offline diagram fixtures |

The validated package was the macOS ARM64 ZIP for version 0.1.4 under
`build/releases`, built before the project rename.
Automated composition-event checks cover IME submission safety; physical input
method behavior remains a manual acceptance item. Intel Mac, Windows and Linux
acceptance is not established by these runs. The 0.1.4 package was subsequently
installed locally at the user's request. No public release was performed.

## Source-navigation scroll fix in 0.1.5

Locating source from a preview node scrolls the source editor. Markdown forwards
that visible-area change back to the preview, which previously moved a long
diagram away from the clicked node. Source navigation now cancels queued preview
scrolls and suppresses this feedback through the editor's scroll animation and
the existing settling interval. Later manual editor scrolling still synchronizes.

The regression was reproduced with an isolated copy of the reported document
and a synthetic tall activity diagram. Before the fix, the preview moved by
1,405 and 329 pixels respectively in IDEA 2022.3.3. Both fixtures recorded zero
preview displacement after the fix in IDEA 2022.3.3 and 2026.1.1, while selecting
the expected source line and retaining subsequent editor-to-preview scrolling.
The reported source document was not modified. Reproduction records are under
`build/mermaid-feasibility/scroll-*-red.jsonl`; the full integration output
locations above contain the successful scroll checks.

## Product rename in 0.1.6

The plugin and preview provider are now named Markdown Interact. The Gradle
project and repository directory are `idea-markdown-interact`; the plugin
directory and archives use `markdown-interact`. The macOS ARM64
package is `build/releases/markdown-interact-0.1.6-macos-arm64.zip`.

Plugin, provider-class, action, settings and notification-group identities stay
unchanged so existing installations can upgrade with their saved preferences.
The notification group uses a separate display-name resource. Crossnote remains
the rendering dependency; its resource paths and upstream notices are retained.

Rename validation on December 1, 2026: the sidecar smoke test, 269 Node
rendering/interaction checks and the Java edit-plan suite passed. The Java suite
used IDEA's bundled JBR. Both distribution ZIPs built successfully; archive
checks verified the new names/version, stable identities, notification bundle,
upstream notices and exclusion of the test plugin. Locked dependencies did not
change. An isolated IDEA 2022.3.3 loaded version 0.1.6, but its integration run
timed out waiting for foreground activation, before interaction assertions ran.

On December 2, the Gradle project name was separated from the plugin artifact
name. Managed runtime, browser output and PDF cache paths now share
`<IDEA system>/markdown-interact`. The default runtime is extracted from bundled
resources into the new location on first use; custom paths and previous cache
directories are preserved. Temporary preview URLs and the error-banner selector
also use the plugin name. Persistent upgrade identities remain unchanged.

## New plugin identity in 0.1.9

The initial Marketplace entry was removed before publication. Version 0.1.9 uses
`com.github.markdowninteract` for a fresh listing. Java packages and classes,
action/configurable/notification IDs, saved settings and plugin-owned resource,
browser-protocol and CSS names now use Markdown Interact. Earlier local builds
require a fresh installation, runtime-setting entry and preview-provider selection;
the stable-identity upgrade behavior described for 0.1.6 no longer applies.

Crossnote remains the pinned third-party renderer. Its npm package, version,
module-path configuration and preprocessing token are unchanged. Upstream
copyright notices are preserved verbatim.
