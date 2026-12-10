const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const metrics = require('./performance/metrics.cjs');
const policy = require('./performance/policy.json');

function report(timing = 400, changes = {}) {
  return { schemaVersion: 1, protocol: metrics.PROTOCOL, fixtureSha256: 'a'.repeat(64), pluginSha256: 'b'.repeat(64),
    environment: { javaVersion: 'test-jbr', viewport: { width: 800, height: 600, visibility: 'visible' } },
    host: { platform: 'darwin', arch: 'arm64', cpuModel: 'Fixture CPU' }, ide: { build: '263.fixture' },
    settings: { refreshDelayMillis: 300 }, warmups: 3, iterations: 20, firstPreviewMs: 2000,
    samples: Object.fromEntries(metrics.METRICS.map(name => [name, Array(20).fill(timing)])), ...changes };
}

test('performance quantiles use nearest rank and preserve tail latency', () => {
  const stats = metrics.statistics(Array.from({ length: 20 }, (_, index) => index + 1));
  assert.deepEqual(stats, { count: 20, p50Ms: 10, p95Ms: 19, minMs: 1, maxMs: 20, meanMs: 10.5 });
  assert.throws(() => metrics.statistics([1, NaN]), /finite and positive/);
});

test('performance gate catches median and tail regressions while allowing the absolute noise floor', () => {
  const baseline = metrics.createBaseline([report(), report(410)], policy, { version: 'fixture' });
  assert.equal(metrics.compare(metrics.summarize([report(495)], policy), baseline).status, 'pass');
  const slow = metrics.compare(metrics.summarize([report(520)], policy), baseline);
  assert.equal(slow.status, 'regression');
  assert.equal(slow.checks.length, 8);
  assert.ok(slow.checks.every(item => item.status === 'regression'));
  const tail = report();
  tail.samples.reload[18] = 900; tail.samples.reload[19] = 1000;
  const tailOnly = metrics.compare(metrics.summarize([tail], policy), baseline);
  assert.equal(tailOnly.checks.find(item => item.metric === 'reload' && item.statistic === 'p50Ms').status, 'pass');
  assert.equal(tailOnly.checks.find(item => item.metric === 'reload' && item.statistic === 'p95Ms').status, 'regression');
  assert.match(metrics.markdownComparison(tailOnly), /reload \| p95Ms .*regression/);
});

test('performance baselines reject incomparable contexts, partial runs, hidden previews and unstable sessions', () => {
  const baseline = metrics.createBaseline([report(), report()], policy, { version: 'fixture' });
  for (const changed of [report(400, { host: { cpuModel: 'Other CPU' } }),
    report(400, { fixtureSha256: 'c'.repeat(64) }), report(400, { settings: { refreshDelayMillis: 0 } }), report(400, { warmups: 4 }),
    report(400, { environment: { javaVersion: 'test-jbr', viewport: { width: 900, height: 600, visibility: 'visible' } } })]) {
    assert.throws(() => metrics.compare(metrics.summarize([changed], policy), baseline), /Incomparable/);
  }
  assert.throws(() => metrics.createBaseline([report()], policy), /multiple independent/);
  assert.throws(() => metrics.createBaseline([report(), report(900)], policy), /Unstable/);
  assert.throws(() => metrics.createBaseline([report(), report(400, { pluginSha256: 'c'.repeat(64) })], policy), /different plugin artifacts/);
  assert.throws(() => metrics.createBaseline([report(800), report(800)], policy, {}, metrics.summarize([report()], policy)), /reference/);
  const partial = report(); partial.samples.reopen.pop();
  assert.throws(() => metrics.summarize([partial], policy), /incomplete.*reopen/);
  assert.throws(() => metrics.summarize([report(400, { warmups: 0 })], policy), /warmups/);
  assert.throws(() => metrics.summarize([report(400, { environment: { viewport: { width: 1, height: 1, visibility: 'hidden' } } })], policy), /visible/);
  const tampered = structuredClone(baseline); tampered.context.settings.refreshDelayMillis = 0;
  assert.throws(() => metrics.compare(metrics.summarize([report()], policy), tampered), /checksum/);
});

