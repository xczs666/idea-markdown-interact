# Preview lifecycle integration checks

This is the comprehensive functional acceptance command. For the one-minute
daily performance screen, use `run-preview-performance.cjs` as described in
[Performance baselines](performance-baselines.md).

Build the plugin, then run the checks inside a full local macOS IDEA installation:

```sh
./gradlew buildPlugin assembleMacDistribution verifyPluginStructure --console=plain
node tests/idea/run-preview-lifecycle.cjs \
  --ide-home "/Applications/IntelliJ IDEA.app/Contents" \
  --plugin-jar build/libs/markdown-interact-0.1.13.jar \
  --directory build/preview-lifecycle-check
```

The compiler on `PATH` must support the installed IDEA's Java class version.
Set `JAVA_TEST_HOME` to a suitable JDK if necessary. Run the entry point with
`--help` for optional local document reproduction and screenshot inspection.

Each run requires a new output directory. It launches a separate full IDEA with
isolated configuration, plugins, caches and a temporary project. It does not
modify the user's IDE configuration or the optional original document.

The checks exercise callbacks during child-resource disposal and after panel
disposal, then use IDEA's actual Markdown split editor to verify headings,
tables, PlantUML, Mermaid, repeated reloads, source updates, layout changes,
and closing and reopening a tab. An optional reported document must contain
a heading, a table and at least three rendered SVG diagrams.

Performance sampling and baseline comparison run by default after the functional
checks. See [Performance baselines](performance-baselines.md) for the measured
operations, comparison policy and explicit recording command. An incompatible
or missing baseline fails the performance check. Use `--performance-mode off`
only when intentionally running a functional-only check; its output labels
performance as disabled. `collect` records measurements without claiming a gate
passed and is used by the baseline recording workflow.

Results are recorded in `result.jsonl`. Use `--keep-open` to inspect the final
IDEA window and capture a desktop screenshot; remote JCEF does not implement
the browser's `createScreenshot` API. For repeated checks, `--runtime-cache`
can reuse an earlier test run's `system/markdown-interact/runtime` directory via
a local symlink. Rendering reads that runtime without carrying over editor
state or test results; runtime repair actions are outside this test's scope.
A failed assertion, missing completion marker or abnormal IDE exit
makes the command fail. The test extension is packaged only in the isolated
test directory and is never included in the distributed plugin.
