const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { createMermaidEditor, fenceAt } = require('../src/main/resources/markdown-interact/mermaid-editing.cjs');
const fields = require('../src/main/resources/markdown-interact/mermaid-fields.cjs');
const resources = path.resolve(__dirname, '../src/main/resources/markdown-interact');
let browser, page;
const renderer = fs.readFileSync(path.join(resources, 'mermaid-browser.js'), 'utf8');
const fieldScript = fs.readFileSync(path.join(resources, 'mermaid-fields.cjs'), 'utf8');
const fixtures = require('./fixtures/mermaid-text.json');
before(async () => {
  assert.ok(process.env.CROSSNOTE_MODULE_PATH, 'Set CROSSNOTE_MODULE_PATH to the installed Crossnote module');
  assert.ok(process.env.MERMAID_ASSET_PATH, 'Set MERMAID_ASSET_PATH to the pinned standalone Mermaid asset');
  const puppeteer = createRequire(path.join(process.env.CROSSNOTE_MODULE_PATH, 'package.json'))('puppeteer-core');
  browser = await puppeteer.launch({ executablePath: process.env.MARKDOWN_INTERACT_TEST_BROWSER || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  page = await browser.newPage();
  // The external ZenUML dependency uses browser storage during initialization.
  // Test the file origin used by exported pages, with no network server.
  await page.goto(pathToFileURL(path.join(__dirname, 'fixtures/blank.html')).href);
  await page.addScriptTag({ path: process.env.MERMAID_ASSET_PATH });
  const zen = fs.readFileSync(process.env.ZENUML_ASSET_PATH, 'utf8');
  await page.addScriptTag({ content: zen.replace('var detector_default = plugin;', 'var detector_default = plugin; globalThis.markdownInteractZenumlParse = code => {init_zenuml_esm();return R82(code);}; globalThis.markdownInteractZenumlScene = code => {init_zenuml_esm();return XI(code).geometry;};') });
  await page.evaluate(fs.readFileSync(path.join(resources, 'zenuml-browser.js'), 'utf8'));
  await page.evaluate(script => { const module = { exports: {} }; eval(script); window.markdownInteractMermaidFields = module.exports; }, fieldScript);
});
after(async () => { if (browser) await browser.close(); });
async function mount(code) {
  await page.evaluate(code => {
    document.body.innerHTML = '<div class="mermaid" data-markdown-interact-diagram="fixture"></div>';
    document.querySelector('.mermaid').textContent = code;
  }, code);
  await page.evaluate(renderer);
  const state = await page.evaluate(() => window.markdownInteractReady);
  assert.equal(state.status, 'success', JSON.stringify(state));
}
async function edit(code, label, value, occurrence = 0) {
  await mount(code);
  return page.evaluate(async ({ label, value, occurrence }) => {
    const texts = window.markdownInteractMermaidFields.mermaidTexts(document.querySelector('.mermaid svg').outerHTML);
    const normal = text => text.replace(/\s+/g, ' ').trim();
    let indices = texts.flatMap((text, index) => normal(text) === normal(label) ? [index] : []);
    if (!indices.length) indices = texts.flatMap((text, index) => normal(text).includes(normal(label)) ? [index] : []);
    if (indices.length <= occurrence) throw new Error('Missing label: ' + label + ' in ' + JSON.stringify(texts));
    const index = indices[occurrence], result = await window.markdownInteractMermaid.map('fixture', index);
    if (!result.target) throw new Error('Expected an editable label: ' + JSON.stringify(result));
    await window.markdownInteractMermaid.prepare('fixture', index, value);
    return result.target;
  }, { label, value, occurrence });
}
test('fences preserve UTF-16 offsets and CRLF', () => {
  const source = '# 😀\r\n~~~mermaid\r\nflowchart LR\r\n A --> B\r\n~~~\r\n';
  const fence = fenceAt(source, 2);
  assert.equal(source.slice(fence.from, fence.to), 'flowchart LR\r\n A --> B\r\n');
  assert.equal(fenceAt('> ```mermaid\n> A --> B\n> ```', 1), null);
});
for (const [name, code] of Object.entries(fixtures)) test('core type renders and edits: ' + name, { timeout: 60000 }, async () => {
  if (name === 'info') {
    await mount(code);
    const target = await page.evaluate(() => window.markdownInteractMermaid.map('fixture', 0));
    assert.equal(target.readOnly, true); assert.match(target.reason, /版本信息/);
    return;
  }
  const target = await edit(code, 'hello', 'Updated');
  const changed = fields.applyChanges(code, fields.changesFor(target, 'Updated', target.semantic.family));
  assert.ok(changed.includes('Updated'));
  await mount(changed);
  // Audit every rendered label, including default captions and generated data.
  // An ordinary mapping failure must not be counted as generated content.
  const labels = await page.evaluate(async () => {
    const texts = window.markdownInteractMermaidFields.mermaidTexts(document.querySelector('svg').outerHTML);
    for (let index = 0; index < texts.length; index++) {
      if (!texts[index].trim()) continue;
      try {
        const result = await window.markdownInteractMermaid.map('fixture', index);
        if (!result.target && !(result.readOnly && result.reason && Number.isInteger(result.from))) throw new Error('Missing binding');
      } catch (error) { throw new Error(JSON.stringify(texts[index]) + ': ' + error.message); }
    }
    return texts.length;
  });
  assert.ok(labels > 0);
});
test('same-name nodes bind to the selected field', async () => {
  const code = fixtures.flowchart;
  const target = await edit(code, 'hello', 'Second', 1);
  assert.equal(fields.applyChanges(code, fields.changesFor(target, 'Second', 'flowchart')), 'flowchart LR\n A[hello] --> B[Second]');
});
for (const fixture of require('./fixtures/mermaid-fields.json')) test('explicit field: ' + fixture.name, { timeout: 60000 }, async () => {
  if (fixture.notRendered) {
    await mount(fixture.code);
    assert.equal(await page.evaluate(label => window.markdownInteractMermaidFields.mermaidTexts(document.querySelector('svg').outerHTML).some(text => text.includes(label)), fixture.label), false, fixture.notRendered);
    return;
  }
  if (fixture.family === 'info') {
    await mount(fixture.code);
    // The official info renderer does not display the supplied title.
    assert.deepEqual(await page.evaluate(() => window.markdownInteractMermaidFields.mermaidTexts(document.querySelector('svg').outerHTML)), ['v12.4.0']);
    return;
  }
  const target = await edit(fixture.code, fixture.label, 'Updated');
  assert.ok(target.semantic.paths.length);
});
test('bare ID renames all references and preserves explicit labels', async () => {
  const code = 'flowchart LR\n A --> B["审批"]\n C --> A\n A --> D["A"]';
  const target = await edit(code, 'A', 'Request');
  assert.ok(target.rename);
  const changed = fields.applyChanges(code, fields.changesFor(target, 'Request', 'flowchart'));
  assert.equal(changed, 'flowchart LR\n Request --> B["审批"]\n C --> Request\n Request --> D["A"]');
  const label = await edit(code, '审批', '通过');
  assert.equal(fields.applyChanges(code, fields.changesFor(label, '通过', 'flowchart')), code.replace('审批', '通过'));
});
test('rename collision and source injection are rejected', async () => {
  const code = 'flowchart LR\n A --> B';
  await mount(code);
  const error = await page.evaluate(async () => {
    const labels = window.markdownInteractMermaidFields.mermaidTexts(document.querySelector('svg').outerHTML);
    const index = labels.indexOf('A'); await window.markdownInteractMermaid.map('fixture', index);
    try { await window.markdownInteractMermaid.prepare('fixture', index, 'B'); return ''; } catch (error) { return error.message; }
  });
  assert.match(error, /validation|references|merge|structure/i);
});
test('native session rejects stale snapshots and prepares linked changes', async () => {
  const code = 'flowchart LR\n A --> B\n C --> A\n';
  const target = await edit(code, 'A', 'Request');
  const editor = createMermaidEditor(), content = '```mermaid\n' + code + '```\n', file = '/test/document.md';
  const annotated = editor.attach('<div data-source-line="1" class="mermaid">' + code.replaceAll('>', '&gt;') + '</div>', file, content);
  const diagram = /data-markdown-interact-diagram="([^"]+)"/.exec(annotated)[1];
  const mapped = editor.map({ file, content, edit: { diagram, target } });
  assert.equal(content.slice(mapped.from, mapped.to), 'A');
  assert.throws(() => editor.prepare({ file, content: content + '\n', edit: { session: mapped.session, value: 'Request' } }), /source changed/i);
  const result = editor.prepare({ file, content, edit: { session: mapped.session, value: 'Request' } });
  assert.equal(result.changes.length, 2);
  for (const change of result.changes) assert.equal(content.slice(change.from, change.to), change.expected);
});
for (const fixture of require('./fixtures/mermaid-edge-cases.json')) test('edge case: ' + fixture.name, { timeout: 60000 }, async () => {
  if (fixture.rejectMap) {
    await mount(fixture.code);
    const result = await page.evaluate(async label => {
      const texts = window.markdownInteractMermaidFields.mermaidTexts(document.querySelector('svg').outerHTML);
      return window.markdownInteractMermaid.map('fixture', texts.indexOf(label));
    }, fixture.label);
    assert.equal(result.readOnly, true); return;
  }
  if (fixture.reject) { await assert.rejects(edit(fixture.code, fixture.label, fixture.value)); return; }
  const target = await edit(fixture.code, fixture.label, fixture.value);
  const changed = fields.applyChanges(fixture.code, fields.changesFor(target, fixture.value, target.semantic.family));
  assert.ok(changed.includes(fixture.sourceIncludes), changed);
});
test('ZenUML bare participants rename their references', async () => {
  const code = 'zenuml\nA\nB\nA.hello() { B.world() }\nA.again()';
  const target = await edit(code, 'A', 'Request');
  assert.ok(target.rename);
  const changed = fields.applyChanges(code, fields.changesFor(target, 'Request', 'zenuml'));
  assert.equal(changed, code.replaceAll('A', 'Request'));
});
for (const [name, code, label, value] of [
  ['ER linked entities', 'erDiagram\n A ||--o{ B : relates\n C }o--|| A : references', 'A', 'Request'],
  ['ZenUML method', 'zenuml\nA\nB\nA.hello(id) { B.world() }', 'hello(id)', 'approve'],
  ['ZenUML return', 'zenuml\nA.hello() { return result }', 'result', 'updated'],
  ['ZenUML condition', 'zenuml\nif (allowed) { A.hello() }', 'allowed', 'ready'],
  ['ZenUML group', 'zenuml\ngroup "Team" { A as "Person" B }\nA.hello() { B.world() }', 'Team', 'Updated'],
  ['Requirement risk', fixtures.requirement, 'Risk: High', 'low'],
  ['Requirement verification', fixtures.requirement, 'Verification: Test', 'inspection'],
  ['Treemap value', fixtures.treemap, '2', '7'],
  ['numeric packet label', 'packet\n0-15: "123"', '123', '456'],
  ['numeric XY category', 'xychart\nx-axis ["123", "456"]\ny-axis 0 --> 10\nbar [2, 3]', '123', 'Updated']
]) test('additional field: ' + name, async () => {
  const target = await edit(code, label, value);
  const changed = fields.applyChanges(code, fields.changesFor(target, value, target.semantic.family));
  await mount(changed);
});
for (const [name, code, label, value, expected] of [
  ['sequence note participants', 'sequenceDiagram\n participant A\n participant B\n Note over A,B: A is prose\n A->>B: call', 'A', 'Request', 'Note over Request,B: A is prose'],
  ['configured GitGraph main', '---\nconfig:\n gitGraph:\n  mainBranchName: trunk\n---\ngitGraph\n commit\n branch dev\n commit\n checkout trunk\n merge dev', 'trunk', 'stable', 'checkout stable'],
  ['Sankey inline colors', '---\nconfig:\n sankey:\n  nodeColors: {A: "red", B: "blue"}\n---\nsankey-beta\nA,B,3', 'A', 'Request', 'nodeColors: {"Request": "red", B: "blue"}'],
  ['Sankey directive colors', '%%{init: {"sankey": {"nodeColors": {"A": "red", "B": "blue"}}}}%%\nsankey-beta\nA,B,3', 'A', 'Request', '"Request": "red"'],
  ['ZenUML creation and references', 'zenuml\nA\nB\nA.hello(){ new B() ref(named,A,B) }', 'B', 'Worker', 'ref(named,A,Worker)'],
  ['Treemap equal values', 'treemap-beta\n "Group"\n  "One": 2\n  "Two": 2', '2', '9', '"One": 9'],
  ['Treemap formatted values', '---\nconfig:\n treemap:\n  valueFormat: "$0,0"\n---\ntreemap-beta\n "Group"\n  "One": 2000\n  "Two": 3000', '$2,000', '7000', '"One": 7000']
]) test('linked and formatted field: ' + name, async () => {
  const target = await edit(code, label, value);
  const changed = fields.applyChanges(code, fields.changesFor(target, value, target.semantic.family));
  assert.ok(changed.includes(expected), changed);
  await mount(changed);
});
test('Treemap generated totals never bind to an equal leaf value', async () => {
  await mount('treemap-beta\n "Group"\n  "One": 2');
  const result = await page.evaluate(async () => {
    const index = markdownInteractMermaid.labels(document.querySelector('svg')).findIndex(node => node.classList.contains('treemapSectionValue'));
    return markdownInteractMermaid.map('fixture', index);
  });
  assert.equal(result.readOnly, true); assert.match(result.reason, /合计/);
});
test('ZenUML assigned creations expose instance/type fields and preserve linked references', async () => {
  const code = 'zenuml\nA\nA.hello(){ item = new Worker() "item:Worker".work() ref(named,A,"item:Worker") }';
  const instance = await edit(code, 'item:Worker', 'request');
  const changed = fields.applyChanges(code, fields.changesFor(instance, 'request', 'zenuml'));
  assert.equal(changed, code.replaceAll('item', 'request'));
  await mount(code);
  const type = await page.evaluate(async () => {
    const index = markdownInteractMermaid.labels(document.querySelector('svg')).findIndex(node => node.textContent.trim() === 'item:Worker');
    const result = await markdownInteractMermaid.map('fixture', index);
    if (JSON.stringify(result.choices) !== JSON.stringify(['item', 'Worker'])) throw new Error('Expected instance and type choices: ' + JSON.stringify(result.choices));
    const target = await markdownInteractMermaid.choose('fixture', index, 1);
    await markdownInteractMermaid.prepare('fixture', index, 'Processor');
    return target;
  });
  assert.equal(fields.applyChanges(code, fields.changesFor(type, 'Processor', 'zenuml')), code.replaceAll('Worker', 'Processor'));
});
test('Treemap truncated labels edit their full source name without changing siblings', async () => {
  const name = 'A very long ordinary source label that cannot fit inside the small rectangle';
  const code = 'treemap-beta\n"' + name + '"\n    "Child": 10\n"Other"\n    "Sibling": 100';
  await mount(code);
  const target = await page.evaluate(async name => {
    const labels = markdownInteractMermaid.labels(document.querySelector('svg'));
    const index = labels.findIndex(node => /\.\.\.|…/.test(node.textContent));
    if (index < 0) throw new Error('Expected the pinned renderer to truncate the long source label: ' + labels.map(n => n.textContent));
    const result = await markdownInteractMermaid.map('fixture', index);
    if (result.target?.value !== name) throw new Error('Expected the full editable source label: ' + JSON.stringify(result));
    await markdownInteractMermaid.prepare('fixture', index, 'Updated');
    return result.target;
  }, name);
  assert.equal(fields.applyChanges(code, fields.changesFor(target, 'Updated', 'treemap')), code.replace(name, 'Updated'));
});
test('calculated Mermaid output navigates to all contributing statements', async () => {
  for (const [code, selector, expected] of [
    ['pie\n"First": 3\n"Second": 7', '.slice', ['"First": 3', '"Second": 7']],
    ['sankey-beta\nA,B,3\nB,C,2', '.markdown-interact-sankey-value', ['A,B,3', 'B,C,2']],
    ['treemap-beta\n"Group"\n  "First": 3\n  "Second": 7', '.treemapSectionValue', ['"First": 3', '"Second": 7']],
    ['packet\n0-15: "First"\n16-31: "Second"', '.packetByte', ['0-15: "First"', '16-31: "Second"']]
  ]) {
    await mount(code);
    const result = await page.evaluate(async selector => {
      const labels = markdownInteractMermaid.labels(document.querySelector('svg'));
      const index = labels.findIndex(node => node.matches(selector) && node.textContent.trim());
      if (index < 0) throw new Error('Missing generated label: ' + selector);
      return markdownInteractMermaid.map('fixture', index);
    }, selector);
    assert.equal(result.readOnly, true);
    const range = code.slice(result.from, result.to);
    for (const statement of expected) assert.ok(range.includes(statement), range);
  }
});