test('quick screening allows fewer samples explicitly and checks sample maxima without claiming p95 coverage', () => {
  const baseline = metrics.createBaseline([report(), report()], policy, {});
  const quickPolicy = { ...policy, minimumRuns: 1, minimumSamplesPerMetric: 3, minimumWarmups: 1 };
  const quick = report(400, { warmups: 1, iterations: 3,
    samples: Object.fromEntries(metrics.METRICS.map(name => [name, [400, 410, 420]])) });
  assert.throws(() => metrics.summarize([quick], policy), /warmups/);
  let comparison = metrics.compareQuick(metrics.summarize([quick], quickPolicy), baseline);
  assert.equal(comparison.status, 'pass');
  assert.equal(comparison.kind, 'quick-performance-screen');
  assert.ok(comparison.checks.every(check => ['sampleP50Ms', 'sampleMaxMs'].includes(check.statistic)));
  quick.samples.reload[2] = 600;
  comparison = metrics.compareQuick(metrics.summarize([quick], quickPolicy), baseline);
  assert.equal(comparison.checks.find(check => check.metric === 'reload' && check.statistic === 'sampleMaxMs').status, 'regression');
  quick.environment.viewport.width = 900;
  assert.throws(() => metrics.compareQuick(metrics.summarize([quick], quickPolicy), baseline), /Incomparable/);
});

