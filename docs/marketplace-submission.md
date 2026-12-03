# Marketplace submission

## Listing

| Field | Value |
| --- | --- |
| Name | Markdown Interact |
| Public vendor name | xczs666 |
| Plugin ID | com.github.markdowninteract (new listing identity in 0.1.9) |
| License | MIT for original plugin code; bundled dependencies retain their licenses |
| Source | https://github.com/xczs666/idea-markdown-interact |
| Issue tracker | https://github.com/xczs666/idea-markdown-interact/issues |
| Privacy | https://github.com/xczs666/idea-markdown-interact/blob/main/PRIVACY.md |
| Suggested tags | Markdown, Diagrams, Editor |
| Package | `build/releases/markdown-interact-0.1.11-macos-universal.zip` |
| IDE range | IntelliJ IDEA 2022.3 or later, build 223 onward with no upper bound |
| OS | macOS; arm64 and x64 Node.js processes |
| Prerequisites | Node.js 18+, bundled Markdown plugin, JCEF; local Chrome/Edge/Chromium for PDF |

The plugin descriptor contains the listing description and version notes. The
SVG logo is in `src/main/resources/META-INF/pluginIcon.svg`.

Keep the installation instructions visible in the listing: after installing,
users must open **Settings → Languages & Frameworks → Markdown**, set
**Preview rendering engine → Markdown Interact** (**Preview providers** in older
IDEA versions), and click **Apply → OK**. Open a Markdown file in **Editor and
Preview** or **Preview** mode. Installation does not change the selected engine
automatically.

Screenshots in `docs/screenshots` include the actual IDEA 2022.3.3 installation
and Markdown settings pages, captured in a separate demo configuration with the
final 0.1.8 plugin. The older IDE calls the engine selector **Preview providers**.
The preview overview and label editor show the real renderer using
`docs/examples/preview-demo.md`. They contain synthetic content only. The label
editor screenshot uses the same local protocol bridge as the browser regression
tests, without IDE chrome. Standalone browser exports remain static. The
[installation and usage guide](getting-started.md) provides captions and steps.

## Checks

```sh
./gradlew buildPlugin assembleMacDistribution verifyPluginStructure
./gradlew verifyPlugin -PverificationIdePath=/path/to/IDE

export CROSSNOTE_MODULE_PATH="$PWD/build/generated/bundled-runtime/universal/npm/node_modules/crossnote"
export PLANTUML_JAR="$PWD/build/generated/bundled-runtime/universal/plantuml/plantuml-1.2026.6.jar"
export MERMAID_ASSET_PATH="$PWD/build/generated/mermaid-resources/markdown-interact/mermaid.min.js"
export ZENUML_ASSET_PATH="$PWD/build/generated/mermaid-resources/markdown-interact/mermaid-zenuml.js"
node --test --test-concurrency=1 tests/*.test.cjs
```

Use a separate IDE configuration for desktop testing. Do not include test
plugins, IDE logs, private documents, local installation records, signing keys or
credentials in a public repository or release. Review the complete Git history
and recursively inspect the distribution's ZIP/JAR resources before publication.
The dependency tree and downloaded source archives include upstream attribution;
preserve it when packaging.

## First upload

The first submission uses the Marketplace web form. The account holder must
read and accept the Developer Agreement and declare their own Trader/Non-trader
status. Free distribution alone does not determine that status. Review all public
vendor fields, including names and contact information, before submitting.

Upload only the final checked ZIP and synthetic screenshots. Author signing
credentials, if used, must remain outside the repository; never place Marketplace
tokens in source files or workflow YAML. Marketplace approval is a separate step
after upload; a successful upload does not mean the plugin is already listed.

For author signing, set `PRIVATE_KEY_FILE`, `CERTIFICATE_CHAIN_FILE` and
`PRIVATE_KEY_PASSWORD` in your local environment, then run
`./gradlew signPlugin verifyPluginSignature`. This writes a separate signed ZIP
under `build/distributions`; the normal build ZIP remains unsigned. A private
key must not be supplied as a command-line argument or committed to Git.

References:

- https://plugins.jetbrains.com/docs/intellij/publishing-plugin.html
- https://plugins.jetbrains.com/docs/marketplace/uploading-a-new-plugin.html
- https://plugins.jetbrains.com/docs/intellij/plugin-signing.html
- https://plugins.jetbrains.com/docs/intellij/plugin-icon-file.html
