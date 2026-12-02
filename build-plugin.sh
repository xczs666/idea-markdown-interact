#!/bin/sh

set -eu

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  cat <<'HELP'
Build an installable Markdown Interact plugin ZIP for macOS.
Usage: ./build-plugin.sh [universal|arm64|x64|all]
Default: universal (Apple Silicon and Intel in one ZIP).
all builds both legacy architecture-specific ZIPs.
Requires JDK 17+, Node.js/npm, and Gradle (or the checked-in Gradle wrapper).
JAVA_HOME selects the JDK; otherwise installed JDKs and IDEA's JBR are checked.
NODE_EXECUTABLE and NPM_EXECUTABLE can override runtime build tools.
Build dependencies are downloaded; output is written under build/releases.
Example: ./build-plugin.sh universal
HELP
  exit 0
fi

if [ "$#" -gt 1 ]; then
  echo "Expected at most one architecture argument. See --help." >&2
  exit 2
fi

is_java_17_or_newer() {
  candidate="$1"
  [ -x "$candidate/bin/java" ] || return 1
  version=$("$candidate/bin/java" -version 2>&1 | sed -n '1s/.*version "\([^"]*\)".*/\1/p')
  major=${version%%.*}
  if [ "$major" = "1" ]; then major=${version#1.}; major=${major%%.*}; fi
  [ -n "$major" ] && [ "$major" -ge 17 ]
}

select_java_home() {
  if [ -n "${JAVA_HOME:-}" ] && is_java_17_or_newer "$JAVA_HOME"; then
    printf '%s\n' "$JAVA_HOME"
    return
  fi
  if [ -x /usr/libexec/java_home ]; then
    candidate=$(/usr/libexec/java_home -v '17+' 2>/dev/null || true)
    if [ -n "$candidate" ] && is_java_17_or_newer "$candidate"; then
      printf '%s\n' "$candidate"
      return
    fi
  fi
  candidate="/Applications/IntelliJ IDEA.app/Contents/jbr/Contents/Home"
  if is_java_17_or_newer "$candidate"; then
    printf '%s\n' "$candidate"
    return
  fi
  echo "A JDK 17+ is required. Set JAVA_HOME to a compatible JDK." >&2
  exit 1
}

build_one() {
  arch="$1"
  selected_java_home=$(select_java_home)
  JAVA_HOME="$selected_java_home" PATH="$selected_java_home/bin:$PATH" \
    "$gradle_command" buildPlugin assembleMacDistribution -PtargetArch="$arch"
}

gradle_command=gradle
if [ -x ./gradlew ]; then gradle_command=./gradlew; fi

case "${1:-universal}" in
  universal)
    build_one universal
    ;;
  arm64|aarch64)
    build_one arm64
    ;;
  x64|x86_64|amd64)
    build_one x64
    ;;
  all)
    build_one arm64
    build_one x64
    ;;
  *)
    echo "Usage: $0 [universal|arm64|x64|all]" >&2
    exit 2
    ;;
esac
