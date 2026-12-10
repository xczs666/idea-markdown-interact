# Changelog

## 0.1.13

- Ignore late preview updates while a panel and its child resources are being disposed.
- Prevent rendering and scroll requests from being scheduled on disposed alarms.
- Declare the bundled JCEF plugin dependency used by IDEA 2026.3 while retaining support for earlier IDEA versions.

## 0.1.12

- Select the exact Markdown table cell source with a single click and edit only that cell with a double click.
- Preserve neighboring columns, formatting, empty cells and escaped pipes when applying cell edits, with IDEA undo/redo support.

## 0.1.11

- Keep unchanged previews in place when navigating to source or cancelling inline editing, avoiding a full-page flash.
- Preserve preview refreshes for document changes, rendering settings, linked resources and manual reloads.

## 0.1.10

- Remove the upper IntelliJ IDEA build limit while retaining the IDEA 2022.3 minimum.
- Simplify the README to focus on the plugin description and features.

## 0.1.9

- Use `com.github.markdowninteract` as the new plugin identity.
- Rename plugin packages, classes, actions, settings and notification IDs.
- Align preview resource paths, browser bridges, CSS and test configuration with Markdown Interact.
- Preserve the Crossnote dependency and original third-party license notices.
- Document fresh installation and preview-provider selection for earlier local builds.

## 0.1.8

- Use official npm registry URLs for every locked package download.
- Pin the validated npm version for reproducible public builds.
- Exclude upstream CI configuration from the packaged runtime.
- Document the required preview-engine selection after installation.

## 0.1.7

- Prepare the first public release as Markdown Interact.
- Provide one macOS package for Apple Silicon and Intel Node.js runtimes.
- Add public project links, plugin artwork, privacy documentation and notices.
- Include source archives for bundled copyleft components.
- Bound declared IDE compatibility to builds 223 through 261.*.

Includes the features developed in the local 0.1.x builds: interactive Markdown,
PlantUML and Mermaid text editing; verified source navigation; undoable source
updates; a draggable table of contents; and static browser/PDF export.
