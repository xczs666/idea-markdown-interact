#!/bin/sh

set -eu

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  cat <<'HELP'
Render synthetic Markdown and verify PlantUML SVG, source mapping and the TOC.
Usage: ./test-sidecar.sh [--help]
Requires Node.js 18+, npm, Java 17+ and a local or downloadable PlantUML JAR.
MARKDOWN_INTERACT_TEST_RUNTIME selects the dependency cache (default: TMPDIR/markdown-interact-test-runtime).
CROSSNOTE_MODULE and PLANTUML_JAR override individual dependency paths.
MARKDOWN_INTERACT_TEST_OFFLINE=true rejects missing dependencies without downloading.
Missing dependencies are downloaded into the cache; documents use a temporary directory.
Example: MARKDOWN_INTERACT_TEST_OFFLINE=true CROSSNOTE_MODULE=/path/to/crossnote PLANTUML_JAR=/path/to/plantuml.jar ./test-sidecar.sh
HELP
  exit 0
fi
if [ "$#" -ne 0 ]; then
  echo "Unexpected argument. See --help." >&2
  exit 2
fi

PLUGIN=$(cd "$(dirname "$0")" && pwd)
TEST_DIR=$(mktemp -d)
trap 'rm -rf "$TEST_DIR"' EXIT
FILE="$TEST_DIR/test.md"
OUTPUT="$TEST_DIR/output.json"
RUNTIME_ROOT=${MARKDOWN_INTERACT_TEST_RUNTIME:-"${TMPDIR:-/tmp}/markdown-interact-test-runtime"}
CROSSNOTE_MODULE=${CROSSNOTE_MODULE:-"$RUNTIME_ROOT/node_modules/crossnote"}
PLANTUML_JAR=${PLANTUML_JAR:-"$RUNTIME_ROOT/plantuml-1.2026.6.jar"}

if [ ! -f "$CROSSNOTE_MODULE/package.json" ]; then
  if [ "${MARKDOWN_INTERACT_TEST_OFFLINE:-false}" = "true" ]; then
    echo "Bundled Crossnote module is missing: $CROSSNOTE_MODULE" >&2
    exit 1
  fi
  npm install --prefix "$RUNTIME_ROOT" --omit=dev --no-audit --no-fund crossnote@0.9.31
fi

if [ ! -f "$PLANTUML_JAR" ] || [ "$(shasum -a 256 "$PLANTUML_JAR" | awk '{print $1}')" != "e620ae095a2ba0134d3c33fd5ae34ff01e785f3df1796c0898802b8761a033a8" ]; then
  if [ "${MARKDOWN_INTERACT_TEST_OFFLINE:-false}" = "true" ]; then
    echo "Bundled PlantUML JAR is missing or has an invalid checksum: $PLANTUML_JAR" >&2
    exit 1
  fi
  mkdir -p "$RUNTIME_ROOT"
  curl -fL --retry 2 -o "$PLANTUML_JAR" https://repo1.maven.org/maven2/net/sourceforge/plantuml/plantuml/1.2026.6/plantuml-1.2026.6.jar
fi

cat > "$FILE" <<'MARKDOWN'
# Markdown Interact Test

## Sequence Diagram

```plantuml
@startuml
Alice -> Bob: Hello
@enduml
```

## Flow Diagram

```plantuml
@startuml
start
:Render Markdown;
stop
@enduml
```
MARKDOWN

node - "$FILE" <<'NODE' |
const fs = require("node:fs");
const file = process.argv[2];
process.stdout.write(JSON.stringify({
  id: 1,
  method: "render",
  file,
  content: fs.readFileSync(file, "utf8"),
  config: { floatingTocEnabled: true, floatingTocPosition: "right", floatingTocWidth: 300 },
}) + "\n");
NODE
CROSSNOTE_MODULE_PATH="$CROSSNOTE_MODULE" \
PLANTUML_JAR="$PLANTUML_JAR" \
node "$PLUGIN/src/main/resources/markdown-interact/markdown-interact-sidecar.cjs" > "$OUTPUT"

node - "$OUTPUT" <<'NODE'
const fs = require("node:fs");
const response = JSON.parse(fs.readFileSync(process.argv[2], "utf8").trim());
if (response.error) throw new Error(response.error);
const html = response.html;
if ((html.split("<svg").length - 1) < 2) throw new Error("Expected PlantUML SVG output");
if (html.includes("data:image/png")) throw new Error("Unexpected PlantUML PNG output");
if (!html.includes("markdown-interact-floating-toc")) throw new Error("Floating TOC is missing");
if (!html.includes("data-source-line")) throw new Error("Source line mapping is missing");
if (!html.includes("data-source-offset")) throw new Error("Source offset mapping is missing");
if (!html.includes("data-source-end")) throw new Error("Source offset range mapping is missing");
console.log("Markdown Interact sidecar test passed");
NODE
