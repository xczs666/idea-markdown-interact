const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync, readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const readline = require("node:readline");
const { svgText } = require("../src/main/resources/markdown-interact/plantuml-text.cjs");
const { fenceAt } = require("../src/main/resources/markdown-interact/plantuml-editing.cjs");

const sidecarPath = path.resolve(__dirname, "../src/main/resources/markdown-interact/markdown-interact-sidecar.cjs");
let child, directory, file, nextId = 0, stderr = "";
const pending = new Map();

before(() => {
  assert.ok(process.env.CROSSNOTE_MODULE_PATH, "Set CROSSNOTE_MODULE_PATH to the Crossnote module directory");
  assert.ok(process.env.PLANTUML_JAR, "Set PLANTUML_JAR to the pinned PlantUML JAR");
  directory = mkdtempSync(path.join(tmpdir(), "markdown-interact-text-test-"));
  file = path.join(directory, "test.md");
  child = spawn(process.execPath, [sidecarPath], { stdio: ["pipe", "pipe", "pipe"] });
  child.stderr.on("data", data => stderr += data);
  readline.createInterface({ input: child.stdout }).on("line", line => {
    const response = JSON.parse(line);
    const entry = pending.get(response.id);
    if (!entry) return;
    pending.delete(response.id); clearTimeout(entry.timer);
    if (response.error) entry.reject(new Error(response.error)); else entry.resolve(response);
  });
  child.on("exit", code => {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error(`Sidecar exited (${code}): ${stderr}`)); }
    pending.clear();
  });
});

after(async () => {
  if (child && child.exitCode === null) {
    const exited = new Promise(resolve => child.once("exit", resolve));
    child.stdin.end(); await exited;
  }
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function request(method, content, edit, config, requestFile = file) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Request ${method} timed out: ${stderr}`)); }, 30000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, file: requestFile, content, edit, config }) + "\n");
  });
}

const markdown = code => `# Diagram\n\n\`\`\`plantuml\n${code}\n\`\`\`\n`;
async function open(content, label, occurrence = 0) {
  const { html } = await request("render", content);
  const diagram = /data-markdown-interact-diagram="([^"]+)"/.exec(html)?.[1];
  assert.ok(diagram, "Editable diagram metadata is present");
  const svg = /<svg\b[\s\S]*?<\/svg>/.exec(html)[0];
  const matches = svgText(svg).texts.flatMap((value, index) => value === label ? [index] : []);
  assert.ok(matches.length > occurrence, `Rendered label is present: ${label}`);
  return (await request("mapPlantUmlText", content, { diagram, index: matches[occurrence] })).result;
}

test("sidecar help works without runtime configuration", () => {
  const env = { ...process.env }; delete env.CROSSNOTE_MODULE_PATH; delete env.PLANTUML_JAR;
  const result = spawnSync(process.execPath, [sidecarPath, "--help"], { env, encoding: "utf8" });
  assert.equal(result.status, 0); assert.match(result.stdout, /preparePlantUmlTextEdit/); assert.equal(result.stderr, "");
});

test("fence ranges preserve CRLF and reject unknown container ranges", () => {
  const source = "# Test\r\n\r\n~~~plantuml\r\n@startuml\r\n@enduml\r\n~~~\r\n";
  const fence = fenceAt(source, 3);
  assert.equal(fence.code, "@startuml\r\n@enduml\r\n");
  assert.equal(source.slice(fence.from, fence.to), fence.code);
  assert.equal(fenceAt("> ```plantuml\n> @startuml\n> @enduml\n> ```", 1), null);
});

test("sequence message edits replace exactly the field and preserve other labels", async () => {
  const content = markdown("@startuml\nAlice -> Bob: Hello\nBob -> Alice: Done\n@enduml");
  const target = await open(content, "Hello");
  assert.equal(target.value, "Hello");
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "你好" });
  assert.equal(content.slice(result.from, result.to), "Hello");
  const changed = content.slice(0, result.from) + result.replacement + content.slice(result.to);
  assert.equal(changed, content.replace("Hello", "你好"));
  const { html } = await request("render", changed);
  assert.ok(svgText(/<svg\b[\s\S]*?<\/svg>/.exec(html)[0]).texts.includes("你好"));
});

test("repeated message labels bind to the selected statement", async () => {
  const content = markdown("@startuml\nAlice -> Bob: Same\nBob -> Alice: Same\n@enduml");
  const target = await open(content, "Same", 1);
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "Second" });
  assert.equal(content.slice(0, result.from) + result.replacement + content.slice(result.to), content.replace("Bob -> Alice: Same", "Bob -> Alice: Second"));
});

test("identical diagrams keep separate source ranges", async () => {
  const diagram = markdown("@startuml\nAlice -> Bob: Hello\n@enduml");
  const content = diagram + "\n" + diagram;
  const { html } = await request("render", content);
  const ids = [...html.matchAll(/data-markdown-interact-diagram="([^"]+)"/g)].map(match => match[1]);
  const svg = /<svg\b[\s\S]*?<\/svg>/.exec(html)[0];
  const index = svgText(svg).texts.indexOf("Hello");
  const { result: target } = await request("mapPlantUmlText", content, { diagram: ids[1], index });
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "Second diagram" });
  assert.equal(content.slice(0, result.from) + result.replacement + content.slice(result.to), diagram + "\n" + diagram.replace("Hello", "Second diagram"));
});

