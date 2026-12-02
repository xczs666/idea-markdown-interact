// Mermaid source fields. Adapted from Diagram Ink; renderer and semantic probes authorize each field.
function diagramLanguage(value) {
  return value === "mermaid" ? "mermaid" : "plantuml";
}
function sourceFamily(code, language) {
  if (diagramLanguage(language) === "plantuml") return /^\s*@start(\w+)/m.exec(code)?.[1] ?? "uml";
  const body = code.replace(/^\s*---\s*\n[\s\S]*?\n---\s*(?:\n|$)/, "").replace(/%%\{[\s\S]*?\}%%/g, "");
  const header = body.split("\n").find((line) => line.trim() && !/^\s*%%/.test(line))?.trim().split(/[\s;]/)[0].toLowerCase() ?? "";
  return header.replace(/(?:-beta|-v2)$/, "").replace(/^graph$/, "flowchart");
}
function applyChanges(code, changes) {
  let end = code.length;
  for (const change of [...changes].sort((a, b) => b.from - a.from)) {
    if (!Number.isInteger(change.from) || !Number.isInteger(change.to) || change.from < 0 || change.to < change.from || change.to > end) throw new Error("Invalid or overlapping diagram changes");
    code = code.slice(0, change.from) + change.insert + code.slice(change.to);
    end = change.from;
  }
  return code;
}
function xmlText(text) {
  return text.replace(/<[^>]*>/g, "").replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity) => {
    if (entity[0] === "#") return String.fromCodePoint(entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\xA0" }[entity.toLowerCase()];
  });
}
function svgText(svg) {
  const clean = svg.replace(/<!--[\s\S]*?-->/g, "");
  return {
    topology: [...clean.matchAll(/<\/?([\w:-]+)\b[^>]*>/g)].map((m) => `${m[0][1] === "/" ? "/" : ""}${m[1]}${m[0].endsWith("/>") ? "/" : ""}`).join(","),
    texts: [...clean.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => xmlText(m[1]))
  };
}
function visibleProjection(raw) {
  let value = "";
  const units = [];
  const emphasis = /* @__PURE__ */ new Set();
  let marked = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\n") {
      marked = 0;
      continue;
    }
    if (ch !== "*" && ch !== "_") continue;
    const size = raw[i + 1] === ch ? 2 : 1, bit = size === 2 ? 2 : 1;
    const prev = raw[i - 1] ?? " ", next = raw[i + size] ?? " ";
    if (ch === "_" && /\w/.test(prev) && /\w/.test(next)) continue;
    const open = !(marked & bit) && next.trim() && raw.indexOf(ch.repeat(size), i + size) >= 0;
    const close = marked & bit && prev.trim();
    if (open || close) {
      marked = open ? marked | bit : marked & ~bit;
      for (let j = 0; j < size; j++) emphasis.add(i + j);
      i += size - 1;
    }
  }
  for (let i = 0; i < raw.length; ) {
    const from = i, rest = raw.slice(i);
    const br = /^<br\s*\/?\s*>/i.exec(rest);
    const format = /^(?:<[^>]+>)/i.exec(rest);
    if (format && !br) {
      i += format[0].length;
      continue;
    }
    if (emphasis.has(i)) {
      i++;
      continue;
    }
    const entity = /^#(quot|amp|lt|gt|\d+);/.exec(rest);
    let char;
    if (br) {
      i += br[0].length;
      char = "\n";
    } else if (entity) {
      i += entity[0].length;
      char = { quot: '"', amp: "&", lt: "<", gt: ">" }[entity[1]] ?? String.fromCodePoint(Number(entity[1]));
    } else if (/^&(?:#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/i.test(rest)) {
      const token = rest.slice(0, rest.indexOf(";") + 1);
      i += token.length;
      char = xmlText(token);
    } else if (raw[i] === "\\" && /[nrt"\\]/.test(raw[i + 1] ?? "")) {
      i += 2;
      char = { n: "\n", r: "\r", t: "	", '"': '"', "\\": "\\" }[raw[i - 1]];
    } else char = raw[i++];
    value += char;
    for (let j = 0; j < char.length; j++) units.push({ from, to: i });
  }
  return { value, units };
}
function encodeMermaid(value, multiline = false) {
  return value.replace(/[#&<>"\\\[\]{}|*`]/g, (c) => `#${c.codePointAt(0)};`).replace(/\r?\n/g, multiline ? "\n" : "<br/>");
}
function mermaidReplacement(field, value) {
  if (value === field.value) return field.raw;
  if (field.codec === "yaml") return field.mode === "json" ? JSON.stringify(value).slice(1, -1) : JSON.stringify(value);
  if (field.codec === "yaml-single") return value.replace(/'/g, "''");
  if (field.codec === "node-label") return `${field.raw}["${encodeMermaid(value)}"]`;
  if (field.codec === "boundary-label") return `${field.symbol}["${encodeMermaid(value)}"]`;
  if (field.codec === "sequence-alias") return `${field.raw} as ${encodeMermaid(value)}`;
  const p = visibleProjection(field.raw);
  let start = 0, end = p.value.length, tail = value.length;
  while (start < end && start < tail && p.value[start] === value[start]) start++;
  while (end > start && tail > start && p.value[end - 1] === value[tail - 1]) {
    end--;
    tail--;
  }
  const insertAt = p.units[start]?.from ?? p.units.at(-1)?.to ?? 0;
  const removed = /* @__PURE__ */ new Set(), insertions = /* @__PURE__ */ new Map();
  const replacement = value.slice(start, tail), units = p.units.slice(start, end);
  if (!units.length) insertions.set(insertAt, encodeMermaid(replacement, field.multiline));
  for (let j = 0; j < units.length; j++) {
    const unit = units[j];
    for (let i = unit.from; i < unit.to; i++) removed.add(i);
    const a = Math.floor(j * replacement.length / units.length), b = Math.floor((j + 1) * replacement.length / units.length);
    const encoded = encodeMermaid(replacement.slice(a, b), field.multiline);
    insertions.set(unit.from, (insertions.get(unit.from) ?? "") + encoded);
  }
  let result = "";
  for (let i = 0; i <= field.raw.length; i++) result += (insertions.get(i) ?? "") + (i < field.raw.length && !removed.has(i) ? field.raw[i] : "");
  return result;
}
function modelSnapshot(model) {
  const ancestors = /* @__PURE__ */ new Map();
  const family = model.type;
  function visit(value, path) {
    if (value === void 0) return { $undefined: true };
    if (typeof value === "number" && !Number.isFinite(value)) return { $number: String(value) };
    if (value === null || typeof value !== "object") return typeof value === "function" ? null : value;
    const cycle = ancestors.get(value);
    if (cycle !== void 0) return { $cycle: cycle };
    if (Object.prototype.toString.call(value) === "[object Date]") return { $date: value.toISOString() };
    ancestors.set(value, path);
    let result;
    const kind = Object.prototype.toString.call(value);
    if (kind === "[object Map]") result = { $map: [...value.entries()].map(([k, v], i) => [visit(k, `${path}/$map/${i}/0`), visit(v, `${path}/$map/${i}/1`)]) };
    else if (kind === "[object Set]") result = { $set: [...value].map((v, i) => visit(v, `${path}/$set/${i}`)) };
    else if (Array.isArray(value)) result = value.map((v, i) => visit(v, `${path}/${i}`));
    else {
      result = {};
      for (const key of Object.keys(value).sort()) {
        if (typeof value[key] === "function") continue;
        if (!path && family === "usecase" && ["source", "headerSpan", "statements"].includes(key)) continue;
        if (!path && family === "agentflow" && ["mappings", "firstMapping", "bareMappings"].includes(key)) continue;
        if (family === "agentflow" && path === "/options" && key === "source") continue;
        result[key] = visit(value[key], `${path}/${key}`);
      }
    }
    ancestors.delete(value);
    return result;
  }
  return visit(model, "");
}
function semanticPath(model, path) {
  const parts = path.split("/").slice(1);
  let value = model, result = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === "$map" && Array.isArray(value?.$map) && /^\d+$/.test(parts[i + 1] ?? "")) {
      const index = Number(parts[++i]), key = value.$map[index]?.[0];
      result += `/$map/@${encodeURIComponent(JSON.stringify(key))}`;
      value = value.$map[index];
    } else {
      result += "/" + part;
      value = value?.[part];
    }
  }
  return result;
}
function modelDifferences(before, after, path = "") {
  if (Object.is(before, after)) return [];
  if (before === null || after === null || typeof before !== "object" || typeof after !== "object" || Array.isArray(before) !== Array.isArray(after)) return [{ path, before, after }];
  if (Array.isArray(before) && Array.isArray(after) && before.length !== after.length) return [{ path, before, after }];
  const a = before, b = after;
  return [.../* @__PURE__ */ new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => !(key in a) || !(key in b) ? [{ path: `${path}/${key}`, before: a[key], after: b[key] }] : modelDifferences(a[key], b[key], `${path}/${key}`));
}
const common = /\/(?:title|text|label|description|descr|message|task|relationTitle|relationTitle1|relationTitle2|roleA|comment|techn|iconText|xLabel|yLabel)$/;
const display = {
  flowchart: common,
  swimlane: common,
  agentflow: common,
  sequence: /\/(?:description|message|name|text|title)$/,
  class: /\/(?:label|text|title|relationTitle1|relationTitle2)$|\/(?:members|methods)\/\d+\/id$|\/annotations\/\d+$/,
  state: /\/(?:description|text|label|title|relationTitle)$|\/(?:description|descriptions)\/\d+$/,
  er: /\/(?:label|alias|roleA|name|comment|title)$/,
  gantt: /\/(?:task|section|currentSection|title)$|\/sections\/\d+$/,
  gitGraph: /\/(?:message|title)$|\/tags\/\d+$/,
  pie: /\/title$|\/sections\/\$map\/\d+\/0$/,
  mindmap: /\/(?:descr|title|nodeId)$/,
  kanban: /\/(?:label|assigned|ticket|title)$/,
  timeline: /\/(?:text|section|currentSection|title)$|\/(?:events|sections)\/\d+$/,
  journey: /\/(?:task|section|currentSection|title)$|\/(?:people|sections)\/\d+$/,
  quadrantChart: common,
  xychart: /\/(?:title|text|label)$|\/categories\/\d+$|\/data\/\d+\/0$/,
  requirement: /\/(?:text|title|requirementId|docRef)$|\/elements\/\$map\/\d+\/1\/type$/,
  sankey: /\/title$/,
  architecture: common,
  c4: /\/(?:label|descr|techn|type|title)$|\/labelAttr\/value$/,
  block: common,
  railroad: /\/(?:value|text|title)$/,
  treeView: /\/(?:name|description|title)$/,
  cynefin: common,
  wardley: /\/(?:label|text|title|xLabel|yLabel)$|\/axes\/stages\/\d+$/,
  eventmodeling: /\/(?:name|entity|text|title|data)$|\/entities\/\d+$/,
  usecase: common,
  venn: common,
  ishikawa: common,
  packet: common,
  radar: /\/(?:label|title)$/,
  treemap: /\/(?:name|title)$/,
  info: /\/title$/
  ,zenuml: /\/value$|\/participants\/\d+\/label$/
};
function displayPath(family, path) {
  if (path === '/frontmatterTitle') return true;
  if (family === 'eventmodeling' && /\/(?:entityIdentifier|dataInlineValue)$/.test(path)) return true;
  if (family === 'c4' && /\/(?:label|descr|techn|type|labelAttr)\/(?:text|value)$/.test(path)) return true;
  if (family === 'timeline' && /\/task$/.test(path)) return true;
  if (family === 'journey' && /\/actors\/\d+$/.test(path)) return true;
  return !!display[family]?.test(path);
}
const MERMAID_FAMILIES = Object.freeze(Object.keys(display));
function inverseRename(model, from, to, family, path = "", composite) {
  if (typeof model === "string") {
    if (model === from) return to;
    if (family === 'zenuml') {
      if (model === JSON.stringify(from)) return JSON.stringify(to);
      if (composite) {
        const owner = composite.part === 'assignee' ? from + ':' + composite.type : composite.assignee + ':' + from;
        if (model === owner) return composite.owner;
        if (model === JSON.stringify(owner)) return JSON.stringify(composite.owner);
      }
    }
    if (family === "gitGraph" && /\/message$/.test(path) && /^merged branch /.test(model)) return model.split(from).join(to);
    return model;
  }
  if (!model || typeof model !== "object") return model;
  if (Array.isArray(model)) return model.map((v, i) => inverseRename(v, from, to, family, `${path}/${i}`, composite));
  // These keys are node references, rather than arbitrary configuration values.
  const nodeColors = family === 'sankey' && path === '/configuration/sankey/nodeColors';
  return Object.fromEntries(Object.entries(model).map(([key, value]) => [nodeColors && key === from ? to : key,
    inverseRename(value, from, to, family, `${path}/${key}`, composite)]));
}
function contexts(code, field) {
  return { before: code.slice(Math.max(0, field.from - 60), field.from), after: code.slice(field.to, field.to + 60), previous: "", next: "" };
}
const MAX_CANDIDATES = 80;
const word = /[\p{L}\p{N}_.$-]/u;
function mermaidVisible(raw) {
  return visibleProjection(raw).value;
}
const comparable = (value) => value.replace(/\s+/g, "");
function mermaidTexts(svg) {
  if (typeof DOMParser !== "undefined") {
    // Mermaid emits HTML entities and HTML void elements in foreignObject.
    // Parse as HTML, as the preview does, rather than truncating on XML errors.
    const doc = new DOMParser().parseFromString(svg, "text/html");
    return mermaidLabelNodes(doc.querySelector('svg')).map(node => {
      if (node.dataset.markdownInteractFullLabel !== undefined) return node.dataset.markdownInteractFullLabel;
      const clone = node.cloneNode(true);
      clone.querySelectorAll("br").forEach(br => br.replaceWith("\n"));
      return clone.textContent.trimEnd();
    });
  }
  return svgText(svg.replace(/<tspan\b[^>]*class="[^"]*pele-sankey-value[^\"]*"[^>]*>[\s\S]*?<\/tspan>/g, "")).texts.map((s) => s.trimEnd());
}
function mermaidLabelNodes(svg) {
  if (!svg) return [];
  const sankey = /sankey/.test(svg.getAttribute('aria-roledescription') || '');
  const eventModel = /eventmodeling/.test(svg.getAttribute('aria-roledescription') || '');
  const nodes = [...svg.querySelectorAll('text, foreignObject')].flatMap(node => {
    // Some official Sankey layouts emit a single text node with a newline,
    // others already emit tspans. Give the name and calculated total separate
    // hit targets while preserving the renderer's original text and layout.
    if (sankey && node.tagName === 'text' && !node.children.length && node.textContent.includes('\n')) {
      const split = node.textContent.lastIndexOf('\n');
      const name = node.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'tspan');
      const total = name.cloneNode();
      name.textContent = node.textContent.slice(0, split);
      total.textContent = node.textContent.slice(split);
      name.classList.add('markdown-interact-sankey-name'); total.classList.add('markdown-interact-sankey-value');
      node.replaceChildren(name, total);
    }
    if (sankey && node.querySelectorAll('tspan').length > 1) return [...node.querySelectorAll('tspan')];
    if (eventModel && node.tagName === 'foreignObject' && node.querySelector('b')) return [...node.querySelectorAll('b, code')];
    return [node];
  });
  if (nodes.some(node => node.dataset.markdownInteractTreeOrder !== undefined)) {
    nodes.sort((a, b) => Number(a.dataset.markdownInteractTreeOrder ?? -1) - Number(b.dataset.markdownInteractTreeOrder ?? -1));
  }
  return nodes;
}
function candidate(code, from, to, mode = "plain") {
  const raw = code.slice(from, to);
  const line = code.slice(code.lastIndexOf("\n", from - 1) + 1, from);
  const frontmatter = /^\s*---\s*\n[\s\S]*?\n---(?:\n|$)/.exec(code);
  const yaml = !!frontmatter && from < frontmatter[0].length && /^\s*title:\s*["']?$/.test(line);
  const single = yaml && code[from - 1] === "'";
  return { from, to, raw, value: single ? raw.replace(/''/g, "'") : mermaidVisible(raw), mode: yaml && mode === "quoted" ? "json" : mode, multiline: raw.includes("\n"), ...yaml ? { codec: single ? "yaml-single" : "yaml" } : {} };
}
function mermaidCandidates(code, selected) {
  const found = /* @__PURE__ */ new Map();
  const add = (field) => {
    if (field.raw.startsWith('"') && field.raw.endsWith('"') || field.raw.startsWith("'") && field.raw.endsWith("'")) field = candidate(code, field.from + 1, field.to - 1, field.raw[0] === '"' ? "quoted" : "plain");
    const key = `${field.from}:${field.to}`;
    if (!found.has(key) && field.value.trim() && (comparable(selected).includes(comparable(field.value)) || comparable(field.value).includes(comparable(selected)))) found.set(key, field);
  };
  if (sourceFamily(code, 'mermaid') === 'zenuml' && typeof window !== 'undefined') {
    for (const range of window.markdownInteractZenumlFieldRanges(code)) add(candidate(code, range.from, range.to));
  }
  if (sourceFamily(code, 'mermaid') === 'requirementdiagram') {
    for (const match of code.matchAll(/^\s*(risk|verifymethod):\s*(\w+)[ \t]*$/gm)) {
      const from = match.index + match[0].lastIndexOf(match[2]);
      const field = candidate(code, from, from + match[2].length);
      field.codec = 'enum';
      field.options = match[1] === 'risk' ? ['low', 'medium', 'high'] : ['analysis', 'inspection', 'test', 'demonstration'];
      if (selected.toLowerCase().includes(field.value.toLowerCase())) found.set(`${from}:${field.to}`, field);
    }
  }
  if (sourceFamily(code, 'mermaid') === 'treemap') {
    for (const match of code.matchAll(/:\s*(\d+(?:\.\d+)?)[ \t]*$/gm)) {
      const from = match.index + match[0].indexOf(match[1]);
      const field = { ...candidate(code, from, from + match[1].length), codec: 'number' };
      found.set(`${from}:${field.to}`, field);
    }
  }
  for (const m of code.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g)) {
    let from = m.index + 1, to = m.index + m[0].length - 1;
    if (code[from] === "`" && code[to - 1] === "`") {
      from++;
      to--;
    }
    add(candidate(code, from, to, m[0][0] === '"' ? "quoted" : "plain"));
  }
  const values = /* @__PURE__ */ new Set([selected, selected.replace(/^\[([\s\S]*)\]$/, "$1"), selected.trim()]);
  for (const token of selected.matchAll(/[\p{L}_][\p{L}\p{N}_.$-]*/gu)) values.add(token[0]);
  let offset = 0;
  for (const line of code.split("\n")) {
    if (!/^\s*%%/.test(line)) {
      for (const value of values) if (value.trim()) for (let at = line.indexOf(value); at >= 0; at = line.indexOf(value, at + Math.max(1, value.length))) {
        if (at && word.test(line[at - 1]) && word.test(value[0]) || at + value.length < line.length && word.test(line[at + value.length]) && word.test(value.at(-1))) continue;
        add(candidate(code, offset + at, offset + at + value.length));
      }
      const pieces = [...line.matchAll(/\[([^\[\]]+)\]|\|([^|]+)\||(?:^\s*(?:title|section|alt|else|opt|loop|par|and|critical|option|break)\s+|:\s*)([^\n]+)$/g)];
      for (const m of pieces) {
        const value = m[1] ?? m[2] ?? m[3];
        if (value) {
          const at = m.index + m[0].lastIndexOf(value);
          add(candidate(code, offset + at, offset + at + value.trimEnd().length));
        }
      }
    }
    offset += line.length + 1;
  }
  return [...found.values()].sort((a, b) => b.to - b.from - (a.to - a.from));
}
function configurationRanges(code, property, value, mappingKeys = false) {
  const regions = [...code.matchAll(/^---[^\S\n]*\n[\s\S]*?\n---[^\S\n]*(?:\n|$)|%%\{[\s\S]*?\}%%/g)];
  const ranges = [];
  const scalar = '"(?:[^"\\\\]|\\\\.)*"|\'(?:[^\']|\'\')*\'|[^\\s,}:#]+';
  const decoded = raw => raw.startsWith('"') ? JSON.parse(raw) : raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw;
  const add = (raw, from) => { if (decoded(raw) === value) ranges.push({ from, to: from + raw.length, raw, codec: 'yaml-key' }); };
  for (const region of regions) {
    const propertyPattern = new RegExp('(?:"|\')?\\b' + property + '\\b(?:"|\')?\\s*:\\s*' + (mappingKeys ? '\\{' : '(' + scalar + ')'), 'g');
    for (const match of region[0].matchAll(propertyPattern)) {
      const start = match.index + match[0].length;
      if (!mappingKeys) { add(match[1], region.index + start - match[1].length); continue; }
      // Node colors are a scalar-to-scalar flow mapping. Track quoting and
      // nesting rather than interpreting commas inside a quoted node name.
      let depth = 1, quote = '', keyStart = start;
      const body = region[0];
      for (let i = start; i < body.length && depth; i++) {
        const ch = body[i];
        if (quote) {
          if (quote === '"' && ch === '\\') { i++; continue; }
          if (ch === quote) { if (quote === "'" && body[i + 1] === "'") i++; else quote = ''; }
          continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '{' || ch === '[') depth++;
        if (ch === '}' || ch === ']') depth--;
        if (depth === 1 && ch === ':') {
          const rawKey = body.slice(keyStart, i), raw = rawKey.trim();
          if (raw && !raw.includes('\n#')) add(raw, region.index + keyStart + rawKey.indexOf(raw));
          keyStart = -1;
        } else if (depth === 1 && ch === ',') keyStart = i + 1;
        // Colons in an unquoted scalar value are not another key.
        if (keyStart < 0) {
          let valueQuote = '', nested = 0;
          for (i++; i < body.length; i++) {
            const c = body[i];
            if (valueQuote) { if (valueQuote === '"' && c === '\\') i++; else if (c === valueQuote) { if (valueQuote === "'" && body[i + 1] === "'") i++; else valueQuote = ''; } continue; }
            if (c === '"' || c === "'") valueQuote = c;
            else if (c === '{' || c === '[') nested++;
            else if (c === '}' || c === ']') { if (!nested) { depth = 0; break; } nested--; }
            else if (c === ',' && !nested) { keyStart = i + 1; break; }
          }
        }
      }
    }
  }
  return ranges;
}
function renameRanges(code, family, value) {
  if (family === 'zenuml') return window.markdownInteractZenumlSourceRanges(code, value);
  const ranges = [];
  const add = (from, to) => {
    let raw = code.slice(from, to);
    const leading = raw.length - raw.trimStart().length;
    const trailing = raw.length - raw.trimEnd().length;
    from += leading;
    to -= trailing;
    raw = code.slice(from, to);
    const quoted = raw[0] === '"' && raw.at(-1) === '"';
    if (quoted || raw[0] === "'" && raw.at(-1) === "'") {
      from++;
      to--;
      raw = code.slice(from, to);
    }
    if (raw === value && !ranges.some((r) => r.from === from)) ranges.push({ from, to, raw, ...quoted ? { codec: "quoted-id" } : {} });
  };
  let offset = 0, memberBlock = false, proseBlock = false;
  for (const line of code.split("\n")) {
    const prose = /^\s*(?:title|accTitle|accDescr|note|legend)\b/i.test(line);
    if (proseBlock || /^\s*(?:note|legend)\b/i.test(line) && !/\bfor\b|\bof\b|:|["']/.test(line)) {
      proseBlock = !/^\s*end\s+(?:note|legend)\b/i.test(line);
      offset += line.length + 1;
      continue;
    }
    if (memberBlock) {
      if (/^\s*}/.test(line)) memberBlock = false;
      offset += line.length + 1;
      continue;
    }
    const opensMembers = ["er", "class"].includes(family) && /{\s*$/.test(line) && !/\|[o|]?--|--[o|]?\{/.test(line);
    if (!/^\s*%%/.test(line)) {
      if (family === "sankey") {
        const m = /^\s*("(?:[^"]|"")*"|[^,]+),("(?:[^"]|"")*"|[^,]+),\s*[-+\d.eE]+\s*$/.exec(line);
        if (m) {
          const first = line.indexOf(m[1]), second = first + m[1].length + 1;
          for (const [at, raw] of [[first, m[1]], [second, m[2]]]) {
            const trim = raw.trim();
            const decoded = trim.startsWith('"') ? trim.slice(1, -1).replace(/""/g, '"') : trim;
            if (decoded === value) {
              const from = offset + at + raw.indexOf(trim);
              ranges.push({ from, to: from + trim.length, raw: trim, codec: "csv" });
            }
          }
        }
      } else if (family === "gitGraph") {
        const branch = /^\s*(?:branch|checkout|switch|merge)\s+("[^"]+"|[^\s:]+)/.exec(line);
        if (branch) {
          const at = line.indexOf(branch[1], line.indexOf(branch[0].trimStart().split(/\s/)[0]) + 1);
          add(offset + at, offset + at + branch[1].length);
        }
        for (const m of line.matchAll(/\b(?:id|parent):\s*("[^"]*"|[^\s]+)/g)) {
          const at = m.index + m[0].lastIndexOf(m[1]);
          add(offset + at, offset + at + m[1].length);
        }
      } else if (family === "wardley") {
        const def = /^\s*(?:component|anchor|evolve|pipeline)\s+(.+?)(?=\s*\[|\s+\d|$)/.exec(line);
        if (def) {
          const at = line.indexOf(def[1]);
          add(offset + at, offset + at + def[1].length);
        }
        const edge = prose || /^\s*(?:annotation|evolution|style)\b/.test(line) ? null : /^\s*(.+?)\s*(?:->|\.\.>|-\.->|\+>)\s*(.+?)\s*$/.exec(line);
        if (edge) {
          add(offset + line.indexOf(edge[1]), offset + line.indexOf(edge[1]) + edge[1].length);
          const at = line.lastIndexOf(edge[2]);
          add(offset + at, offset + at + edge[2].length);
        }
      } else if (family === "railroad") {
        for (const m of line.matchAll(/\bnonterminal\(\s*"([^"]+)"\s*\)/g)) {
          const at = m.index + m[0].indexOf('"') + 1;
          add(offset + at, offset + at + m[1].length);
        }
        const quote = [...line.matchAll(/"[^"]*"|'[^']*'/g)].map((m) => [m.index, m.index + m[0].length]);
        for (const m of line.matchAll(/[\p{L}_][\p{L}\p{N}_-]*/gu)) if (!quote.some(([a, b]) => m.index >= a && m.index < b)) add(offset + m.index, offset + m.index + m[0].length);
      } else if (["flowchart", "swimlane", "agentflow", "class", "state", "er", "architecture", "block", "requirement", "usecase", "radar", "venn", "sequence"].includes(family)) {
        if (family === 'usecase') {
          const boundary = /^\s*systemBoundary\s+"([^"]+)"/.exec(line);
          if (boundary) { const at = line.indexOf('"') + 1; add(offset + at, offset + at + boundary[1].length); }
        }
        const protectedRanges = [...line.matchAll(/"[^"]*"|'[^']*'|\[[^\]]*\]|\([^)]*\)|\|[^|]*\||:\s+.*$|%%.*$/g)].map((m) => [m.index, m.index + m[0].length]);
        if (family === "sequence" && line.includes(":")) protectedRanges.push([line.indexOf(":"), line.length]);
        const message = family === "sequence" ? /^(\s*)(.+?)\s*(?:<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))\s*[+-]?([^:]+?)\s*:/.exec(line) : null;
        if (message) {
          add(offset + message[1].length, offset + message[1].length + message[2].length);
          const at = line.lastIndexOf(message[3], message[0].length - 1);
          add(offset + at, offset + at + message[3].length);
          protectedRanges.push([0, message[0].length]);
        }
        const referenceProse = /^\s*note\b.*\b(?:for|of|over|left of|right of)\s+/i.test(line);
        if (!prose || referenceProse) {
          for (const m of line.matchAll(/[\p{L}_][\p{L}\p{N}_.$-]*/gu)) if (!protectedRanges.some(([a, b]) => m.index >= a && m.index < b)) add(offset + m.index, offset + m.index + m[0].length);
        }
      }
    }
    if (opensMembers) memberBlock = true;
    offset += line.length + 1;
  }
  if (family === 'gitGraph') ranges.push(...configurationRanges(code, 'mainBranchName', value));
  if (family === "sankey" && ranges.length && /\bnodeColors["']?\s*:/.test(code)) {
    let indent;
    offset = 0;
    for (const line of code.split("\n")) {
      const header = /^(\s*)nodeColors:\s*$/.exec(line);
      if (header) indent = header[1].length;
      else if (indent !== void 0 && line.trim()) {
        if (line.length - line.trimStart().length <= indent) indent = void 0;
        else {
          const key = /^(\s*)("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+?)\s*:/.exec(line);
          if (key) {
            const raw = key[2], decoded = raw.startsWith('"') ? JSON.parse(raw) : raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw;
            if (decoded === value) {
              const from = offset + key[1].length;
              ranges.push({ from, to: from + raw.length, raw, codec: "yaml-key" });
            }
          }
        }
      }
      offset += line.length + 1;
    }
    ranges.push(...configurationRanges(code, 'nodeColors', value, true));
  }
  return ranges.length ? ranges : void 0;
}
function changesFor(field, value, family) {
  if (field.codec === 'enum') {
    if (!field.options.includes(value.toLowerCase())) throw new Error('Choose one of: ' + field.options.join(', '));
    return [{ from: field.from, to: field.to, insert: value.toLowerCase() }];
  }
  if (field.codec === 'number') {
    if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error('Enter a finite, non-negative number');
    return [{ from: field.from, to: field.to, insert: value }];
  }
  if (field.rename) {
    if (!value.trim() || /[\r\n]/.test(value)) throw new Error("Mermaid field validation failed: Identifiers cannot be empty or contain line breaks");
    if (family === 'sankey' && /[^\x20-\x7e]/.test(value)) throw new Error('The pinned Mermaid Sankey parser only accepts ASCII node names');
    return field.ranges.map((r) => ({ from: r.from, to: r.to, insert: r.codec === "yaml-key" ? JSON.stringify(value) : r.codec === "csv" ? /[",]/.test(value) || r.raw.startsWith('"') ? '"' + value.replace(/"/g, '""') + '"' : value : r.codec === "quoted-id" ? JSON.stringify(value).slice(1, -1) : family === "wardley" && /[^\w .-]/.test(value) ? JSON.stringify(value) : value }));
  }
  const encoded = family === 'zenuml' ? field.mode === 'quoted' ? JSON.stringify(value).slice(1, -1) : value : mermaidReplacement(field, value);
  const quoted = field.mode === "plain" && !field.codec && ["xychart", "requirement"].includes(family) && /[^\x20-\x7e]/.test(value);
  return [{ from: field.from, to: field.to, insert: quoted ? '"' + encoded + '"' : encoded }];
}
function verifyModel(before, after, field, value, paths) {
  if (before.environment !== after.environment || before.family !== after.family) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  if (field.rename) {
    if (modelDifferences(before.model, inverseRename(after.model, value, field.value, before.family, '', field.composite)).length) throw new Error("Mermaid field validation failed: The rename changes references, merges nodes, or affects other data");
    const differences2 = modelDifferences(before.model, after.model);
    if (!differences2.length) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    return [...new Set(differences2.map((d) => before.family === 'sankey' && d.path.startsWith('/configuration/sankey/nodeColors/')
      ? '/configuration/sankey/nodeColors/@renamedNode' : semanticPath(before.model, d.path)))];
  }
  const differences = modelDifferences(before.model, after.model);
  const sectionType = d => ['gantt', 'timeline', 'journey'].includes(before.family) && /^\/tasks\/\d+\/type$/.test(d.path)
    && before.model.tasks[Number(d.path.split('/')[2])].section === d.before;
  const typedValue = d => field.codec === 'number' && before.family === 'treemap' && /\/value$/.test(d.path) && typeof d.before === 'number' && typeof d.after === 'number'
    || field.codec === 'enum' && before.family === 'requirement' && /\/(?:risk|verifyMethod)$/.test(d.path) && typeof d.before === 'string' && typeof d.after === 'string';
  if (!differences.length || differences.some((d) => !(typedValue(d) || typeof d.before === "string" && typeof d.after === "string" && (displayPath(before.family, d.path) || sectionType(d))) || paths && !paths.includes(semanticPath(before.model, d.path)))) throw new Error("Mermaid field validation failed: The change affects diagram structure or other data");
  if (before.family === "class" && differences.some((d) => /\/members\/\d+\/id$/.test(d.path) && typeof d.before === "string" && typeof d.after === "string" && d.before.replace(/\S+$/, "") !== d.after.replace(/\S+$/, ""))) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  if (before.family === "eventmodeling" && differences.some((d) => {
    if (!/\/(?:data|dataInlineValue)$/.test(d.path) || typeof d.before !== "string" || typeof d.after !== "string") return false;
    const parent = d.path.split("/").slice(1, -1).reduce((model, key) => model?.[key], before.model);
    if (["text", "md", "html"].includes(parent?.dataType)) return false;
    const shape = (text) => text.replace(/[^:{}\n]+(?=:)/g, "$key").replace(/'[^']*'|"[^"]*"/g, "$value");
    return shape(d.before) !== shape(d.after);
  })) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  return differences.map((d) => semanticPath(before.model, d.path));
}
function probeValue(value, seed) {
  let n = seed;
  return value.replace(/[^\s]/gu, () => "QZXVJK"[n++ % 6]);
}
async function bind(baseline, field, render, selectedIndex, expectedPaths) {
  const current = await render(baseline.code);
  if (current.environment !== baseline.environment || JSON.stringify(mermaidTexts(current.svg)) !== JSON.stringify(mermaidTexts(baseline.svg))
      || baseline.model && JSON.stringify(current.model) !== JSON.stringify(baseline.model)) throw new Error("The diagram changed. Refresh the preview before editing.");
  const base = mermaidTexts(baseline.svg);
  let indices = [], paths = [];
  for (const seed of [0, 3]) {
    const value = field.codec === 'enum' ? field.options.filter(value => value !== field.value.toLowerCase())[seed ? 1 : 0]
      : field.codec === 'number' ? String(Number(field.value) + Math.max(1, Math.abs(Number(field.value)) * 0.1) * (seed ? 2 : 1)) : probeValue(field.value, seed);
    const result = await render(applyChanges(baseline.code, changesFor(field, value, current.family)));
    const changedPaths = verifyModel(current, result, field, value, expectedPaths);
    if (seed && JSON.stringify(changedPaths) !== JSON.stringify(paths)) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    const texts = mermaidTexts(result.svg);
    if (texts.length !== base.length) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    const changed = texts.flatMap((text, i) => text !== base[i] ? [i] : []);
    if (!changed.length || selectedIndex !== void 0 && !changed.includes(selectedIndex)) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    const compare = text => field.codec === 'enum' ? comparable(text).toLowerCase() : comparable(text);
    const labelNodes = field.codec === 'number' ? mermaidLabelNodes(new DOMParser().parseFromString(baseline.svg, 'text/html').querySelector('svg')) : [];
    if (changed.some((i) => !(field.codec === 'number' && labelNodes[i]?.matches('.treemapSectionValue, .treemapValue'))
      && (!compare(texts[i]).includes(compare(value)) && !compare(value).includes(compare(texts[i])) || !compare(base[i]).includes(compare(field.value)) && !compare(field.value).includes(compare(base[i]))))) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    if (seed && JSON.stringify(changed) !== JSON.stringify(indices)) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    indices = changed;
    paths = changedPaths;
  }
  return { indices, paths, family: current.family };
}
async function mapMermaidText(baseline, index, render) {
  const selected = mermaidTexts(baseline.svg)[index];
  if (!selected?.trim()) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  const current = await render(baseline.code);
  const candidates = mermaidCandidates(baseline.code, selected);
  if (candidates.length > MAX_CANDIDATES) throw new Error("Mermaid field validation failed: Too many same-name source candidates");
  const matches = [];
  if (current.family === 'zenuml') {
    for (const field of window.markdownInteractZenumlCompositeFields(baseline.code, selected)) {
      try {
        const proven = await bind(baseline, field, render, index);
        matches.push({ ...field, ...contexts(baseline.code, field), indices: proven.indices,
          semantic: { family: proven.family, paths: proven.paths, rename: true, ranges: field.ranges } });
      } catch { }
    }
  }
  for (const field of candidates) {
    if (matches.some((m) => m.from <= field.from && m.to >= field.to)) continue;
    try {
      const proven = await bind(baseline, field, render, index);
      matches.push({ ...field, ...contexts(baseline.code, field), indices: proven.indices, semantic: { family: proven.family, paths: proven.paths } });
    } catch {
    }
  }
  if (!matches.length) {
    for (const value of new Set([selected, selected.replace(/^\[([\s\S]*)\]$/, "$1"), ...candidates.map(field => field.value)])) {
      const ranges = renameRanges(baseline.code, current.family, value);
      if (!ranges) continue;
      const field = { ...candidate(baseline.code, ranges[0].from, ranges[0].to), value, rename: true, ranges };
      try {
        const proven = await bind(baseline, field, render, index);
        matches.push({ ...field, ...contexts(baseline.code, field), indices: proven.indices, semantic: { family: proven.family, paths: proven.paths, rename: true, ranges } });
      } catch {
      }
    }
  }
  if (!matches.length) throw new Error('Mermaid field validation failed: No unique writable source field has been verified');
  // A rendered caption can combine independent fields (for example a ZenUML
  // method and its arguments). Keep each proven field independently editable.
  if (matches.length > 1) {
    if (matches.some((a, i) => matches.some((b, j) => i !== j && a.from < b.to && b.from < a.to))) {
      throw new Error('Mermaid field validation failed: Overlapping source fields are ambiguous');
    }
    matches.sort((a, b) => a.from - b.from);
    return { ...matches[0], alternatives: matches };
  }
  return matches[0];
}
function relocateMermaid(code, baseline, target) {
  if (!target.semantic) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  let field;
  if (code === baseline.code) field = { ...target };
  else {
    const old = baseline.code;
    let prefix = 0, suffix = 0;
    while (prefix < old.length && prefix < code.length && old[prefix] === code[prefix]) prefix++;
    while (suffix < old.length - prefix && suffix < code.length - prefix && old.at(-suffix - 1) === code.at(-suffix - 1)) suffix++;
    const currentRanges = target.semantic.rename ? renameRanges(code, target.semantic.family, target.value) : void 0;
    const candidates = (currentRanges ? currentRanges.filter((r) => r.codec !== "yaml-key").map((r) => ({ ...candidate(code, r.from, r.to), value: target.value })) : mermaidCandidates(code, target.value)).filter((f) => f.raw === target.raw && f.mode === target.mode);
    const offsets = /* @__PURE__ */ new Set();
    if (target.to <= prefix) offsets.add(target.from);
    if (target.from >= old.length - suffix) offsets.add(target.from + code.length - old.length);
    const exact = candidates.filter((f) => {
      const c = contexts(code, f);
      return c.before === target.before && c.after === target.after;
    });
    const oldPeers = (target.semantic.rename ? (target.semantic.ranges ?? []).map((r) => candidate(old, r.from, r.to)) : mermaidCandidates(old, target.value)).filter((f) => {
      const c = contexts(old, f);
      return f.raw === target.raw && c.before === target.before && c.after === target.after;
    });
    if (!target.semantic.rename && oldPeers.length > 1 && exact.length < oldPeers.length) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    const mapped = candidates.filter((f) => offsets.size === 1 && offsets.has(f.from) && !(old.length !== code.length && Math.max(f.from, code.length - suffix) < Math.min(f.to, prefix)));
    if (mapped.length === 1) field = { ...mapped[0], codec: target.codec, symbol: target.symbol };
    else if (exact.length === 1 && oldPeers.length === 1) field = { ...exact[0], codec: target.codec, symbol: target.symbol };
    else throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  }
  if (target.semantic.rename) {
    const ranges = renameRanges(code, target.semantic.family, target.value);
    if (!ranges?.length || !ranges.some((r) => r.from === field.from)) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
    field = { ...field, rename: true, ranges };
  }
  return field;
}
async function bindMermaidField(baseline, target, render) {
  const field = relocateMermaid(baseline.code, baseline, target);
  return (await bind(baseline, field, render, void 0, target.semantic?.paths)).indices;
}
async function refreshMermaidField(baseline, target, render) {
  const proven = await bind(baseline, target, render);
  return { ...target, ...contexts(baseline.code, target), indices: proven.indices, semantic: { ...target.semantic, family: proven.family, paths: proven.paths } };
}
async function validateMermaidChange(baseline, target, field, code, value, render) {
  const result = await render(code), current = { ...baseline, ...result, code };
  if (result.family !== target.semantic?.family) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  if (result.environment !== baseline.environment) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  const binding = await bind(current, field, render, void 0, code === baseline.code ? target.semantic?.paths : void 0);
  const changes = changesFor(field, value, result.family), proposed = applyChanges(code, changes);
  if (value === field.value) return { baseline: current, changes: [] };
  const rendered = await render(proposed);
  verifyModel(result, rendered, field, value, binding.paths);
  const renderedText = mermaidTexts(rendered.svg).join('');
  if (field.codec !== 'number' && comparable(value) && !(field.codec === 'enum' ? comparable(renderedText).toLowerCase().includes(comparable(value).toLowerCase())
    : comparable(renderedText).includes(comparable(value)))) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  if (field.rename) {
    const oldValues = mermaidTexts(result.svg), nextValues = mermaidTexts(rendered.svg);
    if (oldValues.length !== nextValues.length || oldValues.some((s, i) => !binding.indices.includes(i) && s !== nextValues[i])) throw new Error("Mermaid field validation failed: Refresh the preview and check this field in source");
  }
  return { baseline: { ...current, ...rendered, code: proposed }, changes };
}

module.exports = { MERMAID_FAMILIES, applyChanges, changesFor, modelSnapshot, modelDifferences, mapMermaidText, validateMermaidChange, mermaidTexts, mermaidLabelNodes, mermaidCandidates, inverseRename, displayPath };
