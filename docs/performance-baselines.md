# Performance baselines

The daily performance entry point runs a quick regression screen by default,
with a 60-second total budget including IDEA startup. Complete baseline recording
and old/new comparisons are separate, explicitly requested operations. The
baseline is bound to a specific machine profile, IDEA build, JBR, local runtime,
viewport, rendering settings and deterministic fixture checksum. An environment
change requires a separate, explicitly recorded baseline; incompatible results
are never treated as a pass.

Each run hashes the same initial fixture bytes that it writes to its isolated
project, before IDEA starts. Later source-file edits or benchmark document
updates cannot change that fingerprint. Runs prepared from different fixture
contents are rejected when their results are combined.

## What is measured

The fixture contains prose, six tables, two PlantUML diagrams and one Mermaid
diagram. Each operation starts before its IDE action and ends after the current
page has its heading, all tables and diagrams, completed font/resource loading,
and the production editing bridge. Timings include the configured 300 ms refresh
delay and native test-probe overhead. They measure DOM/diagram readiness, not
screen paint or frame rate.

Protocol `idea-preview-performance-v4` uses a 1280 x 960 IDEA window, hidden tool
windows and the preview-only layout for timing. Functional acceptance still
exercises the split editor. Every measured operation checks that the preview
retains the initial visible viewport dimensions, and cross-run comparisons also
require identical dimensions. This prevents dynamic startup sidebars or split
divider positions from silently changing the measured workload.

The observer checks the live panel, successful native
render state, current page URL and completed browser navigation before sending
a DOM probe. Probe replies use the page fragment, with a 100 ms timeout and
5 ms reply polling; timed-out probes are counted in the raw results. This avoids
waiting two seconds for a reply from a page being replaced. The normal functional
probe keeps its longer timeout. Only the isolated performance-test IDEA disables
Chromium background timer throttling, renderer backgrounding and occluded-window
backgrounding. The exact flags are recorded in the environment fingerprint.
This measures a consistent active-rendering scheduling profile even when the
automation window is occluded; it is not an occluded/background power-saving
latency claim. The user's IDEA settings are unchanged. Functional-only runs
(`--performance-mode off`) retain the default Chromium flags. Results from earlier protocols are
incompatible and cannot be combined with this baseline.

| Metric | Start | Completion |
| --- | --- | --- |
| `reload` | Request explicit reload | A different page has completed rendering |
| `source_update` | Append one source paragraph | The unique new paragraph and all diagrams are ready |
| `burst_update` | Append five source paragraphs in one command | The latest paragraph and all diagrams are ready |
| `reopen` | Close the current Markdown tab | Its newly opened preview has completed rendering |

The initial fixture preview is recorded separately. Runtime extraction, IDE
startup and warmup effects can dominate it, so it is informational and excluded
from the steady-state gate. JVM heap snapshots are diagnostic observations,
not retained-memory or whole-process-tree memory measurements.

## Sampling and gate

Daily screening launches one isolated IDEA, warms up each operation once, and
collects two samples per operation. It checks the nearest-rank sample p50 against the
baseline p50 limit and the sample maximum against the baseline p95 limit. A
two-sample maximum is not a reliable p95 estimate; this catches large
regressions without claiming complete tail coverage. Quick runs cannot create or
replace a baseline. Missing data and timeouts fail instead of passing silently.
The budget and quick sample defaults live in `tests/performance/quick-policy.json`.
Cleanup after cancellation may require a few additional seconds.

Complete calibration uses the following sampling protocol:

Each independent IDEA process waits for project indexing, performs three warmup rounds, then 20 measured
rounds per operation. Operation order rotates between rounds. A baseline uses
at least two independent IDEA processes, giving at least 40 samples per metric.
The saved data includes raw samples and per-session medians. Recording refuses
unstable sessions whose median spread already exceeds the comparison tolerance.

Quantiles use the nearest-rank definition. Both p50 and p95 are checked. A
regression must exceed **both 25% and 100 ms** relative to the corresponding
baseline statistic: `candidate > max(baseline * 1.25, baseline + 100 ms)`.
The defaults live in `tests/performance/policy.json` and are saved with each
baseline. Missing samples, failed renders, hidden previews and changed contexts
cannot pass the gate. The command exits nonzero on regressions.

## Record and compare

After one-time runtime preparation, the daily command is:

```sh
node tests/idea/run-preview-performance.cjs \
  --ide-home "/Applications/IntelliJ IDEA.app/Contents" \
  --plugin-jar build/libs/markdown-interact-0.1.13.jar \
  --directory build/performance-daily-001 \
  --runtime-cache build/performance-initial/candidate-2/system/markdown-interact/runtime
```

