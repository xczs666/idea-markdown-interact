const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const notices = path.join(root, 'scripts/generate-third-party-notices.cjs');

test('notice generator preserves mixed-case licenses, notices, nested font licenses and legacy manifest licenses', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-notices-'));
  try {
    const modules = path.join(directory, 'node_modules');
    const pkg = path.join(modules, '@example', 'renderer');
    fs.mkdirSync(path.join(pkg, 'fonts'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@example/renderer', version: '1.0.0', licenses: [{ type: 'MIT' }], repository: { url: 'https://example.invalid/renderer' } }));
    fs.writeFileSync(path.join(pkg, 'license.md'), 'Original copyright and MIT terms');
    fs.writeFileSync(path.join(pkg, 'NOTICE'), 'Required attribution');
    fs.writeFileSync(path.join(pkg, 'fonts', 'LICENSE.OFL'), 'Original font license');
    const output = path.join(directory, 'output.md');
    const result = spawnSync(process.execPath, [notices, modules, output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const text = fs.readFileSync(output, 'utf8');
    for (const expected of ['@example/renderer', '| MIT |', 'Original copyright and MIT terms', 'Required attribution', 'Original font license']) assert.ok(text.includes(expected), expected);
    const missing = spawnSync(process.execPath, [notices, path.join(directory, 'missing'), output], { encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('publication entry points show help before building or reading dependency paths', () => {
  for (const [executable, args] of [[process.execPath, [notices, '--help']],
    ['/bin/sh', [path.join(root, 'build-plugin.sh'), '--help']],
    ['/bin/sh', [path.join(root, 'test-sidecar.sh'), '--help']],
    [process.execPath, [path.join(root, 'src/main/resources/markdown-interact/markdown-interact-sidecar.cjs'), '--help']]]) {
    const result = spawnSync(executable, args, { cwd: os.tmpdir(), env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Usage:/);
  }
  const invalid = spawnSync('/bin/sh', [path.join(root, 'build-plugin.sh'), 'invalid'], { cwd: os.tmpdir(), encoding: 'utf8' });
  assert.equal(invalid.status, 2);
});

test('sidecar smoke entry rejects invalid arguments and missing offline dependencies without leaving temporary documents', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-interact-smoke-cli-'));
  try {
    const script = path.join(root, 'test-sidecar.sh');
    const env = { PATH: '/usr/bin:/bin', TMPDIR: directory,
      MARKDOWN_INTERACT_TEST_RUNTIME: path.join(directory, 'missing-runtime'), MARKDOWN_INTERACT_TEST_OFFLINE: 'true' };
    const invalid = spawnSync('/bin/sh', [script, 'invalid'], { cwd: directory, env, encoding: 'utf8' });
    assert.equal(invalid.status, 2);
    const missing = spawnSync('/bin/sh', [script], { cwd: directory, env, encoding: 'utf8' });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Bundled Crossnote module is missing/);
    assert.deepEqual(fs.readdirSync(directory), []);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
