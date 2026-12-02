#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { pathToFileURL } = require("node:url");
const { createHash, randomUUID } = require("node:crypto");
const { createPlantUmlEditor, singleSvg } = require("./plantuml-editing.cjs");
const { createMarkdownEditor } = require("./markdown-editing.cjs");
const { createMermaidEditor } = require("./mermaid-editing.cjs");
const { exportPdf, cancelPdfExports } = require("./pdf-export.cjs");
const { createRequire } = require("node:module");

if (process.argv.includes("--help")) {
  process.stdout.write("Markdown Interact sidecar. Reads JSON requests from stdin and writes JSON responses to stdout.\n" +
    "Usage: node markdown-interact-sidecar.cjs [--help] < requests.jsonl\n" +
    "Methods: render, mapPlantUmlText, preparePlantUmlTextEdit, mapMarkdownText, prepareMarkdownTextEdit, mapMermaidText, prepareMermaidTextEdit, exportPdf.\n" +
    "exportPdf additionally requires pdf.chrome (local browser executable), pdf.output and pdf.cache (absolute paths); writes the requested PDF after successful rendering.\n" +
    "Required environment: CROSSNOTE_MODULE_PATH (Crossnote module directory), PLANTUML_JAR (local JAR).\n" +
    "Optional environment: MERMAID_ASSET_PATH and ZENUML_ASSET_PATH (pinned browser assets; default to bundled sibling resources).\n" +
    "Example: CROSSNOTE_MODULE_PATH=/path/to/crossnote PLANTUML_JAR=/path/to/plantuml.jar node markdown-interact-sidecar.cjs < requests.jsonl\n");
  process.exit(0);
}

const crossnoteModulePath = process.env.CROSSNOTE_MODULE_PATH;
const plantUmlJarPath = process.env.PLANTUML_JAR;

if (!crossnoteModulePath) {
  throw new Error("CROSSNOTE_MODULE_PATH is not configured");
}

const { Notebook } = require(crossnoteModulePath);
const notebooks = new Map();
let renderQueue = Promise.resolve();
const markdownEditor = createMarkdownEditor();
const mermaidEditor = createMermaidEditor();
const diagramEditor = createPlantUmlEditor({
  environment: plantUmlEnvironment,
  async renderSvg(filePath, code) {
    const root = findNotebookRoot(filePath);
    const notebook = await getNotebook(root);
    const engine = notebook.getNoteMarkdownEngine(path.relative(root, filePath));
    engine.clearCaches();
    // Use a fence longer than any backtick sequence in the field being probed.
    const fence = "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map(m => m[0].length + 1)));
    const result = await engine.parseMD(`${fence}plantuml\n${code}\n${fence}`, {
      isForPreview: true, useRelativeFilePath: false, hideFrontMatter: false,
    });
    return { svg: singleSvg(result.html), environment: plantUmlEnvironment() };
  },
});

function plantUmlEnvironment() {
  return createHash("sha256").update(fs.readFileSync(plantUmlJarPath)).digest("hex");
}

function findNotebookRoot(filePath) {
  let directory = path.dirname(filePath);
  while (true) {
    if (fs.existsSync(path.join(directory, ".git"))) {
      return directory;
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return path.dirname(filePath);
    }
    directory = parent;
  }
}

async function getNotebook(root) {
  let notebook = notebooks.get(root);
  if (notebook) {
    return notebook;
  }
  notebook = await Notebook.init({
    notebookPath: root,
    config: {
      previewTheme: "github-light.css",
      codeBlockTheme: "github.css",
      mathRenderingOption: "KaTeX",
      enableScriptExecution: false,
      plantumlServer: "",
      plantumlJarPath: plantUmlJarPath,
      globalCss: previewCss(),
    },
  });
  notebooks.set(root, notebook);
  return notebook;
}

