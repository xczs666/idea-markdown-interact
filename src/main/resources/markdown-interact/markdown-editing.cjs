const { randomUUID } = require("node:crypto");

// Verify each source cell against markdown-it's complete rendered row before
// assigning offsets. Container prefixes never become part of an editable cell.
function tableCellRanges(source, expected) {
  let start = 0;
  const end = source.trimEnd().length;
  while (start <= end) {
    start += source.slice(start, end).length - source.slice(start, end).trimStart().length;
    const cells = [];
    let from = start;
    for (let i = start; i < end; i++) {
      if (source[i] === "|" && source[i - 1] !== "\\") {
        cells.push({ from, to: i }); from = i + 1;
      }
    }
    cells.push({ from, to: end });
    if (cells.length && cells[0].from === cells[0].to) cells.shift();
    const trailingPipe = cells.length && cells[cells.length - 1].from === end;
    if (trailingPipe) cells.pop();
    for (const cell of cells) {
      const raw = source.slice(cell.from, cell.to);
      cell.from += raw.length - raw.trimStart().length;
      cell.to = cell.from + raw.trim().length;
    }
    if (expected.every((value, i) =>
      value === (cells[i] ? source.slice(cells[i].from, cells[i].to).replace(/\\\|/g, "|") : ""))) {
      return expected.map((_, i) => cells[i] ? { ...cells[i], prefix: i === 0 && source[start] !== "|" ? "| " : "" }
        : { from: end, to: end, prefix: (trailingPipe ? " " : " | ") + " | ".repeat(i - cells.length), suffix: trailingPipe ? " |" : "" });
    }
    const prefix = /^(?:>[\t ]?|(?:[-+*]|\d+[.)])[\t ]+)/.exec(source.slice(start, end));
    if (!prefix) return null;
    start += prefix[0].length;
  }
  return null;
}

