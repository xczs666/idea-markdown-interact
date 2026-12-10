const crypto = require('node:crypto');

const METRICS = ['reload', 'source_update', 'burst_update', 'reopen'];
const PROTOCOL = 'idea-preview-performance-v4';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function contextOf(report) {
  return canonical({ protocol: report.protocol, fixtureSha256: report.fixtureSha256,
    environment: report.environment, host: report.host, ide: report.ide, settings: report.settings,
    measurement: { warmups: report.warmups, iterations: report.iterations } });
}

function fingerprint(value) { return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }

function validatePolicy(policy) {
  for (const key of ['minimumRuns', 'minimumSamplesPerMetric', 'minimumWarmups']) {
    if (!Number.isInteger(policy?.[key]) || policy[key] < 1) throw new Error(`Invalid performance policy: ${key}`);
  }
  for (const key of ['relativeTolerance', 'absoluteToleranceMs']) {
    if (!Number.isFinite(policy?.[key]) || policy[key] < 0) throw new Error(`Invalid performance policy: ${key}`);
  }
  if (JSON.stringify(policy.statistics) !== JSON.stringify(['p50Ms', 'p95Ms'])) throw new Error('The performance policy must check both p50Ms and p95Ms');
}

function validateReport(report, policy) {
  if (report?.schemaVersion !== 1 || report.protocol !== PROTOCOL) throw new Error('Unsupported performance report protocol');
  if (!/^[a-f0-9]{64}$/.test(report.fixtureSha256 || '') || !/^[a-f0-9]{64}$/.test(report.pluginSha256 || '')) throw new Error('Missing performance fixture or plugin checksum');
  for (const key of ['environment', 'host', 'ide', 'settings']) {
    if (!report[key] || Object.keys(report[key]).length === 0) throw new Error(`Missing performance context: ${key}`);
  }
  if (report.environment.viewport?.visibility !== 'visible') throw new Error('The IDEA preview must be visible while measuring');
  if (!(report.environment.viewport?.width > 0 && report.environment.viewport?.height > 0)) throw new Error('The IDEA viewport dimensions must be positive');
  if (!Number.isFinite(report.firstPreviewMs) || report.firstPreviewMs <= 0) throw new Error('Missing first-preview timing');
  if (!Number.isInteger(report.warmups) || report.warmups < policy.minimumWarmups) throw new Error('Insufficient performance warmups');
  if (JSON.stringify(Object.keys(report.samples || {}).sort()) !== JSON.stringify([...METRICS].sort())) throw new Error('The performance report must contain exactly the required metrics');
  for (const metric of METRICS) {
    const values = report.samples?.[metric];
    if (!Array.isArray(values) || values.length < policy.minimumSamplesPerMetric || values.length !== report.iterations
      || values.some(value => !Number.isFinite(value) || value <= 0)) throw new Error(`Invalid or incomplete performance samples: ${metric}`);
  }
}

function quantile(sorted, fraction) { return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]; }

function statistics(values) {
  if (!Array.isArray(values) || !values.length || values.some(value => !Number.isFinite(value) || value <= 0)) throw new Error('Timing samples must be finite and positive');
  const sorted = [...values].sort((a, b) => a - b);
  return { count: sorted.length, p50Ms: quantile(sorted, 0.5), p95Ms: quantile(sorted, 0.95),
    minMs: sorted[0], maxMs: sorted.at(-1), meanMs: sorted.reduce((sum, value) => sum + value, 0) / sorted.length };
}

function summarize(reports, policy) {
  validatePolicy(policy);
  if (!reports.length) throw new Error('No performance reports were supplied');
  const context = contextOf(reports[0]);
  for (const report of reports) {
    validateReport(report, policy);
    if (fingerprint(contextOf(report)) !== fingerprint(context)) throw new Error('Incomparable performance environments, settings or fixtures');
  }
  return { schemaVersion: 1, context, contextSha256: fingerprint(context), runs: reports.length,
    pluginSha256s: [...new Set(reports.map(report => report.pluginSha256))],
    metrics: Object.fromEntries(METRICS.map(metric => [metric, statistics(reports.flatMap(report => report.samples[metric]))])),
    sessions: reports.map(report => ({ pluginSha256: report.pluginSha256, firstPreviewMs: report.firstPreviewMs,
      runtimeCache: report.runtimeCache, resources: report.resources,
      medians: Object.fromEntries(METRICS.map(metric => [metric, statistics(report.samples[metric]).p50Ms])) })) };
}