test("activity labels support multiline edits without changing statement syntax", async () => {
  const content = markdown("@startuml\nstart\n:Render Markdown;\nstop\n@enduml");
  const target = await open(content, "Render Markdown");
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "Render\nPreview" });
  assert.equal(result.replacement, "Render\\nPreview");
  assert.equal(content.slice(result.to, result.to + 1), ";");
});

test("a rich multiline field retains its formatting and restores the full field", async () => {
  const content = markdown("@startuml\nAlice -> Bob: **Hello**\\nWorld\n@enduml");
  const target = await open(content, "World");
  assert.equal(target.value, "Hello\nWorld");
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "Hello\nEarth" });
  assert.equal(result.replacement, "**Hello**\\nEarth");
});

test("quoted display names preserve aliases and references", async () => {
  const content = markdown('@startuml\nparticipant "Customer" as C\nparticipant "Bank" as B\nC -> B: Request\n@enduml');
  const target = await open(content, "Customer");
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "Client" });
  assert.equal(content.slice(0, result.from) + result.replacement + content.slice(result.to), content.replace('"Customer" as C', '"Client" as C'));
});

test("CRLF source stays intact after a text edit", async () => {
  const content = markdown("@startuml\nAlice -> Bob: Hello\n@enduml").replaceAll("\n", "\r\n");
  const target = await open(content, "Hello");
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "Updated" });
  assert.equal(content.slice(0, result.from) + result.replacement + content.slice(result.to), content.replace("Hello", "Updated"));
});

test("source changes reject a pending draft instead of using stale offsets", async () => {
  const content = markdown("@startuml\nAlice -> Bob: Hello\n@enduml");
  const target = await open(content, "Hello");
  await assert.rejects(request("preparePlantUmlTextEdit", "Prefix\n" + content, { session: target.session, value: "Changed" }), /source changed/i);
});

test("structural input is rejected and the same session remains usable", async () => {
  const content = markdown("@startuml\nstart\n:Hello\nWorld;\nstop\n@enduml");
  const target = await open(content, "Hello");
  await assert.rejects(request("preparePlantUmlTextEdit", content, { session: target.session, value: "Hello;\n:Injected" }), /structure|rejected/i);
  const { result } = await request("preparePlantUmlTextEdit", content, { session: target.session, value: "Updated" });
  assert.equal(result.replacement, "Updated");
});

test("generated numbering has no writable source label", async () => {
  const content = markdown("@startuml\nautonumber\nAlice -> Bob: Hello\n@enduml");
  await assert.rejects(open(content, "1"), /source|field/i);
});

test("included text has no writable range in the Markdown source", async () => {
  writeFileSync(path.join(directory, "participants.puml"), 'participant "Included" as A\nparticipant B\n');
  const content = markdown("@startuml\n!include participants.puml\nA -> B: Hello\n@enduml");
  await assert.rejects(open(content, "Included"), /source|field/i);
});

test("changed include dependencies reject a previously bound text edit", async () => {
  const include = path.join(directory, "participants.puml");
  writeFileSync(include, 'participant "Original" as A\nparticipant B\n');
  const content = markdown("@startuml\n!include participants.puml\nA -> B: Hello\n@enduml");
  const target = await open(content, "Hello");
  writeFileSync(include, 'participant "Changed" as A\nparticipant B\n');
  await assert.rejects(request("preparePlantUmlTextEdit", content, { session: target.session, value: "Updated" }), /dependencies changed/i);
});

test("browser and export renders contain no editing metadata or controls", async () => {
  const content = markdown("@startuml\nAlice -> Bob: Hello\n@enduml");
  const { html } = await request("render", content, undefined, { browserLayout: true });
  assert.ok(html.includes("<svg"));
  assert.ok(!html.includes("data-markdown-interact-diagram"));
  assert.ok(!html.includes("data-markdown-interact-markdown"));
  assert.ok(!html.includes("markdown-interact-label-editor"));
});

function documentFor(html) {
  return createRequire(path.join(process.env.CROSSNOTE_MODULE_PATH, "package.json"))("cheerio").load(html);
}

async function markdownTarget(content, selector, occurrence = 0) {
  const { html } = await request("render", content);
  const $ = documentFor(html);
  const block = $(selector).eq(occurrence).closest("[data-markdown-interact-markdown]").attr("data-markdown-interact-markdown");
  assert.ok(block, `Editable Markdown metadata is present: ${selector}`);
  return (await request("mapMarkdownText", content, { block })).result;
}

const applyEdit = (source, edit) => source.slice(0, edit.from) + edit.replacement + source.slice(edit.to);

test("Markdown rich paragraphs retain exact syntax, links, and multiline ranges", async () => {
  const fragment = "Paragraph **bold**, *italic*, `code`, [link](other.md) &amp; 中文😀\ncontinued on the next line";
  const content = `# Heading\n\n${fragment}\n\nUnchanged\n`;
  const target = await markdownTarget(content, "p strong");
  assert.equal(target.value, fragment);
  const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: fragment.replace("bold", "updated") });
  assert.equal(applyEdit(content, result), content.replace("**bold**", "**updated**"));
  const { html } = await request("render", applyEdit(content, result));
  const $ = documentFor(html);
  assert.equal($("p strong").text(), "updated");
  assert.equal($("p a").attr("href").endsWith("other.md"), true);
  assert.equal($("p em").text(), "italic");
});