// Crossnote preprocesses Markdown before markdown-it sees it. Accept only an
// unchanged prefix (plus these verified, line-preserving rewrites). Stop at an
// unknown rewrite, such as an import, rather than guessing subsequent offsets.
function verifiedLines(content, renderedSource) {
  const source = content.replace(/\r\n/g, "\n").split("\n");
  const rendered = renderedSource.split("\n");
  let frontMatterEnd = -1;
  if (source[0] === "---") {
    frontMatterEnd = source.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
  }
  let count = 0;
  const generated = new Set();
  for (; count < source.length; count++) {
    const raw = source[count], actual = rendered[count];
    if (actual === raw) continue;
    if (count <= frontMatterEnd && actual === "") continue;
    const line = count + 1;
    if (/^\s*\[toc\]\s*$/i.test(raw) && actual === "<span>[CROSSNOTETOC]</span>  ") {
      generated.add(count); continue;
    }
    // Imports are rendered later from an encoded one-line placeholder. Its
    // contents have no local range; following unchanged lines still do.
    if (/^\s*(?:@import\s+"|!\[)/.test(raw)
        && (actual === `${raw}{data-source-line=${line}}`
          || (actual?.trimStart().startsWith("![@embedding](")
            && new RegExp(`\\{data-source-line=${line}(?: [^{}]*)?\\}\\s*$`).test(actual)))) {
      generated.add(count); continue;
    }
    // Generated heading IDs and fence source attributes are always appended.
    if (/^(?:\s*>\s*)*\s*(?:#{1,6}\s|`{3,}|~{3,})/.test(raw)
        && actual?.startsWith(raw.trimEnd() + " {")) {
      const suffix = actual.slice(raw.trimEnd().length);
      if (new RegExp(`^ \\{(?:#[^{}\\s]+\\s+)?\\s*data-source-line="${line}"\\}$`).test(suffix)) continue;
    }
    if (/^(?:\s*>\s*)*\s*(?:#{1,6}\s|`{3,}|~{3,})/.test(raw) && raw.includes("{")) {
      const withoutSource = actual?.replace(new RegExp(`\\s+data-source-line="${line}"(?=\\})`), "");
      const normalize = value => value?.trimEnd().replace(/\s+\{/g, " {").replace(/\s+\}/g, "}");
      if (normalize(withoutSource) === normalize(raw)) continue;
    }
    if (/^\s*(?:[*+-]|\d+\.)\s+\[[ xX]\]\s/.test(raw)) {
      const task = raw.replace(/\[([ xX])\]/, (_, checked) =>
        `<input type="checkbox" class="task-list-item-checkbox" data-source-line="${line}"${checked === " " ? "" : " checked"}>`);
      if (actual === task) continue;
    }
    break;
  }
  return { count, frontMatterEnd, generated };
}

function createMarkdownEditor() {
  const snapshots = new Map(), sessions = new Map(), installed = new WeakSet(), contexts = new WeakMap();
  const boundedSet = (map, id, value) => {
    map.set(id, value);
    while (map.size > 32) map.delete(map.keys().next().value);
  };
  function install(md) {
    if (installed.has(md)) return;
    installed.add(md);
    md.core.ruler.push("markdown_interact_text_editing", state => {
      const snapshot = contexts.get(md);
      if (!snapshot) return;
      const verified = verifiedLines(snapshot.content, state.src);
      const offsets = [0];
      for (let i = 0; i < snapshot.content.length; i++) if (snapshot.content[i] === "\n") offsets.push(i + 1);
      const bindRange = (from, to, line, extra = {}) => {
        const id = `${snapshot.id}:${snapshot.targets.length}`;
        snapshot.targets.push({ from, to, value: snapshot.content.slice(from, to), line, ...extra });
        return id;
      };
      const verifiedMap = map => {
        if (!map || map[0] <= verified.frontMatterEnd || map[1] > verified.count) return null;
        for (let line = map[0]; line < map[1]; line++) if (verified.generated.has(line)) return null;
        return map;
      };
      const bind = map => {
        if (!verifiedMap(map)) return null;
        const from = offsets[map[0]];
        let to = offsets[map[1]] ?? snapshot.content.length;
        if (snapshot.content[to - 1] === "\n") to--;
        if (snapshot.content[to - 1] === "\r") to--;
        if (from === undefined || to <= from) return null;
        return bindRange(from, to, map[0] + 1);
      };
      let tableDepth = 0;
      for (let i = 0; i < state.tokens.length; i++) {
        const token = state.tokens[i];
        if (token.type === "table_open") {
          tableDepth++;
        } else if (token.type === "table_close") tableDepth--;
        else if (token.type === "tr_open" && tableDepth && verifiedMap(token.map)) {
          const row = [];
          for (let j = i + 1; j < state.tokens.length && state.tokens[j].type !== "tr_close"; j++) {
            if (["th_open", "td_open"].includes(state.tokens[j].type)) row.push({ open: state.tokens[j], inline: state.tokens[j + 1] });
          }
          const from = offsets[token.map[0]], to = offsets[token.map[0] + 1] ?? snapshot.content.length;
          const ranges = tableCellRanges(snapshot.content.slice(from, to).replace(/\r?\n$/, ""), row.map(cell => cell.inline.content));
          if (ranges) row.forEach((cell, index) => {
            const range = ranges[index];
            cell.open.attrSet("data-markdown-interact-markdown", bindRange(from + range.from, from + range.to, token.map[0] + 1,
              { tableCell: true, prefix: range.prefix || "", suffix: range.suffix || "" }));
            cell.open.attrSet("data-source-line", String(token.map[0] + 1));
          });
        } else if (token.type === "inline" && !tableDepth && token.children?.length
            && ["paragraph_open", "heading_open"].includes(state.tokens[i - 1]?.type)
            && !token.children.some(child => child.type === "html_inline" && /<\/?(?:div|p|table|section|details|script|style)\b/i.test(child.content))) {
          const id = bind(token.map);
          if (!id) continue;
          const opening = new state.Token("html_inline", "", 0), closing = new state.Token("html_inline", "", 0);
          opening.content = `<span data-markdown-interact-markdown="${id}">`;
          closing.content = "</span>";
          token.children.unshift(opening); token.children.push(closing);
        } else if (["fence", "code_block"].includes(token.type)
            && !/^(?:plantuml|puml|mermaid|wavedrom|bit-?field|graphviz|viz|dot|vega(?:-lite)?|wsd|d2|tikz)\b/i.test(token.info.trim())) {
          const id = bind(token.map);
          if (id) token.meta = { ...token.meta, markdownInteractText: id, markdownInteractLine: token.map[0] + 1 };
        }
      }
    });
    for (const type of ["fence", "code_block"]) {
      const render = md.renderer.rules[type];
      md.renderer.rules[type] = (tokens, index, ...args) => {
        const html = render(tokens, index, ...args), id = tokens[index].meta?.markdownInteractText;
        if (!id) return html;
        const line = /\bdata-source-line="/.test(html.slice(0, html.indexOf(">"))) ? ""
          : ` data-source-line="${tokens[index].meta.markdownInteractLine}"`;
        return html.replace(/<pre\b/, `<pre data-markdown-interact-markdown="${id}"${line}`);
      };
    }
  }
  const targetFor = (request, id) => {
    const [snapshotId, index] = String(id).split(":");
    const snapshot = snapshots.get(snapshotId), target = snapshot?.targets[Number(index)];
    if (!snapshot || !target || snapshot.file !== request.file || snapshot.content !== request.content) {
      throw new Error("The source changed or the preview expired. Copy your draft and refresh the preview.");
    }
    return target;
  };
  return {
    async render(md, file, content, render) {
      install(md);
      const snapshot = { id: randomUUID(), file, content, targets: [] };
      contexts.set(md, snapshot);
      try {
        const result = await render();
        if (snapshot.targets.length) boundedSet(snapshots, snapshot.id, snapshot);
        return result;
      } finally { contexts.delete(md); }
    },
    map(request) {
      const target = targetFor(request, request.edit.block);
      const session = randomUUID();
      boundedSet(sessions, session, request.edit.block);
      return { session, value: target.value, line: target.line, from: target.from, to: target.to };
    },
    prepare(request) {
      const target = targetFor(request, sessions.get(request.edit.session));
      if (typeof request.edit.value !== "string") throw new Error("Markdown must be a string");
      if (target.tableCell) {
        if (/[\r\n]/.test(request.edit.value)) throw new Error("Table cells must stay on one line. Use <br> for a line break.");
        let value = request.edit.value.replace(/(?<!\\)\|/g, "\\|");
        // A terminal backslash must not escape the next column delimiter.
        if (value.endsWith("\\") && !target.suffix && request.content[target.to] === "|") value += " ";
        return { from: target.from, to: target.to, expected: target.value,
          replacement: target.prefix + value + target.suffix };
      }
      // The textarea contains the original Markdown fragment, including its
      // formatting and container prefixes. Preserve the document's line endings.
      const newline = request.content.includes("\r\n") ? "\r\n" : "\n";
      return { from: target.from, to: target.to, expected: target.value,
        replacement: request.edit.value.replace(/\r\n?|\n/g, newline) };
    },
  };
}

module.exports = { createMarkdownEditor };
