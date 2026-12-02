const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
test('native edit plan validates all ranges before applying UTF-16 replacements', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'markdown-interact-java-test-'));
  const bin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '';
  try {
    const compile = spawnSync(path.join(bin, 'javac'), ['-encoding', 'UTF-8', '-d', directory,
      path.resolve(__dirname, '../src/main/java/com/github/markdowninteract/SourceEditPlan.java'), path.join(__dirname, 'SourceEditPlanTest.java')], { encoding: 'utf8' });
    assert.equal(compile.status, 0, compile.error?.message || compile.stderr);
    const run = spawnSync(path.join(bin, 'java'), ['-cp', directory, 'com.github.markdowninteract.SourceEditPlanTest'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.error?.message || run.stderr);
    assert.match(run.stdout, /checks passed/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