test("identical Markdown paragraphs and heading labels keep their own source ranges", async () => {
  const content = "# Same\n\nSame\n\nSame\n";
  const target = await markdownTarget(content, "p [data-markdown-interact-markdown]", 1);
  assert.equal(target.from, content.lastIndexOf("Same"));
  const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: "Last paragraph" });
  assert.equal(applyEdit(content, result), "# Same\n\nSame\n\nLast paragraph\n");
  const heading = await markdownTarget(content, "h1 [data-markdown-interact-markdown]");
  assert.equal(heading.value, "# Same");
});

test("Markdown list and quote fragments retain task markers, nesting, and continuation prefixes", async () => {
  const cases = [
    ["- [ ] Task\n  continuation\n  - Child\n", "li [data-markdown-interact-markdown]", "- [ ] Task\n  continuation"],
    ["1. First\n   continuation\n2. Second\n", "li [data-markdown-interact-markdown]", "1. First\n   continuation"],
    ["> Quote **bold**\n> continuation\n\nTail\n", "blockquote strong", "> Quote **bold**\n> continuation"],
    ["> # Quoted title\n> Paragraph\n", "blockquote h1 span", "> # Quoted title"],
  ];
  for (const [content, selector, expected] of cases) {
    const target = await markdownTarget(content, selector);
    assert.equal(target.value, expected);
    const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: expected + " changed" });
    assert.equal(applyEdit(content, result), content.replace(expected, expected + " changed"));
  }
});

test("Markdown table editing targets one cell without confusing repeated cells or escaped pipes", async () => {
  const table = "| Same | Same |\n| --- | --- |\n| a\\|b | **value** |";
  const content = "# Table\n\n" + table + "\n\nTail\n";
  const target = await markdownTarget(content, "tbody td strong");
  assert.equal(target.value, "**value**");
  assert.equal(target.from, content.indexOf("**value**"));
  const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: "**changed**" });
  assert.equal(applyEdit(content, result), content.replace("**value**", "**changed**"));
});

test("Markdown table cell ranges preserve containers, formatting, escaped pipes and line endings", async () => {
  const cases = [
    ["| Same | Same |\n| --- | --- |\n| Same | **Same** |\n", "tbody td:last-child", "**Same**"],
    ["Same | Same\n--- | ---\nSame | `a\\|b`\n", "tbody td:last-child", "`a\\|b`"],
    ["> | Same | Same |\n> | --- | --- |\n> | Same | 中文😀 |\n", "tbody td:last-child", "中文😀"],
    ["- | Same | Same |\n  | --- | --- |\n  | Same | Last |\n", "tbody td:last-child", "Last"],
    ["  | Same | Same |\r\n  | --- | --- |\r\n  | Same | **Last** |\r\n", "tbody td:last-child", "**Last**"],
    ["| Same | Same |\n| --- | --- |\n| Same | a\\\\|b |\n", "tbody td:last-child", "a\\\\|b"],
    ["| Same | Same |\n| --- | --- |\n| Same | Last | Extra |\n", "tbody td:last-child", "Last"],
    ["| Same | Same |\n| --- | --- |\n| Same | Last |\n", "thead th:last-child", "Same"],
  ];
  for (const [content, selector, expected] of cases) {
    const target = await markdownTarget(content, selector);
    assert.equal(target.value, expected);
    const start = selector.startsWith("thead") ? content.indexOf(expected, content.indexOf(expected) + expected.length) : content.lastIndexOf(expected);
    assert.equal(target.from, start);
    assert.equal(target.to, start + expected.length);
    const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: "Updated" });
    assert.equal(applyEdit(content, result), content.slice(0, start) + "Updated" + content.slice(start + expected.length));
  }
});

test("Markdown empty and omitted table cells can be filled without changing neighboring columns", async () => {
  for (const [row, expected] of [["| Same |   |", "| Same |   Filled|"], ["| Same |", "| Same | Filled |"], ["Same", "Same | Filled"], ["|", "|  | Filled |"]]) {
    const content = "| A | B |\n| - | - |\n" + row + "\n";
    const target = await markdownTarget(content, "tbody td:last-child");
    assert.equal(target.value, "");
    assert.equal(target.from, target.to);
    const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: "Filled" });
    const changed = applyEdit(content, result);
    assert.equal(changed, "| A | B |\n| - | - |\n" + expected + "\n");
    const { html } = await request("render", changed);
    const $ = documentFor(html);
    assert.deepEqual($("tbody td").map((_, cell) => $(cell).text()).get(), [row.includes("Same") ? "Same" : "", "Filled"]);
  }
});

test("Markdown table edits keep pipes inside their cell and reject extra source rows", async () => {
  const content = "| A | B |\n| - | - |\n| Same | Last |\n";
  const target = await markdownTarget(content, "tbody td:last-child");
  const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: "a||b\\|c" });
  assert.equal(applyEdit(content, result), content.replace("Last", "a\\|\\|b\\|c"));
  const { html } = await request("render", applyEdit(content, result));
  const $ = documentFor(html);
  assert.deepEqual($("tbody td").map((_, cell) => $(cell).text()).get(), ["Same", "a||b|c"]);
  await assert.rejects(request("prepareMarkdownTextEdit", content, { session: target.session, value: "New\nrow" }), /Table cells must stay on one line/);
});