async function renderMarkdown(filePath, content, config = {}) {
  const root = findNotebookRoot(filePath);
  const notebook = await getNotebook(root);
  notebook.updateConfig({
    previewTheme: "github-light.css",
    codeBlockTheme: "github.css",
    globalCss: previewCss(config),
  });
  const relativePath = path.relative(root, filePath);
  const engine = notebook.getNoteMarkdownEngine(relativePath);
  const parse = () => engine.parseMD(content, {
    isForPreview: true,
    useRelativeFilePath: false,
    hideFrontMatter: false,
  });
  const result = config.browserLayout ? await parse()
    : await markdownEditor.render(notebook.md, filePath, content, parse);
  const styles = engine.generateStylesForPreview(false, result.yamlConfig, null);
  const declaredAssets = engine.generateJSAndCssFilesForPreview(result.JSAndCssFiles, null);
  const baseUrl = pathToFileURL(path.dirname(filePath) + path.sep).toString();
  const annotatedHtml = config.browserLayout ? result.html : mermaidEditor.attach(diagramEditor.attach(result.html, filePath, content), filePath, content);
  const html = addSourceOffsets(annotatedHtml, content);
  const floatingToc = config.floatingTocEnabled !== false && result.tocHTML
    ? `<details class="markdown-interact-floating-toc" open>
  <summary>目录</summary>
  <nav>${result.tocHTML}</nav>
</details>`
    : "";
  const bodyClass = config.browserLayout
    ? "preview-container markdown-interact-browser-layout"
    : "preview-container";
  const nonce = randomUUID().replaceAll("-", "");
  const script = text => `<script nonce="${nonce}">${text.replace(/<\/script/gi, "<\\/script")}</script>`;
  const hasMermaid = /<div\b[^>]*class="[^"]*\bmermaid\b/.test(html);
  let mermaidScripts = "";
  if (hasMermaid) {
    const asset = fs.readFileSync(process.env.MERMAID_ASSET_PATH || path.join(__dirname, "mermaid.min.js"), "utf8");
    if (createHash("sha256").update(asset).digest("hex") !== "c0891e4c0413d0710ad193b431d8cbbe9d031636e51c467d11daa4721ba22094") throw new Error("The bundled Mermaid resource checksum is invalid");
    mermaidScripts += script(asset);
    const zen = fs.readFileSync(process.env.ZENUML_ASSET_PATH || path.join(__dirname, "mermaid-zenuml.js"), "utf8");
    if (createHash("sha256").update(zen).digest("hex") !== "2b05041b344c01c5241c199c2e1076806c0078297601e3d3ec83992cc739e831") throw new Error("The bundled ZenUML resource checksum is invalid");
    // This pinned hook exposes the parser and scene used by the official external
    // renderer. Vendor upgrades must explicitly revalidate the semantic adapter.
    const hook = "var detector_default = plugin;";
    if (zen.split(hook).length !== 2) throw new Error("The ZenUML adapter does not match this vendor version");
    const hooked = zen.replace(hook, hook + "globalThis.markdownInteractZenumlParse = code => { init_zenuml_esm(); return R82(code); }; globalThis.markdownInteractZenumlScene = code => { init_zenuml_esm(); return XI(code).geometry; };");
    mermaidScripts += script(config.browserLayout ? zen : hooked);
    if (!config.browserLayout) mermaidScripts += script(fs.readFileSync(path.join(__dirname, "zenuml-browser.js"), "utf8"));
    if (!config.browserLayout) mermaidScripts += script(`(() => { const module = { exports: {} }; ${fs.readFileSync(path.join(__dirname, "mermaid-fields.cjs"), "utf8")}\nwindow.markdownInteractMermaidFields = module.exports; })();`);
  }
  mermaidScripts += script(fs.readFileSync(path.join(__dirname, "mermaid-browser.js"), "utf8"));

  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: https: http: data: blob:; style-src file: https: http: data: 'unsafe-inline'; font-src file: https: http: data:; script-src 'nonce-${nonce}';">
  <base href="${escapeAttribute(baseUrl)}">
  ${styles}
  ${declaredAssets}
  <style>${previewCss(config)}</style>
