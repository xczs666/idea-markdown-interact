#!/usr/bin/env node
// Full-IDE integration test entry point. Test artifacts stay in an isolated directory.
const { parseArgs } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const crypto = require('node:crypto');

async function main() {
  const startedAt = Date.now();
  const { values } = parseArgs({ options: {
    help: { type: 'boolean' },
    'ide-home': { type: 'string' },
    'plugin-jar': { type: 'string' },
    directory: { type: 'string' },
    fixture: { type: 'string' },
    'runtime-cache': { type: 'string' },
    'keep-open': { type: 'boolean' },
    'performance-mode': { type: 'string', default: 'compare' },
    'performance-only': { type: 'boolean' },
    'performance-samples': { type: 'string' },
    'performance-warmups': { type: 'string' },
    'performance-baseline': { type: 'string' },
  } });
  if (values.help) {
    process.stdout.write('Usage: node tests/idea/run-preview-lifecycle.cjs --ide-home <Contents> --plugin-jar <jar> --directory <new-directory> [--fixture <markdown>] [--runtime-cache <runtime-directory>] [--keep-open]\n'
      + 'Runs lifecycle and rendering checks inside the specified full macOS IDEA installation.\n'
      + 'Requires a JDK compatible with that IDEA on PATH, or JAVA_TEST_HOME. No user IDE settings are changed.\n'
      + 'The output directory must be new; it receives isolated config, caches, plugins, logs and screenshots.\n'
      + '--fixture copies a reported document locally; it is never modified.\n'
      + '--runtime-cache reuses an extracted bundled runtime via a local symlink to speed up repeated checks.\n'
      + '--keep-open waits for <directory>/release after success, for up to 180 seconds of screenshot inspection.\n'
      + 'Performance comparison is enabled by default against tests/performance/baseline.json.\n'
      + 'Performance uses a fixed preview-only window and disables Chromium background throttling in this isolated IDEA only.\n'
      + '--performance-mode compare|collect|quick|off chooses full checking, collection, quick screening, or functional checks only.\n'
      + '--performance-only measures common render operations without the forced disposal regression case.\n'
      + '--performance-samples <n> and --performance-warmups <n> default to 20 and 3 per operation.\n'
      + 'Quick mode defaults to 2 samples and 1 warmup per operation, with a 60-second total budget including IDEA startup.\n'
      + '--performance-baseline <json> selects a compatible machine/IDE baseline; comparison never overwrites it.\n'
      + 'Owned IDE processes stop on cancellation or timeout (15 minutes with performance, 5 minutes otherwise).\n'
      + 'Example: node tests/idea/run-preview-lifecycle.cjs --ide-home "/Applications/IntelliJ IDEA.app/Contents" --plugin-jar build/libs/markdown-interact-0.1.13.jar --directory build/preview-check\n');
    return;
  }
  const performanceMode = values['performance-mode'];
  if (!['compare', 'collect', 'quick', 'off'].includes(performanceMode)) throw new Error('Invalid --performance-mode; use compare, collect, quick or off');
  const quickPolicy = require('../performance/quick-policy.json');
  const quick = performanceMode === 'quick';
  if (quick && values['keep-open']) throw new Error('--keep-open is incompatible with the quick time budget');
  values['performance-samples'] ??= String(quick ? quickPolicy.samplesPerMetric : 20);
  values['performance-warmups'] ??= String(quick ? quickPolicy.warmups : 3);
  function integer(name, minimum, maximum) {
    const value = Number(values[name]);
    if (!/^\d+$/.test(values[name]) || !Number.isInteger(value) || value < minimum || value > maximum) throw new Error(`Invalid --${name}; expected ${minimum}..${maximum}`);
    return value;
  }
  const performanceSamples = integer('performance-samples', quick ? quickPolicy.samplesPerMetric : 20, 100);
  const performanceWarmups = integer('performance-warmups', quick ? quickPolicy.warmups : 3, 20);
  if (values['performance-only'] && performanceMode === 'off') throw new Error('--performance-only cannot disable performance measurements');
  const baselinePath = path.resolve(values['performance-baseline'] || path.join(__dirname, '../performance/baseline.json'));
  if (['compare', 'quick'].includes(performanceMode) && !fs.existsSync(baselinePath)) throw new Error('No performance baseline exists; record one explicitly with run-preview-performance.cjs --record-baseline');
  for (const name of ['ide-home', 'plugin-jar', 'directory']) {
    if (!values[name]) throw new Error(`Missing --${name}; see --help`);
  }
  const ide = path.resolve(values['ide-home']);
  const plugin = path.resolve(values['plugin-jar']);
  const root = path.resolve(values.directory);
  const info = JSON.parse(fs.readFileSync(path.join(ide, 'Resources/product-info.json'), 'utf8'));
  const launch = info.launch.find(item => item.os === 'macOS' && item.arch === (process.arch === 'arm64' ? 'aarch64' : 'x86_64'));
  if (process.platform !== 'darwin' || !launch) throw new Error('This full-IDE test currently supports local macOS IDEA installations');
  if (!fs.statSync(plugin).isFile()) throw new Error('The plugin JAR must be a file');
  if (fs.existsSync(root)) throw new Error('The output directory must be new to prevent stale results or concurrent IDE access');
  const pluginSha256 = crypto.createHash('sha256').update(fs.readFileSync(plugin)).digest('hex');
  fs.mkdirSync(root, { recursive: true });
  for (const dir of ['config/options', 'system', 'log', 'project', 'classes', 'manifest/META-INF',
    'plugins/markdown-interact/lib', 'plugins/preview-lifecycle-tests/lib']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  fs.copyFileSync(plugin, path.join(root, 'plugins/markdown-interact/lib', path.basename(plugin)));
  fs.copyFileSync(path.join(__dirname, 'preview-lifecycle-plugin.xml'), path.join(root, 'manifest/META-INF/plugin.xml'));
  fs.copyFileSync(path.join(__dirname, '../../src/main/resources/META-INF/markdown-interact-jcef.xml'),
    path.join(root, 'manifest/META-INF/markdown-interact-jcef.xml'));
  if (values.fixture) fs.copyFileSync(path.resolve(values.fixture), path.join(root, 'project/reported.md'));
  const performanceFixture = path.join(__dirname, '../performance/fixture.md');
  let fixtureSha256;
  if (performanceMode !== 'off') {
    // Bind the report to the exact initial bytes supplied to this IDEA run.
    // Both the source fixture and the benchmark's local document can change.
    const fixtureContent = fs.readFileSync(performanceFixture);
    fs.writeFileSync(path.join(root, 'project/performance.md'), fixtureContent);
    fixtureSha256 = crypto.createHash('sha256').update(fixtureContent).digest('hex');
  }
  if (values['runtime-cache']) {
    const runtime = path.resolve(values['runtime-cache']);
    if (!fs.statSync(runtime).isDirectory()) throw new Error('--runtime-cache must be an extracted runtime directory');
    fs.mkdirSync(path.join(root, 'system/markdown-interact'), { recursive: true });
    fs.symlinkSync(runtime, path.join(root, 'system/markdown-interact/runtime'), 'dir');
  }
  const bin = process.env.JAVA_TEST_HOME ? path.join(process.env.JAVA_TEST_HOME, 'bin') : '';
  function run(tool, args) {
    const result = spawnSync(path.join(bin, tool), args, { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.error?.message || result.stderr || `${tool} failed`);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  function jars(directory) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? jars(file) : entry.name.endsWith('.jar') ? [file] : [];
    });
  }
  run('javac', ['-J-Duser.language=en', '-J-Duser.country=US', '--release', '17', '-encoding', 'UTF-8', '-cp',
    [...jars(path.join(ide, 'lib')), ...jars(path.join(ide, 'plugins/markdown/lib')),
      ...jars(path.join(ide, 'plugins/jcef-plugin/lib')), plugin].join(path.delimiter),
    '-d', path.join(root, 'classes'), path.join(__dirname, 'PreviewLifecycleIdeaIntegration.java')]);
  run('jar', ['--create', '--file', path.join(root, 'plugins/preview-lifecycle-tests/lib/tests.jar'),
    '-C', path.join(root, 'classes'), '.', '-C', path.join(root, 'manifest'), 'META-INF']);
  const vmOptions = path.join(root, 'idea.vmoptions');
  const properties = {
    'idea.config.path': path.join(root, 'config'), 'idea.system.path': path.join(root, 'system'),
    'idea.plugins.path': path.join(root, 'plugins'), 'idea.log.path': path.join(root, 'log'),
    'idea.initially.ask.config': 'never', 'jb.consents.confirmation.enabled': 'false',
    'idea.trust.all.projects': 'true', 'ide.no.platform.update': 'true',
    'markdowninteract.lifecycle.directory': root, 'markdowninteract.lifecycle.keepOpen': String(!!values['keep-open']),
    'markdowninteract.performance.mode': performanceMode,
    'markdowninteract.performance.only': String(!!values['performance-only']),
    'markdowninteract.performance.samples': performanceSamples,
    'markdowninteract.performance.warmups': performanceWarmups,
  };
  // Keep an occluded automation window from receiving a different Chromium
  // scheduling policy between samples. This affects only this isolated IDE.
  if (performanceMode !== 'off') properties['ide.browser.jcef.extra.args'] = [
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ].join(',');
  fs.writeFileSync(vmOptions, fs.readFileSync(path.resolve(ide, 'Resources', launch.vmOptionsFilePath), 'utf8')
    + '\n' + Object.entries(properties).map(([key, value]) => `-D${key}=${value}`).join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'config/options/ide.general.xml'),
    '<application><component name="GeneralSettings"><option name="confirmExit" value="false"/></component></application>');
  const output = fs.openSync(path.join(root, 'launch.log'), 'w');
  const env = { ...process.env, IDEA_VM_OPTIONS: vmOptions };
  delete env.IDEA_PROPERTIES;
  process.stderr.write(`Starting isolated IDEA ${info.version}; artifacts: ${root}\n`);
  const { runOwnedProcess } = require('./process-control.cjs');
  let code;
  try {
    code = await runOwnedProcess(path.resolve(ide, 'Resources', launch.launcherPath), [path.join(root, 'project')],
      { env, stdio: ['ignore', output, output], timeoutMillis: quick ? Math.max(1, quickPolicy.budgetMillis - 3000 - (Date.now() - startedAt))
        : performanceMode === 'off' ? 300000 : 900000, graceMillis: quick ? 1000 : 2000,
        completeWhen: quick ? () => fs.existsSync(path.join(root, 'passed')) : undefined,
        label: 'Isolated IDEA test', onStart: child => fs.writeFileSync(path.join(root, 'ide.pid'), String(child.pid)) });
  } finally { fs.closeSync(output); }
  const report = path.join(root, 'result.jsonl');
  const checks = fs.existsSync(report) ? fs.readFileSync(report, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  if (code !== 0 || !fs.existsSync(path.join(root, 'passed')) || checks.some(item => item.kind === 'FAIL')) {
    process.stdout.write(JSON.stringify({ ide: info.version, exitCode: code, directory: root, checks }, null, 2) + '\n');
    throw new Error(`IDEA preview lifecycle integration failed; inspect ${report} and launch.log`);
  }
  if (crypto.createHash('sha256').update(fs.readFileSync(plugin)).digest('hex') !== pluginSha256) throw new Error('The plugin artifact changed during measurement');
  let performance;
  let comparison;
  if (performanceMode !== 'off') {
    const metrics = require('../performance/metrics.cjs');
    const policy = require('../performance/policy.json');
    const file = path.join(root, 'performance.json');
    performance = { ...JSON.parse(fs.readFileSync(file, 'utf8')), pluginSha256, fixtureSha256,
      host: { platform: process.platform, arch: process.arch, cpuModel: os.cpus()[0].model,
        logicalCpus: os.cpus().length, physicalMemoryBytes: os.totalmem(), nodeVersion: process.version },
      ide: { version: info.version, build: info.buildNumber }, runtimeCache: values['runtime-cache'] ? 'provided' : 'fresh' };
    if (performance.environment.ideBuild !== info.buildNumber) throw new Error('The IDEA installation changed during measurement');
    fs.writeFileSync(file, JSON.stringify(performance, null, 2) + '\n');
    const summary = metrics.summarize([performance], quick ? { ...policy, minimumRuns: 1,
      minimumSamplesPerMetric: quickPolicy.samplesPerMetric, minimumWarmups: quickPolicy.warmups } : policy);
    fs.writeFileSync(path.join(root, 'performance-summary.json'), JSON.stringify(summary, null, 2) + '\n');
    if (performanceMode === 'compare' || quick) {
      comparison = (quick ? metrics.compareQuick : metrics.compare)(summary, JSON.parse(fs.readFileSync(baselinePath, 'utf8')));
      fs.writeFileSync(path.join(root, 'performance-comparison.json'), JSON.stringify(comparison, null, 2) + '\n');
      fs.writeFileSync(path.join(root, 'performance-comparison.md'), metrics.markdownComparison(comparison,
        quick ? 'Quick IDEA preview regression screen (small samples)' : undefined));
    }
  }
  fs.writeFileSync(path.join(root, 'test-duration.json'), JSON.stringify({ elapsedMillis: Date.now() - startedAt,
    mode: performanceMode, budgetMillis: quick ? quickPolicy.budgetMillis : null }, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ ide: info.version, exitCode: code, directory: root, checks, elapsedMillis: Date.now() - startedAt,
    performanceStatus: comparison?.status || (performance ? 'collected' : 'disabled') }, null, 2) + '\n');
  if (comparison?.status === 'regression') throw new Error('IDEA preview performance regressed beyond the baseline policy');
}

main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
