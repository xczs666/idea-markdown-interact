#!/usr/bin/env node
const { parseArgs } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

async function main() {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean' }, 'ide-home': { type: 'string' }, 'plugin-jar': { type: 'string' },
    directory: { type: 'string' }, 'runtime-cache': { type: 'string' }, 'reference-jar': { type: 'string' },
    'reference-runtime-cache': { type: 'string' },
    'performance-baseline': { type: 'string' }, 'record-baseline': { type: 'boolean' }, 'replace-baseline': { type: 'boolean' },
    full: { type: 'boolean' }, runs: { type: 'string' }, 'performance-samples': { type: 'string' },
    'performance-warmups': { type: 'string' },
  } });
  if (values.help) {
    process.stdout.write('Usage: node tests/idea/run-preview-performance.cjs --ide-home <Contents> --plugin-jar <jar> --directory <new-directory> [options]\n'
      + 'Runs serial performance measurements in independent full IDEA processes; the user IDE is unchanged.\n'
      + 'Uses a fixed preview-only window with Chromium background throttling disabled in the isolated IDEs.\n'
      + 'Requires macOS IDEA and a compatible JDK on PATH or JAVA_TEST_HOME.\n'
      + 'Default: quick screening, one IDEA, 2 samples and 1 warmup per operation, with a 60-second total budget.\n'
      + '--full runs complete multi-process measurements. --record-baseline or --reference-jar also selects the full path.\n'
      + '--performance-baseline <json> defaults to tests/performance/baseline.json. Normal runs compare without modifying it.\n'
      + '--record-baseline explicitly creates a baseline from the candidate. --replace-baseline is also required to overwrite it.\n'
      + '--reference-jar <jar> compares common operations with an older build in ABBA order.\n'
      + 'The reference receives only missing JCEF compatibility metadata; its production bytecode is verified unchanged.\n'
      + 'Full mode: --runs <n>, --performance-samples <n>, --performance-warmups <n> default to 2, 20 and 3 (minimums).\n'
      + '--runtime-cache <directory> reuses a previous extracted runtime. Initial setup is informational; warm interactions are gated.\n'
      + '--reference-runtime-cache <directory> optionally reuses the reference version runtime separately.\n'
      + 'Each run writes raw samples, environment details and comparisons under the new output directory.\n'
      + 'Example: node tests/idea/run-preview-performance.cjs --ide-home "/Applications/IntelliJ IDEA.app/Contents" --plugin-jar build/libs/markdown-interact-0.1.13.jar --directory build/performance-initial --record-baseline\n');
    return;
  }
  const metrics = require('../performance/metrics.cjs');
  const policy = require('../performance/policy.json');
  const quickPolicy = require('../performance/quick-policy.json');
  const full = !!(values.full || values['record-baseline'] || values['reference-jar']);
  values.runs ??= full ? '2' : '1';
  values['performance-samples'] ??= String(full ? policy.minimumSamplesPerMetric : quickPolicy.samplesPerMetric);
  values['performance-warmups'] ??= String(full ? policy.minimumWarmups : quickPolicy.warmups);
  const integer = (name, min, max) => {
    const number = Number(values[name]);
    if (!/^\d+$/.test(values[name]) || !Number.isInteger(number) || number < min || number > max) throw new Error(`Invalid --${name}; expected ${min}..${max}`);
    return number;
  };
  const runs = integer('runs', full ? policy.minimumRuns : 1, full ? 10 : 1);
  integer('performance-samples', full ? policy.minimumSamplesPerMetric : quickPolicy.samplesPerMetric, 100);
  integer('performance-warmups', full ? policy.minimumWarmups : quickPolicy.warmups, 20);
  for (const key of ['ide-home', 'plugin-jar', 'directory']) if (!values[key]) throw new Error(`Missing --${key}; see --help`);
  if (values['replace-baseline'] && !values['record-baseline']) throw new Error('--replace-baseline also requires --record-baseline');
  const root = path.resolve(values.directory);
  const baselinePath = path.resolve(values['performance-baseline'] || path.join(__dirname, '../performance/baseline.json'));
  if (fs.existsSync(root)) throw new Error('The output directory must be new');
  if (values['record-baseline'] && fs.existsSync(baselinePath) && !values['replace-baseline']) throw new Error('The baseline already exists; explicitly pass --replace-baseline to replace it');
  if (!values['record-baseline'] && !fs.existsSync(baselinePath)) throw new Error('No baseline exists; record one explicitly with --record-baseline');
  const candidate = path.resolve(values['plugin-jar']);
  if (!fs.statSync(candidate).isFile()) throw new Error('The candidate plugin must be a JAR file');
  if (!full) {
    const args = [path.join(__dirname, 'run-preview-lifecycle.cjs'), '--ide-home', path.resolve(values['ide-home']),
      '--plugin-jar', candidate, '--directory', root, '--performance-only', '--performance-mode', 'quick',
      '--performance-samples', values['performance-samples'], '--performance-warmups', values['performance-warmups'],
      '--performance-baseline', baselinePath];
    if (values['runtime-cache']) args.push('--runtime-cache', path.resolve(values['runtime-cache']));
    const { runOwnedProcess } = require('./process-control.cjs');
    const code = await runOwnedProcess(process.execPath, args, { stdio: 'inherit', timeoutMillis: quickPolicy.budgetMillis,
      graceMillis: 5000, label: 'Quick IDEA performance screen' });
    if (code !== 0) throw new Error('Quick IDEA performance screening failed; inspect its output directory');
    return;
  }
  const reference = values['reference-jar'] ? path.resolve(values['reference-jar']) : null;
  if (reference && !fs.statSync(reference).isFile()) throw new Error('The reference plugin must be a JAR file');
  fs.mkdirSync(root, { recursive: true });
  const bin = process.env.JAVA_TEST_HOME ? path.join(process.env.JAVA_TEST_HOME, 'bin') : '';
  const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  function jar(args, cwd) {
    const result = spawnSync(path.join(bin, 'jar'), ['-J-Duser.language=en', ...args], { cwd, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.error?.message || result.stderr || 'JAR preparation failed');
  }
  let referenceJar;
  let referenceMetadata;
  if (reference) {
    const directory = path.join(root, 'reference');
    fs.mkdirSync(directory);
    referenceJar = path.join(directory, 'reference.jar');
    fs.copyFileSync(reference, referenceJar, fs.constants.COPYFILE_FICLONE);
    const before = path.join(directory, 'before'); const metadata = path.join(directory, 'metadata');
    const after = path.join(directory, 'after');
    for (const folder of [before, metadata, after]) fs.mkdirSync(folder);
    jar(['--extract', '--file', reference, 'META-INF/plugin.xml', 'com/github/markdowninteract'], before);
    let xml = fs.readFileSync(path.join(before, 'META-INF/plugin.xml'), 'utf8');
    const version = xml.match(/<version>([^<]+)<\/version>/)?.[1] || 'unknown';
    const needsShim = !xml.includes('com.intellij.modules.jcef');
    if (needsShim) {
      xml = xml.replace('</idea-plugin>', '  <depends optional="true" config-file="markdown-interact-jcef.xml">com.intellij.modules.jcef</depends>\n</idea-plugin>');
      fs.mkdirSync(path.join(metadata, 'META-INF'));
      fs.writeFileSync(path.join(metadata, 'META-INF/plugin.xml'), xml);
      fs.copyFileSync(path.join(__dirname, '../../src/main/resources/META-INF/markdown-interact-jcef.xml'), path.join(metadata, 'META-INF/markdown-interact-jcef.xml'));
      jar(['--update', '--file', referenceJar, '-C', metadata, 'META-INF']);
    }
    jar(['--extract', '--file', referenceJar, 'com/github/markdowninteract'], after);
    function classChecksums(directory, base = directory) {
      return fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name)).flatMap(entry => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? classChecksums(file, base) : entry.name.endsWith('.class') ? [[path.relative(base, file), hash(file)]] : [];
      });
    }
    // Compare every production class, including nested classes and callbacks.
    const beforeClasses = classChecksums(path.join(before, 'com/github/markdowninteract'));
    const afterClasses = classChecksums(path.join(after, 'com/github/markdowninteract'));
    if (!beforeClasses.length || JSON.stringify(beforeClasses) !== JSON.stringify(afterClasses)) throw new Error('The performance reference bytecode changed during preparation');
    referenceMetadata = { version, originalSha256: hash(reference), measuredSha256: hash(referenceJar),
      jcefMetadataShim: needsShim, productionBytecodeUnchanged: true, productionClasses: beforeClasses.length };
    fs.writeFileSync(path.join(directory, 'metadata.json'), JSON.stringify(referenceMetadata, null, 2) + '\n');
  }
  const reports = { candidate: [], reference: [] };
  const runtimeCaches = { candidate: values['runtime-cache'] ? path.resolve(values['runtime-cache']) : null,
    reference: values['reference-runtime-cache'] ? path.resolve(values['reference-runtime-cache']) : null };
  async function measure(kind, run) {
    const directory = path.join(root, `${kind}-${run + 1}`);
    const args = [path.join(__dirname, 'run-preview-lifecycle.cjs'), '--ide-home', path.resolve(values['ide-home']),
      '--plugin-jar', kind === 'candidate' ? candidate : referenceJar, '--directory', directory,
      '--performance-only', '--performance-mode', 'collect', '--performance-samples', values['performance-samples'],
      '--performance-warmups', values['performance-warmups']];
    if (runtimeCaches[kind]) args.push('--runtime-cache', runtimeCaches[kind]);
    const log = fs.openSync(path.join(root, `${kind}-${run + 1}.log`), 'w');
    process.stderr.write(`Measuring ${kind}, independent IDEA run ${run + 1}/${runs}\n`);
    const { runOwnedProcess } = require('./process-control.cjs');
    let code;
    try { code = await runOwnedProcess(process.execPath, args, { stdio: ['ignore', log, log],
      graceMillis: 5000, label: `${kind} benchmark worker` }); }
    finally { fs.closeSync(log); }
    if (code !== 0) throw new Error(`${kind} IDEA performance run failed; inspect ${directory} and the adjacent log`);
    reports[kind].push(JSON.parse(fs.readFileSync(path.join(directory, 'performance.json'), 'utf8')));
    runtimeCaches[kind] = path.join(directory, 'system/markdown-interact/runtime');
  }
  for (let run = 0; run < runs; run++) {
    const order = reference ? (run % 2 === 0 ? ['reference', 'candidate'] : ['candidate', 'reference']) : ['candidate'];
    for (const kind of order) await measure(kind, run);
  }
  const summary = metrics.summarize(reports.candidate, policy);
  fs.writeFileSync(path.join(root, 'candidate-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  let referenceComparison;
  let referenceSummary;
  if (reference) {
    referenceSummary = metrics.summarize(reports.reference, policy);
    referenceComparison = metrics.compare(summary, { ...referenceSummary, kind: 'idea-preview-performance-baseline', policy });
    fs.writeFileSync(path.join(root, 'reference-summary.json'), JSON.stringify(referenceSummary, null, 2) + '\n');
    fs.writeFileSync(path.join(root, 'reference-comparison.json'), JSON.stringify(referenceComparison, null, 2) + '\n');
    fs.writeFileSync(path.join(root, 'reference-comparison.md'), metrics.markdownComparison(referenceComparison, 'Candidate versus reference (JCEF metadata normalized)'));
  }
  let baseline;
  if (values['record-baseline']) {
    baseline = metrics.createBaseline(reports.candidate, policy, { artifact: path.basename(candidate), sha256: hash(candidate) }, referenceSummary);
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n', { flag: values['replace-baseline'] ? 'w' : 'wx' });
  } else baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const comparison = metrics.compare(summary, baseline);
  fs.writeFileSync(path.join(root, 'baseline-comparison.json'), JSON.stringify(comparison, null, 2) + '\n');
  fs.writeFileSync(path.join(root, 'baseline-comparison.md'), metrics.markdownComparison(comparison));
  process.stdout.write(JSON.stringify({ directory: root, baseline: baselinePath,
    baselineStatus: values['record-baseline'] ? 'recorded' : comparison.status,
    comparison, referenceMetadata, referenceComparison }, null, 2) + '\n');
  if (comparison.status === 'regression' || referenceComparison?.status === 'regression') throw new Error('IDEA preview performance regressed beyond the baseline or reference policy');
}

main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
