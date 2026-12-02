const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

test('universal macOS runtime accepts supported Node architectures and rejects unsupported platforms, versions and malformed output', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'markdown-interact-runtime-test-'));
  const bin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '';
  try {
    const compile = spawnSync(path.join(bin, 'javac'), ['-encoding', 'UTF-8', '-d', directory,
      path.resolve(__dirname, '../src/main/java/com/github/markdowninteract/RuntimeCompatibility.java'), path.join(__dirname, 'RuntimeCompatibilityTest.java')], { encoding: 'utf8' });
    assert.equal(compile.status, 0, compile.error?.message || compile.stderr);
    const run = spawnSync(path.join(bin, 'java'), ['-cp', directory, 'com.github.markdowninteract.RuntimeCompatibilityTest'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.error?.message || run.stderr);
    assert.match(run.stdout, /checks passed \(13 cases\)/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