test('performance commands show help without dependencies and reject invalid options before creating artifacts', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-perf-cli-'));
  try {
    for (const name of ['run-preview-lifecycle.cjs', 'run-preview-performance.cjs']) {
      const script = path.join(__dirname, 'idea', name);
      const help = spawnSync(process.execPath, [script, '--help'], { cwd: directory, env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
      assert.equal(help.status, 0, help.stderr); assert.match(help.stdout, /Usage:/);
      const invalid = spawnSync(process.execPath, [script, '--performance-samples', '0'], { cwd: directory, encoding: 'utf8' });
      assert.notEqual(invalid.status, 0);
    }
    assert.deepEqual(fs.readdirSync(directory), []);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('recording a baseline never overwrites an existing file without a second explicit option', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-baseline-protection-'));
  try {
    const file = path.join(directory, 'baseline.json');
    fs.writeFileSync(file, 'Existing reviewed baseline\n');
    const result = spawnSync(process.execPath, [path.join(__dirname, 'idea/run-preview-performance.cjs'),
      '--ide-home', '/missing-ide', '--plugin-jar', '/missing-plugin.jar', '--directory', path.join(directory, 'run'),
      '--record-baseline', '--performance-baseline', file], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /explicitly pass --replace-baseline/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'Existing reviewed baseline\n');
    assert.deepEqual(fs.readdirSync(directory), ['baseline.json']);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('performance reports fingerprint the measured fixture snapshot across source edits', { skip: process.platform === 'win32' }, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-fixture-snapshot-'));
  const write = (relative, content, mode) => {
    const file = path.join(directory, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { mode });
    return file;
  };
  const hash = content => crypto.createHash('sha256').update(content).digest('hex');
  try {
    // Exercise the real CLI in a disposable repository; only the JDK and IDEA
    // commands are stubs, so no installed IDE or repository fixture is changed.
    for (const relative of ['tests/idea/run-preview-lifecycle.cjs', 'tests/idea/process-control.cjs',
      'tests/idea/preview-lifecycle-plugin.xml', 'tests/performance/metrics.cjs',
      'tests/performance/policy.json', 'tests/performance/quick-policy.json',
      'src/main/resources/META-INF/markdown-interact-jcef.xml']) {
      write(relative, fs.readFileSync(path.join(__dirname, '..', relative)));
    }
    const original = '# Original benchmark fixture\n';
    const revised = '# Revised benchmark fixture\n';
    const fixture = write('tests/performance/fixture.md', original);
    const plugin = write('candidate.jar', 'Stub plugin artifact');
    const ide = path.join(directory, 'ide');
    write('ide/Resources/product-info.json', JSON.stringify({ version: 'fixture', buildNumber: '263.fixture',
      launch: [{ os: 'macOS', arch: process.arch === 'arm64' ? 'aarch64' : 'x86_64',
        launcherPath: 'launcher', vmOptionsFilePath: 'idea.vmoptions' }] }));
    write('ide/Resources/idea.vmoptions', '');
    for (const name of ['javac', 'jar']) write(`jdk/bin/${name}`, `#!${process.execPath}\n`, 0o755);
    const expectedReport = write('report.json', JSON.stringify(report(400, {
      environment: { ideBuild: '263.fixture', viewport: { width: 800, height: 600, visibility: 'visible' } },
    })));
    write('ide/Resources/launcher', `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const options = fs.readFileSync(process.env.IDEA_VM_OPTIONS, 'utf8');
const root = options.split('\\n').find(line => line.startsWith('-Dmarkdowninteract.lifecycle.directory=')).split('=').slice(1).join('=');
const measured = fs.readFileSync(path.join(root, 'project/performance.md'));
fs.writeFileSync(path.join(root, 'measured-fixture.md'), measured);
fs.writeFileSync(${JSON.stringify(fixture)}, ${JSON.stringify(revised)});
// The real benchmark also edits its local document; hash the initial snapshot.
fs.appendFileSync(path.join(root, 'project/performance.md'), '\\nPerformance update 1\\n');
fs.copyFileSync(${JSON.stringify(expectedReport)}, path.join(root, 'performance.json'));
fs.writeFileSync(path.join(root, 'passed'), 'passed');
`, 0o755);
    // The macOS launcher is stubbed, so run its orchestration on POSIX CI too.
    const bootstrap = write('run.cjs', "Object.defineProperty(process, 'platform', { value: 'darwin' });\n"
      + "process.argv.splice(1, 1);\nrequire(process.argv[1]);\n");
    const reports = [];
    for (const [index, expected] of [original, revised].entries()) {
      const output = path.join(directory, `run-${index}`);
      const result = spawnSync(process.execPath, [bootstrap, path.join(directory, 'tests/idea/run-preview-lifecycle.cjs'),
        '--ide-home', ide, '--plugin-jar', plugin, '--directory', output, '--performance-mode', 'collect', '--performance-only'],
      { env: { ...process.env, JAVA_TEST_HOME: path.join(directory, 'jdk') }, encoding: 'utf8', timeout: 10000 });
      assert.equal(result.status, 0, result.stderr + (fs.existsSync(path.join(output, 'launch.log'))
        ? fs.readFileSync(path.join(output, 'launch.log'), 'utf8') : ''));
      assert.equal(fs.readFileSync(path.join(output, 'measured-fixture.md'), 'utf8'), expected);
      const measuredReport = JSON.parse(fs.readFileSync(path.join(output, 'performance.json'), 'utf8'));
      assert.equal(measuredReport.fixtureSha256, hash(expected));
      assert.notEqual(measuredReport.fixtureSha256, hash(fs.readFileSync(path.join(output, 'project/performance.md'))));
      reports.push(measuredReport);
    }
    assert.equal(fs.readFileSync(fixture, 'utf8'), revised);
    assert.throws(() => metrics.summarize(reports, policy), /Incomparable/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a failing startup callback preserves its error and reaps the owned worker', { skip: process.platform === 'win32', timeout: 5000 }, async () => {
  const { runOwnedProcess } = require('./idea/process-control.cjs');
  const failure = Object.assign(new Error('Failed to write ide.pid'), { code: 'ENOSPC' });
  const listeners = ['SIGINT', 'SIGTERM'].map(signal => process.listenerCount(signal));
  let worker;
  try {
    await assert.rejects(runOwnedProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
      { stdio: 'ignore', timeoutMillis: 1000, onStart: child => { worker = child; throw failure; } }), error => error === failure);
    assert.throws(() => process.kill(worker.pid, 0), { code: 'ESRCH' });
    assert.notEqual(worker.signalCode, null, 'The worker must be reaped before rejection');
    assert.deepEqual(['SIGINT', 'SIGTERM'].map(signal => process.listenerCount(signal)), listeners);
  } finally {
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      const exited = new Promise(resolve => worker.once('exit', resolve));
      try { process.kill(-worker.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      await exited;
    }
  }
});

test('owned worker cleanup preserves exit codes and spawn failures', { skip: process.platform === 'win32', timeout: 5000 }, async () => {
  const { runOwnedProcess } = require('./idea/process-control.cjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-spawn-failure-'));
  try {
    for (const code of [0, 7]) {
      assert.equal(await runOwnedProcess(process.execPath, ['-e', `process.exit(${code})`],
        { stdio: 'ignore', timeoutMillis: 1000 }), code);
    }
    await assert.rejects(runOwnedProcess(path.join(directory, 'missing-command'), [],
      { stdio: 'ignore', timeoutMillis: 1000 }), { code: 'ENOENT' });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('cancelling a benchmark worker stops only its owned descendant process group', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-owned-process-'));
  const pids = path.join(directory, 'pids.json');
  const worker = path.join(directory, 'worker.cjs');
  const controller = path.join(directory, 'controller.cjs');
  fs.writeFileSync(worker, `const {spawn}=require('node:child_process');const fs=require('node:fs');
    const child=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});process.stdout.write('ready');setInterval(()=>{},1000)"],{stdio:['ignore','pipe','ignore']});
    child.stdout.once('data',()=>fs.writeFileSync(${JSON.stringify(pids)},JSON.stringify({worker:process.pid,descendant:child.pid})));setInterval(()=>{},1000);`);
  fs.writeFileSync(controller, `const {runOwnedProcess}=require(${JSON.stringify(path.join(__dirname, 'idea/process-control.cjs'))});
    runOwnedProcess(process.execPath,[${JSON.stringify(worker)}],{stdio:'ignore'}).then(code=>{process.exitCode=code||0}).catch(()=>{process.exitCode=1});`);
  const processController = spawn(process.execPath, [controller], { stdio: 'ignore' });
  const completion = new Promise(resolve => processController.once('exit', resolve));
  let owned;
  try {
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(pids) && Date.now() < deadline) await delay(20);
    owned = JSON.parse(fs.readFileSync(pids, 'utf8'));
    processController.kill('SIGTERM');
    assert.equal(await completion, 1);
    function alive(pid) {
      try { process.kill(pid, 0); return true; }
      catch (error) { if (error.code === 'ESRCH') return false; throw error; }
    }
    const reaped = Date.now() + 2000;
    while ((alive(owned.worker) || alive(owned.descendant)) && Date.now() < reaped) await delay(20);
    assert.equal(alive(owned.worker), false);
    assert.equal(alive(owned.descendant), false);
    assert.doesNotThrow(() => process.kill(process.pid, 0));
  } finally {
    if (owned) { try { process.kill(-owned.worker, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
    processController.kill('SIGKILL');
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('an owned worker exceeding its time budget fails and is terminated', { skip: process.platform === 'win32', timeout: 5000 }, async () => {
  const { runOwnedProcess } = require('./idea/process-control.cjs');
  let pid;
  const started = Date.now();
  await assert.rejects(runOwnedProcess(process.execPath,
    ['-e', "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],
    { stdio: 'ignore', timeoutMillis: 150, graceMillis: 50, onStart: child => { pid = child.pid; } }), /timed out/);
  assert.ok(Date.now() - started < 2000);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('a completed quick worker is cleaned up without waiting for application shutdown', { skip: process.platform === 'win32', timeout: 5000 }, async () => {
  const { runOwnedProcess } = require('./idea/process-control.cjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-quick-complete-'));
  const marker = path.join(directory, 'passed');
  let pid;
  try {
    const code = await runOwnedProcess(process.execPath,
      ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)},'passed');setInterval(()=>{},1000)`],
      { stdio: 'ignore', timeoutMillis: 2000, graceMillis: 50, completeWhen: () => fs.existsSync(marker),
        onStart: child => { pid = child.pid; } });
    assert.equal(code, 0);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
