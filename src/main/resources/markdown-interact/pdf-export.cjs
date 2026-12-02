const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const activeExports = new Set();

function cancelPdfExports() { for (const controller of activeExports) controller.abort(); }

/** Print only after the shared browser renderer reports complete success. */
async function exportPdf({ html, chrome, output, cache }, puppeteer) {
  const id = randomUUID();
  await fs.mkdir(cache, { recursive: true });
  const htmlFile = path.join(cache, `markdown-interact-${id}.html`);
  // Keep the temporary PDF on the destination volume so delivery is atomic.
  const pdfFile = path.join(path.dirname(output), `.markdown-interact-${id}.pdf`);
  let browser, watchdog, failure;
  const controller = new AbortController(); activeExports.add(controller);
  let onAbort;
  const closeBrowser = async () => {
    if (!browser) return;
    const owned = browser; browser = null;
    let timer;
    try {
      await Promise.race([owned.close(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('PDF browser shutdown timed out')), 15000);
      })]);
    } catch (error) { owned.process?.()?.kill('SIGKILL'); throw error; }
    finally { clearTimeout(timer); }
  };
  try {
    await fs.writeFile(htmlFile, html);
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, timeout: 15000,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    const work = (async () => {
      const page = await browser.newPage();
      await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForFunction(() => ['success', 'error'].includes(window.markdownInteractRenderState?.status), { timeout: 60000 });
      const state = await page.evaluate(() => window.markdownInteractRenderState);
      if (state.status !== 'success') throw new Error('Document rendering failed: ' + [...state.diagrams, ...state.resources || []].filter(d => d.error).map(d => d.error).join('; '));
      await page.pdf({ path: pdfFile, format: 'A4', printBackground: true, preferCSSPageSize: true, timeout: 30000 });
      const data = await fs.readFile(pdfFile);
      if (data.length < 100 || data.subarray(0, 5).toString() !== '%PDF-') throw new Error('The browser did not produce a valid PDF');
    })();
    await Promise.race([work,
      new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error('PDF export timed out')), 90000); }),
      new Promise((_, reject) => {
        onAbort = () => reject(new Error('PDF export was cancelled'));
        if (controller.signal.aborted) onAbort();
        else controller.signal.addEventListener('abort', onAbort, { once: true });
      })]);
    await closeBrowser();
    if (controller.signal.aborted) throw new Error('PDF export was cancelled');
    await fs.rename(pdfFile, output);
    return { output };
  } catch (error) { failure = error; throw error;
  } finally {
    clearTimeout(watchdog);
    controller.signal.removeEventListener('abort', onAbort);
    activeExports.delete(controller);
    try { await closeBrowser(); }
    catch (error) { if (failure) failure.message += '; Cleanup failed: ' + error.message; else throw error; }
    finally { await Promise.all([htmlFile, pdfFile].map(file => fs.rm(file, { force: true }))); }
  }
}
module.exports = { exportPdf, cancelPdfExports };
