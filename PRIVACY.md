# Privacy and local data

Markdown Interact renders Markdown through a Node.js process on your computer.
PlantUML runs in a local Java process; Mermaid runs inside the IDE's embedded
browser. The plugin has no analytics, telemetry, account login or document-upload
service. Bundled runtime setup extracts installed resources without running npm.

## Files and resources

The renderer receives the open document's content, including unsaved edits, and
its file path. Local links, images, styles, imports and PlantUML includes can read
other files accessible to your user account. Crossnote also supports project
configuration. The plugin is not a security boundary for untrusted documents.

Documents can reference remote images, styles, fonts or imports. Rendering those
resources can contact the specified servers. Browser links open their targets
when followed. Local rendering does not guarantee that a document makes no
network requests. Review external references before previewing sensitive files.

## Local storage

Runtime files and cached browser/PDF output are stored under the IDE system
directory in `markdown-interact`. Temporary preview HTML can contain document
text and local resource paths. Exported HTML, SVG and PDFs can contain source
text, diagram metadata, file links or remote resource URLs; inspect them before
sharing. Settings can contain custom executable and runtime paths. Edit drafts
exist only for the current preview session.

IDE logs may contain rendering errors and local paths. Redact document contents,
paths, credentials and private URLs before attaching logs or screenshots to a
public issue. Report an issue with a minimal synthetic document whenever possible.

GitHub and JetBrains Marketplace have their own privacy policies for repository
access, downloads, issue reports and plugin distribution.