</head>
<body class="${bodyClass}">
${floatingToc}
${html}
${script(browserUiScript())}
${mermaidScripts}
</body>
</html>`;
}

function addSourceOffsets(html, content) {
  const lineOffsets = [0];
  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === "\n") lineOffsets.push(index + 1);
  }
  return html.replace(/data-source-line="(\d+)"/g, (attribute, lineText) => {
    const line = Number(lineText);
    const offset = lineOffsets[line - 1];
    const nextLineOffset = lineOffsets[line] ?? content.length;
    const end = Math.max(offset, nextLineOffset - 1);
    return offset === undefined
      ? attribute
      : `${attribute} data-source-offset="${offset}" data-source-end="${end}"`;
  });
}

function previewCss(config = {}) {
  const tocPosition = config.floatingTocPosition === "left" ? "left" : "right";
  const tocWidth = Math.max(220, Math.min(520, Number(config.floatingTocWidth) || 300));
  return `
:root { color-scheme: light; }
html, body { background: #fff !important; color: #333 !important; }
html { margin: 0 !important; padding: 0 !important; }
body.preview-container {
  box-sizing: border-box !important;
  min-height: 100vh !important;
  padding: 24px 32px 48px !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Arial, sans-serif !important;
  font-size: 16px !important;
  line-height: 1.6 !important;
}
body.preview-container.markdown-interact-browser-layout {
  width: 100% !important;
  max-width: 1040px !important;
  margin: 0 auto !important;
  padding: 40px 48px 72px !important;
}
body.preview-container.markdown-interact-browser-layout img,
body.preview-container.markdown-interact-browser-layout p.plantuml {
  max-width: none !important;
  overflow: visible !important;
}
.markdown-interact-floating-toc {
  position: fixed;
  top: 16px;
  z-index: 1000;
  box-sizing: border-box;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 32px);
  padding: 10px 12px;
  overflow: auto;
  resize: both;
  min-width: 220px;
  min-height: 54px;
  ${tocPosition}: 16px;
  width: min(${tocWidth}px, calc(100vw - 32px));
  color: #333;
  background: rgba(255,255,255,.96);
  border: 1px solid #d0d7de;
  border-radius: 8px;
  box-shadow: 0 4px 18px rgba(31, 35, 40, 0.12);
  backdrop-filter: blur(8px);
}
.markdown-interact-floating-toc:not([open]) {
  width: max-content !important;
  height: auto !important;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  resize: none;
}
.markdown-interact-floating-toc > summary {
  position: sticky;
  top: -10px;
  display: block;
  padding: 6px 2px 6px 28px;
  list-style: none;
  cursor: pointer;
  color: #24292f;
  background: rgba(255,255,255,.98);
  font-weight: 600;
}
.markdown-interact-toc-drag {
  display: inline-block;
  margin-right: 6px;
  cursor: move;
  user-select: none;
  touch-action: none;
}
.markdown-interact-floating-toc nav {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.4;
}
.markdown-interact-floating-toc .md-toc {
  margin: 0 !important;
}
.md-toc details {
  margin: 0 !important;
  padding: 0 !important;
}
.md-toc .md-toc-link-wrapper {
  position: relative;
  box-sizing: border-box;
  min-height: 24px;
  margin: 2px 0 !important;
  padding-left: 28px !important;
  line-height: 24px;
  white-space: nowrap;
}
.md-toc summary.md-toc-link-wrapper {
  display: block;
  list-style: none;
}
.markdown-interact-floating-toc > summary::-webkit-details-marker,
.md-toc summary.md-toc-link-wrapper::-webkit-details-marker {
  display: none;
}
.markdown-interact-floating-toc > summary::before,
.md-toc details > summary.md-toc-link-wrapper::before {
  position: absolute;
  top: 50%;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-top: -12px;
  color: #57606a;
  font-family: Arial, sans-serif;
  font-size: 1em;
  line-height: 1;
  content: "▶";
  cursor: pointer;
  user-select: none;
  transform-origin: center;
  transition: transform 120ms ease;
}
.markdown-interact-floating-toc > summary::before {
  color: #24292f;
}
.markdown-interact-floating-toc[open] > summary::before,
.md-toc details[open] > summary.md-toc-link-wrapper::before {
  transform: rotate(90deg);
}
.md-toc .md-toc-link {
  display: inline;
  overflow: hidden;
  color: #0969da !important;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.markdown-interact-floating-toc .md-toc-link.active { color: #cf222e !important; font-weight: 600; }
.markdown-interact-copy-svg { float: right; margin: 4px; padding: 3px 8px; cursor: pointer; border: 1px solid #d0d7de; border-radius: 5px; background: transparent; color: inherit; }
.md-toc .md-toc-link-wrapper[data-level="0"] { margin-left: 0 !important; }
.md-toc .md-toc-link-wrapper[data-level="1"] { margin-left: 12px !important; }
.md-toc .md-toc-link-wrapper[data-level="2"] { margin-left: 28px !important; }
.md-toc .md-toc-link-wrapper[data-level="3"] { margin-left: 44px !important; }
.md-toc .md-toc-link-wrapper[data-level="4"] { margin-left: 60px !important; }
.md-toc .md-toc-link-wrapper[data-level="5"] { margin-left: 76px !important; }
p.plantuml {
  max-width: 100% !important;
  overflow-x: auto !important;
  text-align: center !important;
}
p.plantuml svg {
  display: inline-block !important;
  width: initial !important;
  min-width: initial !important;
  max-width: none !important;
  height: initial !important;
  max-height: none !important;
}
#markdown-interact-preview-error {
  position: sticky;
  top: 0;
  z-index: 9999;
  margin: -24px 0 16px;
  padding: 10px 12px;
  color: #7a271a;
  background: #fef3f2;
  border: 1px solid #fecdca;
  border-radius: 6px;
  white-space: pre-wrap;
}
@media (max-width: 700px) {
  body.preview-container { padding: 16px 16px 32px !important; }
  body.preview-container.markdown-interact-browser-layout {
    width: 100% !important;
    max-width: none !important;
    margin: 0 !important;
    padding: 16px 16px 32px !important;
  }
}
`;
}

function browserUiScript() {
  return `(() => {
    if (window.__markdownInteractTocUi) return;
    window.__markdownInteractTocUi = true;
    const toc = document.querySelector('.markdown-interact-floating-toc');
    if (!toc) return;
    const storageKey = 'markdown-interact-toc-layout:' + location.pathname;
    const summary = toc.querySelector(':scope > summary');
    let handle = summary.querySelector('.markdown-interact-toc-drag');
    if (!handle) {
      handle = document.createElement('span');
      handle.className = 'markdown-interact-toc-drag';
      handle.textContent = '⠿';
      handle.title = '拖动目录';
      summary.prepend(handle);
    }
    let expandedLayout = null;
    const viewportMargin = 8;
    try { expandedLayout = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch (_) {}
    const applyLayout = layout => {
      if (!layout) return;
      expandedLayout = layout;
      toc.style.right = 'auto';
      if (toc.open) {
        toc.style.width = layout.width + 'px';
        toc.style.height = layout.height + 'px';
      }
      const width = toc.getBoundingClientRect().width;
      const x = Math.max(viewportMargin, Math.min(innerWidth - width - viewportMargin, layout.x));
      const y = Math.max(viewportMargin, Math.min(innerHeight - 40, layout.y));
      toc.style.left = x + 'px';
      toc.style.top = y + 'px';
    };
    window.markdownInteractApplyTocLayout = applyLayout;
    const captureLayout = () => {
      const rect = toc.getBoundingClientRect();
      // A collapsed drag updates position while retaining the expanded size.
      expandedLayout = {
        x: Math.round(rect.left), y: Math.round(rect.top),
        width: !toc.open && expandedLayout ? expandedLayout.width : Math.round(rect.width),
        height: !toc.open && expandedLayout ? expandedLayout.height : Math.round(rect.height)
      };
      try { localStorage.setItem(storageKey, JSON.stringify(expandedLayout)); } catch (_) {}
      return expandedLayout;
    };
    if (expandedLayout) applyLayout(expandedLayout);
    else captureLayout();
    const emitLayout = () => {
      captureLayout();
      window.dispatchEvent(new CustomEvent('markdown-interact-toc-layout', {detail: expandedLayout}));
    };
    let dragging = false, dx = 0, dy = 0;
    handle.addEventListener('pointerdown', event => {
      event.preventDefault(); event.stopPropagation(); dragging = true;
      const rect = toc.getBoundingClientRect(); dx = event.clientX - rect.left; dy = event.clientY - rect.top;
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
    });
    handle.addEventListener('pointermove', event => {
      if (!dragging) return;
      const x = Math.max(viewportMargin, Math.min(innerWidth - toc.offsetWidth - viewportMargin, event.clientX - dx));
      const y = Math.max(viewportMargin, Math.min(innerHeight - 40, event.clientY - dy));
      toc.style.left = x + 'px'; toc.style.top = y + 'px'; toc.style.right = 'auto';
    });
    handle.addEventListener('pointerup', event => {
      event.preventDefault(); event.stopPropagation();
      if (!dragging) return; dragging = false; handle.releasePointerCapture(event.pointerId); emitLayout();
    });
    let resizeTimer, suppressResize = false;
    new ResizeObserver(() => {
      if (suppressResize || !toc.open) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (!suppressResize && toc.open) emitLayout(); }, 120);
    }).observe(toc);
    summary.addEventListener('click', () => { if (toc.open) captureLayout(); }, true);
    toc.addEventListener('toggle', () => {
      if (!toc.open) {
        suppressResize = true;
        clearTimeout(resizeTimer);
        toc.style.width = ''; toc.style.height = '';
      } else if (expandedLayout) {
        applyLayout(expandedLayout);
        setTimeout(() => { suppressResize = false; emitLayout(); }, 180);
      } else {
        suppressResize = false;
      }
    });
    document.addEventListener('click', event => {
      const link = event.target.closest('.md-toc a[href^="#"]');
      if (!link) return;
      event.preventDefault(); event.stopPropagation();
      let id;
      try { id = decodeURIComponent(link.getAttribute('href').slice(1)); } catch (_) { id = link.getAttribute('href').slice(1); }
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView({block: 'start', behavior: 'smooth'});
        history.replaceState(null, '', location.pathname + location.search + '#' + encodeURIComponent(id));
      }
    }, true);
  })();`;
}

function escapeAttribute(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function writeResponse(response) {
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

async function handleRequest(request) {
  if (request.method === "exportPdf") {
    const html = await renderMarkdown(request.file, request.content, { browserLayout: true, floatingTocEnabled: false });
    const runtimeRequire = createRequire(path.join(crossnoteModulePath, "package.json"));
    return { id: request.id, result: await exportPdf({ ...request.pdf, html }, runtimeRequire("puppeteer-core")) };
  }
  if (request.method === "mapMarkdownText") return { id: request.id, result: markdownEditor.map(request) };
  if (request.method === "prepareMarkdownTextEdit") return { id: request.id, result: markdownEditor.prepare(request) };
  if (request.method === "mapPlantUmlText") return { id: request.id, result: await diagramEditor.map(request) };
  if (request.method === "preparePlantUmlTextEdit") return { id: request.id, result: await diagramEditor.prepare(request) };
  if (request.method === "mapMermaidText") return { id: request.id, result: mermaidEditor.map(request) };
  if (request.method === "prepareMermaidTextEdit") return { id: request.id, result: mermaidEditor.prepare(request) };
  if (request.method !== "render") {
    throw new Error(`Unsupported method: ${request.method}`);
  }
  const html = await renderMarkdown(request.file, request.content, request.config || {});
  return { id: request.id, html };
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  renderQueue = renderQueue.then(async () => {
    let request;
    try {
      request = JSON.parse(line);
      if (shuttingDown) throw new Error('Markdown Interact runtime is shutting down');
      writeResponse(await handleRequest(request));
    } catch (error) {
      writeResponse({
        id: request && request.id ? request.id : -1,
        error: request?.method !== "render" && error?.message ? error.message : error?.stack || String(error),
      });
    }
  });
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  cancelPdfExports();
  await renderQueue;
  for (const notebook of notebooks.values()) {
    notebook.destroyMarkdownYo();
  }
  process.exit(0);
}

input.on("close", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