function allowed(value, policy) { return Math.max(value * (1 + policy.relativeTolerance), value + policy.absoluteToleranceMs); }

function createBaseline(reports, policy, source, referenceSummary) {
  const summary = summarize(reports, policy);
  if (referenceSummary && compare(summary, { ...referenceSummary, kind: 'idea-preview-performance-baseline', policy }).status === 'regression') {
    throw new Error('Performance regressed relative to the reference; no baseline may be recorded');
  }
  if (reports.length < policy.minimumRuns) throw new Error('A performance baseline requires multiple independent IDEA runs');
  if (summary.pluginSha256s.length !== 1) throw new Error('A baseline cannot combine different plugin artifacts');
  for (const metric of METRICS) {
    const medians = summary.sessions.map(session => session.medians[metric]);
    if (Math.max(...medians) > allowed(Math.min(...medians), policy)) throw new Error(`Unstable performance baseline between IDEA runs: ${metric}`);
  }
  return { ...summary, kind: 'idea-preview-performance-baseline', createdAt: new Date().toISOString(), policy, source };
}

function compare(summary, baseline) {
  validatePolicy(baseline?.policy);
  if (baseline.kind !== 'idea-preview-performance-baseline' || baseline.schemaVersion !== 1) throw new Error('Invalid performance baseline');
  if (fingerprint(baseline.context) !== baseline.contextSha256 || fingerprint(summary.context) !== summary.contextSha256) throw new Error('Performance context checksum does not match');
  if (baseline.contextSha256 !== summary.contextSha256) throw new Error('Incomparable performance environments, settings or fixtures; record a separate baseline explicitly');
  const checks = [];
  for (const metric of METRICS) {
    for (const statistic of baseline.policy.statistics) {
      const previous = baseline.metrics?.[metric]?.[statistic];
      const current = summary.metrics?.[metric]?.[statistic];
      if (![previous, current].every(value => Number.isFinite(value) && value > 0)) throw new Error(`Missing baseline timing: ${metric}.${statistic}`);
      const limitMs = allowed(previous, baseline.policy);
      checks.push({ metric, statistic, baselineMs: previous, candidateMs: current, limitMs,
        deltaMs: current - previous, deltaPercent: (current / previous - 1) * 100,
        status: current > limitMs ? 'regression' : 'pass' });
    }
  }
  return { status: checks.some(check => check.status === 'regression') ? 'regression' : 'pass', checks };
}

function compareQuick(summary, baseline) {
  if (fingerprint(summary.context) !== summary.contextSha256) throw new Error('Performance context checksum does not match');
  // Compare the same rendering workload while explicitly allowing fewer samples
  // and warmups. The sample maximum screens against the full baseline p95; it
  // must never be presented as a reliable p95 estimate from a few samples.
  const context = { ...summary.context, measurement: baseline.context?.measurement };
  const result = compare({ ...summary, context, contextSha256: fingerprint(context),
    metrics: Object.fromEntries(METRICS.map(name => [name, { ...summary.metrics[name], p95Ms: summary.metrics[name].maxMs }])) }, baseline);
  return { ...result, kind: 'quick-performance-screen',
    note: 'Small-sample regression screening; sample maxima are not p95 estimates. This run cannot record a baseline.',
    checks: result.checks.map(check => ({ ...check, baselineStatistic: check.statistic,
      statistic: check.statistic === 'p50Ms' ? 'sampleP50Ms' : 'sampleMaxMs' })) };
}

function markdownComparison(comparison, title = 'IDEA preview performance comparison') {
  return `# ${title}\n\n| Metric | Statistic | Baseline (ms) | Candidate (ms) | Change | Limit (ms) | Result |\n`
    + '| --- | --- | ---: | ---: | ---: | ---: | --- |\n'
    + comparison.checks.map(item => `| ${item.metric} | ${item.statistic} | ${item.baselineMs.toFixed(1)} | ${item.candidateMs.toFixed(1)} | ${item.deltaPercent.toFixed(1)}% | ${item.limitMs.toFixed(1)} | ${item.status} |`).join('\n')
    + '\n\nA regression must exceed both the relative and absolute tolerance. First-preview setup and JVM heap observations are informational.\n'
    + (comparison.note ? `\n${comparison.note}\n` : '');
}

module.exports = { METRICS, PROTOCOL, contextOf, fingerprint, statistics, summarize, createBaseline, compare, compareQuick, markdownComparison, validatePolicy };
