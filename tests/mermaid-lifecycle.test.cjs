const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const renderer = fs.readFileSync(path.resolve(__dirname, '../src/main/resources/markdown-interact/mermaid-browser.js'), 'utf8');
let browser;
before(async () => {
  assert.ok(process.env.CROSSNOTE_MODULE_PATH, 'Set CROSSNOTE_MODULE_PATH to the installed Crossnote module');
  const puppeteer = createRequire(path.join(process.env.CROSSNOTE_MODULE_PATH, 'package.json'))('puppeteer-core');
  browser = await puppeteer.launch({ executablePath: process.env.MARKDOWN_INTERACT_TEST_BROWSER || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
});
after(async () => { if (browser) await browser.close(); });
async function scenario(run) {
  const page = await browser.newPage();
  try {
    await page.goto(pathToFileURL(path.join(__dirname, 'fixtures/blank.html')).href);
    await page.evaluate(() => {
      window.renderCalls = 0;
      window.mermaid = { initialize() {}, parse: async () => ({}), mermaidAPI: { getDiagramFromText: async () => ({ type: 'flowchart-v2' }) },
        render: () => { renderCalls++; return new Promise(resolve => { window.finishRender = resolve; }); } };
    });
    await run(page);
  } finally { await page.close(); }
}
test('a rendering timeout completes with an error and does not queue more blocked renders', async () => scenario(async page => {
  await page.evaluate(() => { document.body.innerHTML = '<div class="mermaid">first</div><div class="mermaid">second</div>'; });
  // Accelerate only the watchdog; completion still depends on the actual state.
  await page.evaluate(renderer.replace('30000', '30'));
  const result = await page.evaluate(async () => ({ state: await markdownInteractReady, calls: renderCalls }));
  assert.equal(result.state.status, 'error');
  assert.deepEqual(result.state.diagrams.map(d => d.status), ['timeout', 'error']);
  assert.equal(result.calls, 1);
}));
test('a render completing after page disposal cannot replace the old DOM or signal success', async () => scenario(async page => {
  await page.evaluate(() => { document.body.innerHTML = '<div class="mermaid">original</div>'; });
  await page.evaluate(renderer);
  await page.waitForFunction(() => typeof finishRender === 'function');
  const result = await page.evaluate(async () => {
    dispatchEvent(new Event('pagehide'));
    finishRender({svg: '<svg><text>Late result</text></svg>'});
    const state = await markdownInteractReady;
    return { status: state.status, text: document.querySelector('.mermaid').textContent };
  });
  assert.equal(result.text, 'original'); assert.notEqual(result.status, 'success');
}));