Reuse any completed candidate run's extracted runtime. The quick budget includes
compilation, IDEA startup, indexing, warmup, sampling and result processing. Once
the Java test writes its completion marker, quick mode stops its owned IDE process
group instead of waiting for unrelated application shutdown work. An incomplete
or failed run still fails. Cold runtime extraction is a one-time preparation step
and can exceed the quick budget; it belongs to calibration.

Build the plugin first, then create a new baseline explicitly:

```sh
node tests/idea/run-preview-performance.cjs \
  --ide-home "/Applications/IntelliJ IDEA.app/Contents" \
  --plugin-jar build/libs/markdown-interact-0.1.13.jar \
  --directory build/performance-initial \
  --record-baseline
```

The default baseline is `tests/performance/baseline.json`. Normal comparisons
never modify it. Re-recording also requires `--replace-baseline`; do not use
that option to hide a regression. Use `--performance-baseline` for a different
machine or IDEA profile. A JDK compatible with the installed IDEA must be on
`PATH`, or selected through `JAVA_TEST_HOME`.

Run a subsequent daily screen by omitting `--record-baseline`, or use `--full`
for a complete independent performance comparison. The normal lifecycle entry
point performs comprehensive functional checks and complete performance
sampling; it is not the one-minute daily command. Output directories must be new.
`--runtime-cache` can
reuse an earlier extracted bundled runtime while keeping editor configuration,
documents and results isolated. See `--help` for sample and warmup options.

## Compare an older build

Add `--reference-jar <old.jar>` to collect reference and candidate measurements
serially in ABBA order. The older build receives only a missing optional JCEF
dependency descriptor, needed after IDEA 2026.3 moved JCEF out of the platform.
Its production classes are checked byte-for-byte against the supplied original.
This normalized reference is a test artifact and is never installed or shipped.
The report states the original and measured hashes and whether the shim was used.

Only common, functioning render operations are compared. The deliberately forced
disposed-callback regression belongs to the functional suite and is not bypassed
in release acceptance. Reference timing is not evidence that the old correctness
bug has been repaired. If a reference cannot render the fixture, its performance
comparison fails instead of producing zero timings.

## Evidence and CI

Each run writes `performance.json`, `performance-samples.jsonl`, environment and
artifact fingerprints, and a summary. The orchestrator writes baseline and
reference comparison tables and JSON. Baselines contain no private document
content, user paths or credentials; the fixture is public and deterministic.

The existing CI test command validates quantiles, regression detection, context
rejection, malformed results, CLI help, baseline overwrite protection, fixture
snapshot fingerprints and owned-process cleanup after startup failures. The
measured baseline is local to the recorded machine profile. GitHub runners need
their own measured profile before enforcing full-IDE latency thresholds; laptop
measurements are not reused as runner timing limits.

## Recorded local profile (2026-12-10)

The baseline file uses the stable **0.1.12 reference**, with only the missing
JCEF dependency metadata normalized and all 21 production classes unchanged.
It contains two independent IDEA runs, 40 samples per metric, on Apple M1 Pro
(10 logical CPUs, 16 GiB RAM), IDEA 2026.3.1 / 263.8311.190 and JBR
25.0.5.1+1-b635.102, with a visible 1210 x 867 preview viewport.

The 0.1.13 rendering fix passed functional IDEA verification, but the full v4
comparison flagged seven of eight latency checks. Its slower measurements were
not accepted as a replacement baseline. This is an observed comparison result;
the cause has not been attributed to a particular production change. Both
archives contain the same runtime files except their version metadata.

| Operation | Reference p95 (ms) | 0.1.13 p95 (ms) | Full comparison |
| --- | ---: | ---: | --- |
| Reload | 1317.1 | 2362.6 | Regression |
| Source update | 1705.9 | 2508.5 | Regression |
| Burst update | 1376.2 | 3011.4 | Regression |
| Reopen | 1780.5 | 3115.5 | Regression |

The raw full reports and comparison are preserved locally under
`build/performance-calibration-20261210-v4`. The baseline was created from its
`reference-1/performance.json` and `reference-2/performance.json` using
`metrics.createBaseline`; candidate failures remain in `reference-comparison.json`.
The user's normal IDEA and other background tasks remained running. This local
profile and the quick screen are not a release-wide performance acceptance claim.

The final daily quick command completed in **42.13 seconds** wall time
(41.905 seconds inside the test worker), including test compilation, independent
IDEA startup, one warmup and two measured rounds, comparison and process cleanup.
All eight quick checks passed. Evidence is preserved under
`build/performance-quick-20261210-3`, including `test-duration.json` and
`performance-comparison.md`. This small-sample pass does not supersede the full
comparison failures above. The nine local performance-harness tests also passed,
including real cancellation, timeout enforcement and prompt cleanup on completion.
