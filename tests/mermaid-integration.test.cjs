const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const readline = require('node:readline');
const { exportPdf, cancelPdfExports } = require('../src/main/resources/markdown-interact/pdf-export.cjs');
let child, browser, page, directory, file, source, nextId = 0, errors = [], events = [];
const pending = new Map(), root = path.resolve(__dirname, '..');
const chrome = process.env.MARKDOWN_INTERACT_TEST_BROWSER || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const fence = code => '\n```mermaid\n' + code + '\n```\n';
before(async () => {
  assert.ok(process.env.CROSSNOTE_MODULE_PATH && process.env.MERMAID_ASSET_PATH && process.env.ZENUML_ASSET_PATH && process.env.PLANTUML_JAR, 'Configure the bundled runtime and browser resources');
  directory = fs.mkdtempSync(path.join(tmpdir(), 'markdown-interact-mermaid-integration-'));
  file = path.join(directory, 'document.md'); fs.writeFileSync(file, '');
  child = spawn(process.execPath, [path.join(root, 'src/main/resources/markdown-interact/markdown-interact-sidecar.cjs')], { env: process.env });
  let stderr = ''; child.stderr.on('data', data => stderr += data);
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const reply = JSON.parse(line), waiter = pending.get(reply.id);
    if (!waiter) return;
    pending.delete(reply.id); clearTimeout(waiter.timer);
    reply.error ? waiter.reject(new Error(reply.error)) : waiter.resolve(reply);
  });
  child.on('exit', code => { for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error(`Sidecar exited (${code}): ${stderr}`)); } pending.clear(); });
  child.stdin.on('error', error => { for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); } pending.clear(); });
  const puppeteer = createRequire(path.join(process.env.CROSSNOTE_MODULE_PATH, 'package.json'))('puppeteer-core');
  browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('testSend', async event => {
    events.push(event);
    const methods = { mapMermaidText: 'mapMermaidText', commitMermaidText: 'prepareMermaidTextEdit', locateMermaidText: 'mapMermaidText' };
    if (!methods[event.type]) return;
    const callback = event.type === 'locateMermaidText' ? 'markdownInteractReceiveSourceLocation' : 'markdownInteractReceiveTextEdit';
    try {
      const { result } = await request(methods[event.type], source, { edit: event });
      if (event.type.startsWith('commit')) {
        for (const item of [...result.changes].sort((a,b) => b.from - a.from)) source = source.slice(0, item.from) + item.replacement + source.slice(item.to);
        await page.evaluate(id => window.markdownInteractReceiveTextEdit(id, { committed: true }), event.request);
      } else await page.evaluate((callback, id, result) => window[callback](id, result), callback, event.request, result);
    } catch (error) { await page.evaluate((callback, id, message) => window[callback](id, { error: message }), callback, event.request, error.message); }
  });
});
after(async () => {
  if (browser) await browser.close();
  if (child && child.exitCode === null) { const exited = new Promise(resolve => child.once('exit', resolve)); child.stdin.end(); await exited; }
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});
function request(method, content, extra = {}) {
  if (child.exitCode !== null) return Promise.reject(new Error('Sidecar is not running; exit code: ' + child.exitCode));
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timed out')); }, 120000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, content, file, ...extra }) + '\n');
  });
}
async function mount(content, config = {}) {
  source = content; errors = []; events = [];
  const { html } = await request('render', content, { config });
  const output = path.join(directory, 'preview.html'); fs.writeFileSync(output, html);
  await page.goto(pathToFileURL(output).href, { waitUntil: 'load' });
  const state = await page.evaluate(() => window.markdownInteractReady);
  return { html, state };
}
async function bridge() {
  await page.evaluate(fs.readFileSync(path.join(root, 'src/main/resources/markdown-interact/preview-text-editing.js'), 'utf8'));
  await page.evaluate(() => window.markdownInteractInstallTextEditing(window.testSend));
}
async function clickLabel(label, clickCount) {
  const point = await page.evaluate(label => {
    const svg = document.querySelector('.markdown-interact-mermaid svg');
    const node = window.markdownInteractMermaid.labels(svg).find(node => node.textContent.trim() === label);
    if (!node) throw new Error('Missing label: ' + label);
    node.scrollIntoView({ block: 'center' }); const box = node.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, label);
  await page.mouse.click(point.x, point.y, { clickCount });
}
test('offline HTML renders every registered type and keeps export free of editing metadata', { timeout: 120000 }, async () => {
  const content = '# All types\n' + Object.values(require('./fixtures/mermaid-text.json')).map(fence).join('\n');
  await page.setOfflineMode(true);
  const { html, state } = await mount(content, { browserLayout: true, floatingTocEnabled: false });
  assert.equal(state.status, 'success', JSON.stringify(state));
  assert.equal(state.diagrams.length, Object.keys(require('./fixtures/mermaid-text.json')).length);
  assert.doesNotMatch(html, /data-markdown-interact-diagram=|data-mermaid-source=|markdownInteractInstallTextEditing|globalThis.markdownInteractZenumlParse =/);
  assert.deepEqual(errors, []);
  const registered = await page.evaluate(() => mermaid.getRegisteredDiagramsMetadata().map(d => d.id).filter(id => !['error','---'].includes(id)).sort());
  assert.deepEqual(registered, ['flowchart-elk','mindmap','architecture','agentflow','c4','kanban','classDiagram','er','gantt','info','pie','requirement','sequence','swimlane','flowchart-v2','timeline','gitGraph','stateDiagram','journey','quadrantChart','sankey','packet','xychart','block','eventmodeling','treeView','radar','ishikawa','treemap','railroad','railroadEbnf','railroadAbnf','railroadPeg','venn','wardley','cynefin','usecase','zenuml'].sort());
});
test('trusted renderer runs while Markdown scripts and handlers are blocked', async () => {
  const { state } = await mount('<script>window.documentScriptExecuted=true</script>\n<img src="missing.png" onerror="window.documentHandlerExecuted=true">\n' + fence('flowchart LR\n A[审批] --> B'));
  assert.equal(state.status, 'error');
  assert.ok(state.resources.some(resource => resource.status === 'error'));
  assert.equal(state.diagrams[0].status, 'success');
  assert.equal(await page.evaluate(() => !!(window.documentScriptExecuted || window.documentHandlerExecuted)), false);
  assert.deepEqual(errors, []);
});
test('single click locates exact source; double click edits HTML labels; source button closes first', async () => {
  const content = '# Test\n' + fence('flowchart LR\n A[审批] --> B[完成]');
  assert.equal((await mount(content)).state.status, 'success'); await bridge();
  await clickLabel('审批', 1);
  // Poll the bridge events, not a fixed render delay.
  await new Promise((resolve, reject) => { const start = Date.now(); const poll = () => events.some(e => e.type === 'navigate') ? resolve() : Date.now() - start > 10000 ? reject(new Error('Navigation timed out')) : setTimeout(poll, 20); poll(); });
  const navigation = events.find(e => e.type === 'navigate'); assert.equal(content.slice(navigation.from, navigation.to), '审批');
  events = []; await clickLabel('审批', 2);
  await page.waitForFunction(() => document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false);
  await page.evaluate(() => { const input = document.querySelector('.markdown-interact-label-editor textarea'); input.value = '通过'; });
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control');
  await page.waitForFunction(() => !document.querySelector('.markdown-interact-label-editor'));
  assert.equal(source, content.replace('审批', '通过'));
  await mount(source); await bridge(); events = []; await clickLabel('通过', 2);
  await page.waitForFunction(() => document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false);
  await page.evaluate(() => [...document.querySelectorAll('.markdown-interact-label-editor button')].find(b => b.textContent === '定位源码').click());
  await page.waitForFunction(() => !document.querySelector('.markdown-interact-label-editor'));
  const types = events.map(e => e.type); assert.ok(types.lastIndexOf('textEditing') < types.lastIndexOf('navigate'));
  assert.deepEqual(errors, []);
});
test('generated numbering navigates and explains without keeping an editor open', async () => {
  await mount(fence('sequenceDiagram\n autonumber\n A->>B: Message')); await bridge();
  await clickLabel('1', 2);
  await page.waitForSelector('.markdown-interact-label-notice');
  assert.equal(await page.$('.markdown-interact-label-editor'), null);
  const event = events.find(e => e.type === 'navigate'); assert.match(source.slice(event.from, event.to), /autonumber/);
});
test('combined ZenUML captions let the user edit one independent field', async () => {
  const content = fence('zenuml\nA\nA.hello(id)');
  await mount(content); await bridge(); await clickLabel('hello(id)', 2);
  await page.waitForSelector('.markdown-interact-label-editor select');
  await page.waitForFunction(() => document.querySelector('.markdown-interact-label-editor textarea')?.readOnly === false);
  assert.deepEqual(await page.$$eval('.markdown-interact-label-editor option', options => options.map(option => option.textContent)), ['hello', 'id']);
  await page.select('.markdown-interact-label-editor select', '1');
  await page.waitForFunction(() => document.querySelector('.markdown-interact-label-editor textarea')?.value === 'id' && !document.querySelector('.markdown-interact-label-editor textarea').readOnly);
  await page.type('.markdown-interact-label-editor textarea', 'Request');
  assert.equal(await page.$eval('.markdown-interact-label-editor select', select => select.disabled), true);
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control');
  await page.waitForFunction(() => !document.querySelector('.markdown-interact-label-editor'));
  assert.equal(source, content.replace('hello(id)', 'hello(idRequest)'));
});
test('a failed diagram leaves other diagrams usable and prevents overwriting a PDF', async () => {
  const content = fence('flowchart LR\n A --> B') + fence('this is invalid Mermaid');
  const { state } = await mount(content, { browserLayout: true });
  assert.equal(state.status, 'error'); assert.equal(state.diagrams[0].status, 'success'); assert.equal(state.diagrams[1].status, 'error');
  const output = path.join(directory, 'document.pdf'), cache = path.join(directory, 'cache');
  fs.writeFileSync(output, 'Existing PDF');
  await assert.rejects(request('exportPdf', content, { pdf: { chrome, output, cache } }), /rendering failed/i);
  assert.equal(fs.readFileSync(output, 'utf8'), 'Existing PDF');
  assert.deepEqual(fs.readdirSync(cache), []);
  await request('exportPdf', '# PDF\n' + Object.values(require('./fixtures/mermaid-text.json')).map(fence).join('\n'), { pdf: { chrome, output, cache } });
  assert.equal(fs.readFileSync(output).subarray(0,5).toString(), '%PDF-');
  assert.deepEqual(fs.readdirSync(cache), []);
  assert.equal(fs.readdirSync(directory).some(name => name.startsWith('.markdown-interact-')), false);
});
test('PDF timeout closes its browser, removes temporary files and preserves output', async () => {
  let closed = false, printed = false;
  const cache = path.join(directory, 'timeout-cache'), output = path.join(directory, 'timeout.pdf'); fs.writeFileSync(output, 'Original');
  const fake = { launch: async () => ({ newPage: async () => ({ goto: async () => {}, waitForFunction: async () => { throw new Error('Render wait timed out'); }, pdf: async () => { printed = true; } }), close: async () => { closed = true; } }) };
  await assert.rejects(exportPdf({ html: '<html></html>', chrome, output, cache }, fake), /timed out/);
  assert.ok(closed); assert.equal(printed, false); assert.equal(fs.readFileSync(output, 'utf8'), 'Original'); assert.deepEqual(fs.readdirSync(cache), []);
});
test('PDF refuses missing images without replacing an existing file', async () => {
  const output = path.join(directory, 'missing-image.pdf'), cache = path.join(directory, 'image-cache');
  fs.writeFileSync(output, 'Original');
  await assert.rejects(request('exportPdf', '![missing](does-not-exist.png)\n' + fence('flowchart LR\nA-->B'), { pdf: { chrome, output, cache } }), /image loading failed/i);
  assert.equal(fs.readFileSync(output, 'utf8'), 'Original'); assert.deepEqual(fs.readdirSync(cache), []);
});
test('PDF cleanup still removes temporary files when browser close throws', async () => {
  const cache = path.join(directory, 'close-cache'), output = path.join(directory, 'close.pdf');
  const fake = { launch: async () => ({ newPage: async () => { throw new Error('Page unavailable'); }, close: async () => { throw new Error('Close failed'); } }) };
  await assert.rejects(exportPdf({ html: '<html></html>', chrome, output, cache }, fake), /Close failed/);
  assert.deepEqual(fs.readdirSync(cache), []);
});
test('PDF cancellation closes the owned browser and removes temporary files', async () => {
  const cache = path.join(directory, 'cancel-cache'), output = path.join(directory, 'cancel.pdf');
  let started, closed = false;
  const ready = new Promise(resolve => { started = resolve; });
  const fake = { launch: async () => ({ newPage: async () => { started(); return { goto: () => new Promise(() => {}) }; }, close: async () => { closed = true; } }) };
  const exporting = exportPdf({ html: '<html></html>', chrome, output, cache }, fake);
  await ready; cancelPdfExports();
  await assert.rejects(exporting, /cancelled/); assert.ok(closed); assert.deepEqual(fs.readdirSync(cache), []);
});
test('PDF delivery preserves the old file if shutdown fails after printing', async () => {
  const cache = path.join(directory, 'delivery-cache'), output = path.join(directory, 'delivery.pdf');
  fs.writeFileSync(output, 'Original');
  const fake = { launch: async () => ({ newPage: async () => ({
    goto: async () => {}, waitForFunction: async () => {}, evaluate: async () => ({status: 'success'}),
    pdf: async options => fs.writeFileSync(options.path, '%PDF-' + '0'.repeat(100))
  }), close: async () => { throw new Error('Close failed'); } }) };
  await assert.rejects(exportPdf({ html: '<html></html>', chrome, output, cache }, fake), /Close failed/);
  assert.equal(fs.readFileSync(output, 'utf8'), 'Original'); assert.deepEqual(fs.readdirSync(cache), []);
});