test("Markdown table cell edits preserve row boundaries around block syntax and trailing backslashes", async () => {
  for (const [content, selector, value, expected] of [
    ["A | B\n--- | ---\nSame | Last\n", "tbody td:first-child", "> Quote", ["> Quote", "Last"]],
    ["A | B\n--- | ---\nSame | Last\n", "thead th:first-child", "# Heading", ["# Heading", "B"]],
    ["|A|B|\n|-|-|\n|Same|Last|\n", "tbody td:first-child", "Trailing\\", ["Trailing\\", "Last"]],
    ["|A|B|\n|-|-|\n|Same|Last|\n", "tbody td:last-child", "Trailing\\", ["Same", "Trailing\\"]],
  ]) {
    const target = await markdownTarget(content, selector);
    const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value });
    const { html } = await request("render", applyEdit(content, result));
    const $ = documentFor(html);
    const cells = selector.startsWith("thead") ? $("thead th") : $("tbody td");
    assert.deepEqual(cells.map((_, cell) => $(cell).text()).get(), expected);
  }
});

test("Markdown table single click selects the clicked cell and double click edits only that cell", async () => {
  const runtimeRequire = createRequire(path.join(process.env.CROSSNOTE_MODULE_PATH, "package.json"));
  const browser = await runtimeRequire("puppeteer-core").launch({
    executablePath: process.env.MARKDOWN_INTERACT_TEST_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
  });
  try {
    const page = await browser.newPage();
    const content = "# Table\n\n| Same | Same |\n| --- | --- |\n| a\\|b | **Same** |\n| Same | Same |\n";
    let source = content;
    const { html } = await request("render", source);
    await page.setContent(html);
    await page.addStyleTag({ content: readFileSync(path.resolve(__dirname, "../src/main/resources/markdown-interact/preview-text-editing.css"), "utf8") });
    await page.exposeFunction("markdownInteractTableSend", async event => {
      const locate = event.type === "locateMarkdownText";
      if (!locate && event.type !== "mapMarkdownText" && event.type !== "commitMarkdownText") return;
      try {
        const { result } = await request(event.type === "commitMarkdownText" ? "prepareMarkdownTextEdit" : "mapMarkdownText", source, event);
        if (event.type === "commitMarkdownText") {
          source = applyEdit(source, result);
          await page.evaluate(id => window.markdownInteractReceiveTextEdit(id, { committed: true }), event.request);
        } else await page.evaluate((id, response, location) => window[location ? "markdownInteractReceiveSourceLocation" : "markdownInteractReceiveTextEdit"](id, response), event.request, result, locate);
      } catch (error) {
        await page.evaluate((id, message, location) => window[location ? "markdownInteractReceiveSourceLocation" : "markdownInteractReceiveTextEdit"](id, { error: message }), event.request, error.message, locate);
      }
    });
    await page.evaluate(readFileSync(path.resolve(__dirname, "../src/main/resources/markdown-interact/preview-text-editing.js"), "utf8"));
    await page.evaluate(() => {
      window.tableEvents = [];
      window.markdownInteractInstallTextEditing(event => {
        window.tableEvents.push(event);
        return window.markdownInteractTableSend(event);
      });
    });
    const selector = "tbody tr:last-child td:last-child";
    await page.click(selector);
    await page.waitForFunction(() => window.tableEvents.some(event => event.type === "navigate"));
    const navigation = await page.evaluate(() => window.tableEvents.find(event => event.type === "navigate"));
    assert.equal(navigation.from, content.lastIndexOf("Same"), "Single click selects the exact repeated cell, not the table's first line");
    assert.equal(navigation.to, content.lastIndexOf("Same") + 4);
    assert.equal(navigation.line, 6);
    await page.evaluate(() => { window.tableEvents = []; });
    await page.click("tbody tr:first-child td:last-child");
    await page.click("tbody tr:first-child td:last-child", { clickCount: 2 });
    await page.waitForFunction(() => document.querySelector("textarea")?.readOnly === false);
    assert.equal(await page.$eval("textarea", node => node.value), "**Same**");
    assert.equal(await page.evaluate(() => window.tableEvents.some(event => event.type === "navigate")), false);
    await page.$eval("textarea", node => { node.value = "**Changed**"; });
    await page.focus("textarea");
    await page.keyboard.down("Control"); await page.keyboard.press("Enter"); await page.keyboard.up("Control");
    await page.waitForFunction(() => !document.querySelector(".markdown-interact-label-editor"));
    assert.equal(source, content.replace("**Same**", "**Changed**"));
  } finally { await browser.close(); }
});

test("Markdown fenced and indented code blocks are editable without exposing diagram source as prose", async () => {
  for (const fragment of ["```js\nconst x = 'text';\n```", "    indented code\n    second line"]) {
    const content = "# Code\n\n" + fragment + "\n\nTail\n";
    const target = await markdownTarget(content, "pre");
    assert.equal(target.value.trimEnd(), fragment);
    const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: target.value.replace(/code|const/, "updated") });
    assert.equal(applyEdit(content, result), content.replace(/code|const/, "updated"));
  }
});

test("Markdown front matter and CRLF do not shift source ranges or change line endings", async () => {
  const content = "---\r\ntitle: Metadata\r\n---\r\n\r\n# Title\r\n\r\nParagraph\r\nnext line\r\n";
  const target = await markdownTarget(content, "p [data-markdown-interact-markdown]");
  assert.equal(target.value, "Paragraph\r\nnext line");
  assert.equal(target.line, 7);
  const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: "Updated\nnew line\nthird line" });
  assert.equal(applyEdit(content, result), content.replace("Paragraph\r\nnext line", "Updated\r\nnew line\r\nthird line"));
});

test("imported text has no local writable range while the surrounding Markdown remains editable", async () => {
  writeFileSync(path.join(directory, "imported.md"), "Imported paragraph\n\nSame\n");
  const content = 'Local paragraph\n\n@import "imported.md"\n\nSame\n';
  const { html } = await request("render", content);
  const $ = documentFor(html);
  const blocks = $("[data-markdown-interact-markdown]");
  assert.equal(blocks.length, 2);
  assert.equal(blocks.eq(0).text(), "Local paragraph");
  assert.equal(blocks.eq(1).text(), "Same");
  const block = blocks.eq(1).attr("data-markdown-interact-markdown");
  const { result: target } = await request("mapMarkdownText", content, { block });
  assert.equal(target.from, content.lastIndexOf("Same"));
});

test("TOC, standalone images, and explicit heading/fence attributes preserve following Markdown ranges", async () => {
  const content = '# Title {#custom .test}\n\n[TOC]\n\n![alt](missing.png)\n\n```js {class="test"}\ncode\n```\n\nTail\n';
  const target = await markdownTarget(content, "p span[data-markdown-interact-markdown]");
  assert.equal(target.value, "Tail");
  assert.equal(target.from, content.indexOf("Tail"));
  const { html } = await request("render", content);
  const $ = documentFor(html);
  assert.equal($(".md-toc [data-markdown-interact-markdown], .markdown-interact-floating-toc [data-markdown-interact-markdown]").length, 0);
});

test("an unsupported preprocessor rewrite stops subsequent source binding", async () => {
  const content = "Local paragraph\n\nText ^block-id\n\nTail\n";
  const { html } = await request("render", content);
  const $ = documentFor(html);
  assert.equal($("[data-markdown-interact-markdown]").length, 1);
  assert.equal($("[data-markdown-interact-markdown]").text(), "Local paragraph");
});

test("editing metadata preserves the rendered Markdown, links, heading IDs, and TOC", async () => {
  const content = "# Title\n\n[TOC]\n\nRich **bold**, *italic*, `code`, [link](other.md), &amp; 😀\nnext line\n\n- [ ] Task\n  - Child\n\n> Quote\n\n| A | B |\n| - | - |\n| C | D |\n\n```js\nconst x = 1;\n```\n";
  const interactive = (await request("render", content)).html;
  const standalone = (await request("render", content, undefined, { browserLayout: true })).html;
  const canonical = html => {
    const $ = documentFor(html);
    $("[data-markdown-interact-markdown]").each((_, node) => {
      if (node.tagName === "span") $(node).replaceWith($(node).contents());
      else $(node).removeAttr("data-markdown-interact-markdown");
    });
    $("th, td").removeAttr("data-source-line data-source-offset data-source-end");
    $("script").remove();
    return $("body").html();
  };
  assert.equal(canonical(interactive), canonical(standalone));
});

test("Markdown sessions reject source conflicts, wrong files, and invalid values while retaining the draft session", async () => {
  const content = "Paragraph\n";
  const target = await markdownTarget(content, "p span");
  await assert.rejects(request("prepareMarkdownTextEdit", content, { session: target.session, value: "Draft" }, undefined, path.join(directory, "other.md")), /source changed/i);
  await assert.rejects(request("prepareMarkdownTextEdit", "Prefix\n" + content, { session: target.session, value: "Draft" }), /source changed/i);
  await assert.rejects(request("prepareMarkdownTextEdit", content, { session: target.session, value: null }), /string/i);
  await assert.rejects(request("prepareMarkdownTextEdit", content, { session: "expired", value: "Draft" }), /expired/i);
  const { result } = await request("prepareMarkdownTextEdit", content, { session: target.session, value: "Draft" });
  assert.equal(applyEdit(content, result), "Draft\n");
});

test("real browser double click, editing, cancellation, conflicts, and navigation", async () => {
  const runtimeRequire = createRequire(path.join(process.env.CROSSNOTE_MODULE_PATH, "package.json"));
  const puppeteer = runtimeRequire("puppeteer-core");
  const browser = await puppeteer.launch({
    executablePath: process.env.MARKDOWN_INTERACT_TEST_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 800 });
    const errors = [], events = [];
    page.on("pageerror", error => errors.push(error.message));
    let source, holdLocation = false, heldLocation = null;
    await page.exposeFunction("markdownInteractTestSend", async event => {
      events.push(event);
      const methods = { mapPlantUmlText: "mapPlantUmlText", locatePlantUmlText: "mapPlantUmlText", commitPlantUmlText: "preparePlantUmlTextEdit",
        mapMarkdownText: "mapMarkdownText", commitMarkdownText: "prepareMarkdownTextEdit" };
      if (!methods[event.type]) return;
      try {
        const { result } = await request(methods[event.type], source, event);
        if (event.type === "locatePlantUmlText") {
          if (holdLocation) { heldLocation = { request: event.request, result }; return; }
          await page.evaluate((id, value) => window.markdownInteractReceiveSourceLocation(id, value), event.request, result);
        } else if (event.type.startsWith("commit")) {
          source = source.slice(0, result.from) + result.replacement + source.slice(result.to);
          await page.evaluate((id) => window.markdownInteractReceiveTextEdit(id, { committed: true }), event.request);
        } else await page.evaluate((id, value) => window.markdownInteractReceiveTextEdit(id, value), event.request, result);
      } catch (error) {
        await page.evaluate((id, message, location) => window[location ? "markdownInteractReceiveSourceLocation" : "markdownInteractReceiveTextEdit"](id, { error: message }), event.request, error.message, event.type === "locatePlantUmlText");
      }
    });
    const mount = async content => {
      source = content; events.length = 0; heldLocation = null;
      const { html } = await request("render", content);
      await page.setContent(html);
      await page.addStyleTag({ content: readFileSync(path.resolve(__dirname, "../src/main/resources/markdown-interact/preview-text-editing.css"), "utf8") });
      // JCEF installs its trusted bridge through executeJavaScript, independently
      // of document script permissions. Match that path without weakening CSP.
      await page.evaluate(readFileSync(path.resolve(__dirname, "../src/main/resources/markdown-interact/preview-text-editing.js"), "utf8"));
      await page.evaluate(() => {
        window.markdownInteractTestEvents = [];
        window.markdownInteractInstallTextEditing(event => {
          window.markdownInteractTestEvents.push(event);
          return window.markdownInteractTestSend(event);
        });
        // The existing preview handler also runs; a double click must stop it
        // before it can navigate and take focus away from the textarea.
        document.addEventListener("click", event => {
          const node = event.target.closest("[data-source-line]");
          if (node) window.markdownInteractTestSend({ type: "navigate", line: Number(node.dataset.sourceLine) });
        });
      });
    };
    const doubleClickLabel = async label => {
      const point = await page.evaluate(text => {
        const node = [...document.querySelectorAll("p.plantuml svg text")].find(node => node.textContent === text);
        const rect = node.getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      }, label);
      await page.mouse.click(point.x, point.y);
      await page.mouse.click(point.x, point.y, { clickCount: 2 });
    };
    const waitForEditor = () => page.waitForFunction(() => {
      const input = document.querySelector(".markdown-interact-label-editor textarea"); return input && !input.readOnly;
    });
    const submitWithKeyboard = async () => {
      await page.focus("textarea");
      await page.keyboard.down("Control"); await page.keyboard.press("Enter"); await page.keyboard.up("Control");
    };
    const locateSource = () => page.$$eval(".markdown-interact-label-actions button", buttons =>
      buttons.find(button => button.textContent === "定位源码").click());
    const content = markdown("@startuml\nAlice -> Bob: Hello\n@enduml");
    await mount(content);
    await doubleClickLabel("Hello"); await waitForEditor();
    assert.equal(await page.$eval("textarea", input => document.activeElement === input && input.selectionStart === input.value.length), true);
    assert.equal(await page.$eval("textarea", input => input.value), "Hello");
    assert.equal(events.filter(event => event.type === "navigate").length, 0);
    await page.$eval("textarea", input => input.select()); await page.keyboard.type("Updated");
    // Ordinary Enter inserts a newline and never submits a source edit.
    await page.keyboard.press("Enter");
    assert.equal(await page.$eval("textarea", input => input.value), "Updated\n");
    assert.equal(events.filter(event => event.type === "commitPlantUmlText").length, 0);
    await page.keyboard.press("Backspace");
    await submitWithKeyboard();
    await page.waitForFunction(() => !document.querySelector(".markdown-interact-label-editor"));
    assert.equal(source, content.replace("Hello", "Updated"));
    assert.equal(events.filter(event => event.type === "commitPlantUmlText").length, 1);

    await mount(content);
    await doubleClickLabel("Hello"); await waitForEditor();
    await page.$eval("textarea", input => input.select()); await page.keyboard.type("Cancelled");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".markdown-interact-label-editor"));
    assert.equal(source, content);

    await mount(content);
    await doubleClickLabel("Hello"); await waitForEditor();
    await page.$eval("textarea", input => { input.value = "Unsubmitted diagram draft"; });
    await locateSource();
    assert.equal(await page.$(".markdown-interact-label-editor"), null, "Source navigation closes the diagram editor even with an unsubmitted draft");
    assert.equal(source, content, "Locating source does not submit the draft");
    assert.equal(events.filter(event => event.type === "commitPlantUmlText").length, 0);
    assert.equal(events.filter(event => event.type === "navigate").length, 1);
    const closedIndex = events.findIndex(event => event.type === "textEditing" && !event.open);
    assert.ok(closedIndex >= 0 && closedIndex < events.findIndex(event => event.type === "navigate"), "Close before handing focus to the source editor");
    const diagramNavigation = events.find(event => event.type === "navigate");
    assert.equal(content.slice(diagramNavigation.from, diagramNavigation.to), "Hello");

    await mount(content);
    await doubleClickLabel("Hello"); await waitForEditor();
    await page.$eval("textarea", input => input.select()); await page.keyboard.type("Draft");
    await page.click("h1");
    assert.equal(await page.$eval("textarea", input => input.value), "Draft");
    source = "External change\n" + content;
    await submitWithKeyboard();
    await page.waitForFunction(() => document.querySelector(".markdown-interact-label-message")?.textContent.includes("source changed"));
    assert.equal(await page.$eval("textarea", input => input.value), "Draft");
    assert.equal(source, "External change\n" + content);
    await page.keyboard.press("Escape");

    await mount(content);
    const point = await page.$$eval("p.plantuml svg text", nodes => {
      const rect = nodes.find(node => node.textContent === "Hello").getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(() => document.querySelector(".markdown-interact-label-editor") === null);
    await page.waitForFunction(() => window.markdownInteractTestEvents.some(event => event.type === "navigate"));
    assert.equal(events.filter(event => event.type === "navigate").length, 1, "Single click still navigates once");
    const preciseLocation = events.find(event => event.type === "navigate");
    assert.equal(content.slice(preciseLocation.from, preciseLocation.to), "Hello", "A UML label click selects its exact source field");
    assert.equal(preciseLocation.line, 5);
    assert.equal(events.filter(event => event.type === "textEditing").length, 0, "Single clicking never opens or pauses the text editor");

    const repeated = markdown("@startuml\nAlice -> Bob: Same\nBob -> Alice: Same\n@enduml");
    await mount(repeated);
    const repeatedPoint = await page.$$eval("p.plantuml svg text", nodes => {
      const node = nodes.filter(node => node.textContent === "Same")[1];
      const rect = node.getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await page.mouse.click(repeatedPoint.x, repeatedPoint.y);
    await page.waitForFunction(() => window.markdownInteractTestEvents.some(event => event.type === "navigate"));
    assert.equal(events.find(event => event.type === "navigate").from, repeated.lastIndexOf("Same"));

    await mount(content);
    const shapePoint = await page.$$eval("p.plantuml svg text", nodes => {
      const label = nodes.find(node => node.textContent === "Hello");
      const line = label.closest("g").querySelector("line");
      const rect = line.getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await page.mouse.click(shapePoint.x, shapePoint.y);
    await page.waitForFunction(() => window.markdownInteractTestEvents.some(event => event.type === "navigate"));
    const shapeLocation = events.find(event => event.type === "navigate");
    assert.equal(content.slice(shapeLocation.from, shapeLocation.to), "Hello", "Clicking an arrow with one label uses that label's source");

    await mount(content); holdLocation = true;
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(() => window.markdownInteractTestEvents.some(event => event.type === "locatePlantUmlText"));
    await doubleClickLabel("Hello"); await waitForEditor();
    assert.ok(heldLocation, "The earlier location response is ready to deliver");
    await page.evaluate((id, response) => window.markdownInteractReceiveSourceLocation(id, response), heldLocation.request, heldLocation.result);
    assert.equal(events.filter(event => event.type === "navigate").length, 0, "A late single-click response cannot steal focus from a double-click editor");
    assert.equal(await page.$eval("textarea", input => document.activeElement === input), true);
    await page.keyboard.press("Escape"); holdLocation = false;

    const prose = "# Heading\n\nParagraph **bold** and [link](other.md)\nnext line\n\n- [ ] Task\n\n> Quoted text\n\n| A | B |\n| - | - |\n| C | D |\n\n```js\nconst x = 1;\n```\n";
    const doubleClick = async selector => {
      const node = await page.$(selector); await node.scrollIntoView();
      const rect = await node.boundingBox();
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2, { clickCount: 2 });
      await waitForEditor();
    };
    await mount(prose);
    await doubleClick("p strong");
    assert.equal(await page.$eval("textarea", input => input.value), "Paragraph **bold** and [link](other.md)\nnext line");
    assert.equal(events.filter(event => ["navigate", "link"].includes(event.type)).length, 0);
    await locateSource();
    const navigation = events.find(event => event.type === "navigate");
    assert.equal(navigation.line, 3);
    assert.equal(prose.slice(navigation.from, navigation.to), "Paragraph **bold** and [link](other.md)\nnext line");
    assert.equal(await page.$(".markdown-interact-label-editor"), null, "Source navigation closes a clean Markdown editor");
    await doubleClick("p strong");
    await page.$eval("textarea", input => { input.value = input.value.replace("bold", "changed"); input.focus();
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, bubbles: true })); });
    assert.equal(events.filter(event => event.type === "commitMarkdownText").length, 0, "IME confirmation never commits");
    await page.$eval("textarea", input => input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
    await submitWithKeyboard();
    await page.waitForFunction(() => !document.querySelector(".markdown-interact-label-editor"));
    assert.equal(source, prose.replace("**bold**", "**changed**"));

    for (const [selector, expected] of [["h1 span", "# Heading"], ["li span", "- [ ] Task"],
      ["blockquote p span", "> Quoted text"], ["td", "C"], ["pre code", "```js\nconst x = 1;\n```"]]) {
      await mount(prose); await doubleClick(selector);
      assert.equal(await page.$eval("textarea", input => input.value), expected);
      await page.keyboard.press("Escape");
      assert.equal(source, prose);
    }

    await mount(prose); await doubleClick("p a");
    assert.equal(events.filter(event => event.type === "link").length, 0, "Double clicking a Markdown link edits its source");
    await page.$eval("textarea", input => { input.value = "Draft **formatted**"; });
    source = "External change\n" + prose;
    await submitWithKeyboard();
    await page.waitForFunction(() => document.querySelector(".markdown-interact-label-message")?.textContent.includes("source changed"));
    assert.equal(await page.$eval("textarea", input => input.value), "Draft **formatted**");
    assert.equal(source, "External change\n" + prose);
    await page.keyboard.press("Escape");

    await mount(prose); await doubleClick("p strong");
    await page.$eval("textarea", input => { input.value = "Unsubmitted Markdown draft"; });
    await locateSource();
    assert.equal(await page.$(".markdown-interact-label-editor"), null, "Source navigation closes a dirty Markdown editor");
    assert.equal(source, prose);
    assert.equal(events.filter(event => event.type === "commitMarkdownText").length, 0);
    assert.equal(events.filter(event => event.type === "navigate").length, 1);

    await mount(prose);
    // Model a busy browser so navigation cannot depend on a fixed host sleep.
    await page.evaluate(() => {
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = (callback, delay, ...args) => schedule(callback, Number(delay || 0) + 600, ...args);
    });
    await page.click("p a");
    await page.waitForFunction(() => window.markdownInteractTestEvents.some(event => event.type === "link"));
    const links = await page.evaluate(() => window.markdownInteractTestEvents.filter(event => event.type === "link"));
    assert.equal(links.length, 1, "Single clicking a Markdown link still opens it once");
    assert.equal(links[0].href.endsWith("other.md"), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("floating TOC retains collapsed drag positions, expanded dimensions, and persisted layout", async () => {
  const runtimeRequire = createRequire(path.join(process.env.CROSSNOTE_MODULE_PATH, "package.json"));
  const browser = await runtimeRequire("puppeteer-core").launch({
    executablePath: process.env.MARKDOWN_INTERACT_TEST_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    args: ["--allow-file-access-from-files"],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 800 });
    await page.evaluateOnNewDocument(() => {
      window.markdownInteractTocLayouts = [];
      addEventListener("markdown-interact-toc-layout", event => window.markdownInteractTocLayouts.push(event.detail));
    });
    const { html } = await request("render", "# Document\n\n## Section\n\n### Child\n\nText\n");
    const previewFile = path.join(directory, "toc-layout.html");
    writeFileSync(previewFile, html);
    const tocSelector = ".markdown-interact-floating-toc";
    const summarySelector = tocSelector + " > summary";
    const rectangle = () => page.$eval(tocSelector, toc => {
      const rect = toc.getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
    });
    const savedLayout = () => page.evaluate(() => JSON.parse(localStorage.getItem("markdown-interact-toc-layout:" + location.pathname)));
    const waitForLayout = () => page.waitForFunction(() => window.markdownInteractTocLayouts.length > 0);
    const setOpen = async open => {
      const count = await page.evaluate(() => window.markdownInteractTocLayouts.length);
      await page.click(summarySelector);
      await page.waitForFunction((selector, expected) => document.querySelector(selector).open === expected, {}, tocSelector, open);
      if (open) await page.waitForFunction(previous => window.markdownInteractTocLayouts.length > previous, {}, count);
    };
    const dragTo = async (x, y) => {
      const toc = await rectangle(), handle = await (await page.$(".markdown-interact-toc-drag")).boundingBox();
      const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
      await page.mouse.move(start.x, start.y); await page.mouse.down();
      await page.mouse.move(start.x + x - toc.x, start.y + y - toc.y, { steps: 8 });
      await page.mouse.up();
      return rectangle();
    };
    await page.goto(pathToFileURL(previewFile).href);
    await waitForLayout();
    await page.$eval(tocSelector, toc => { toc.style.width = "340px"; toc.style.height = "320px"; });
    await page.waitForFunction(() => window.markdownInteractTocLayouts.at(-1)?.width === 340 && window.markdownInteractTocLayouts.at(-1)?.height === 320);
    const expanded = await rectangle();
    assert.deepEqual(await dragTo(500, 80), { ...expanded, x: 500, y: 80 }, "Dragging an expanded TOC retains its dimensions");
    assert.deepEqual(await savedLayout(), await rectangle());
    await setOpen(false);
    const dropped = await dragTo(340, 220);
    assert.equal(dropped.x, 340); assert.equal(dropped.y, 220);
    await setOpen(true);
    assert.deepEqual(await rectangle(), { ...expanded, x: dropped.x, y: dropped.y }, "Expanding keeps the collapsed drag position and restores the expanded size");
    assert.deepEqual(await savedLayout(), await rectangle(), "The new position persists in browser storage");
    assert.deepEqual(await page.evaluate(() => window.markdownInteractTocLayouts.at(-1)), await rectangle(), "IDEA receives the new position with expanded dimensions");

    await setOpen(false);
    const collapsedDrop = await dragTo(220, 160);
    const collapsedSaved = await savedLayout();
    assert.deepEqual(collapsedSaved, { ...expanded, x: collapsedDrop.x, y: collapsedDrop.y }, "Dragging while closed preserves the expanded dimensions");
    assert.deepEqual(await page.evaluate(() => window.markdownInteractTocLayouts.at(-1)), collapsedSaved, "IDEA receives collapsed drag updates before the TOC opens");
    await page.reload(); await waitForLayout();
    assert.deepEqual(await rectangle(), collapsedSaved, "Refreshing restores a position saved while collapsed");
    await page.evaluate(layout => {
      const toc = document.querySelector(".markdown-interact-floating-toc");
      toc.open = false;
      window.markdownInteractApplyTocLayout(layout);
    }, collapsedSaved);
    await page.waitForFunction(() => !document.querySelector(".markdown-interact-floating-toc").open && document.querySelector(".markdown-interact-floating-toc").style.width === "");
    await setOpen(true);
    assert.deepEqual(await rectangle(), collapsedSaved, "Restoring a collapsed IDEA preview retains its latest position and expanded size");

    await setOpen(false);
    const edgeDrop = await dragTo(980, 200);
    await setOpen(true);
    assert.deepEqual(await rectangle(), { ...expanded, x: 1100 - expanded.width - 8, y: edgeDrop.y }, "Expansion near the screen edge only moves enough to keep the panel visible");
  } finally { await browser.close(); }
});
