const { randomUUID } = require("node:crypto");
const { mapSvgText, validateTextChange, labelReplacement } = require("./plantuml-text.cjs");

// Only bind fences whose exact source range is known. Container/import output
// still renders normally and retains the existing source navigation fallback.
function fenceAt(content, line) {
  const lines = content.split("\n");
  const opening = /^ {0,3}(`{3,}|~{3,})(?:plantuml|puml)\b[^\r\n]*\r?$/.exec(lines[line - 1] || "");
  if (!opening) return null;
  const from = lines.slice(0, line).reduce((sum, value) => sum + value.length + 1, 0);
  let to = from;
  for (let i = line; i < lines.length; i++) {
    const closing = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(lines[i]);
    if (closing && closing[1][0] === opening[1][0] && closing[1].length >= opening[1].length) {
      return { from, to, code: content.slice(from, to), line };
    }
    to += lines[i].length + 1;
  }
  return null;
}

function singleSvg(html) {
  const svgs = [...html.matchAll(/<svg\b[\s\S]*?<\/svg>/g)];
  if (svgs.length !== 1) throw new Error("Expected one successfully rendered PlantUML SVG");
  if (/\bSyntax Error\b|\bdata-diagram-type="ERROR"/i.test(svgs[0][0])) throw new Error("PlantUML rejected the proposed text");
  return svgs[0][0];
}

function boundedSet(map, key, value, limit) {
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value);
}

function createPlantUmlEditor({ renderSvg, environment }) {
  const snapshots = new Map();
  const sessions = new Map();
  return {
    attach(html, file, content) {
      const id = randomUUID();
      const diagrams = [];
      let fingerprint;
      const annotated = html.replace(/<p\b([^>]*\bclass="[^"]*\bplantuml\b[^"]*"[^>]*)>([\s\S]*?)<\/p>/g, (whole, attributes, body) => {
        const line = Number(/\bdata-source-line="(\d+)"/.exec(attributes)?.[1]);
        const fence = fenceAt(content, line);
        if (!fence) return whole;
        let svg;
        try { svg = singleSvg(body); } catch { return whole; }
        try { fingerprint ??= environment(); } catch { return whole; }
        const index = diagrams.length;
        diagrams.push({ ...fence, svg, environment: fingerprint });
        return `<p${attributes} data-markdown-interact-diagram="${id}:${index}">${body}</p>`;
      });
      if (diagrams.length) boundedSet(snapshots, id, { file, content, diagrams }, 32);
      return annotated;
    },
    async map(request) {
      const [id, index] = String(request.edit.diagram).split(":");
      const snapshot = snapshots.get(id);
      const baseline = snapshot?.diagrams[Number(index)];
      if (!snapshot || !baseline || snapshot.file !== request.file || snapshot.content !== request.content) {
        throw new Error("The preview is out of date. Refresh it before editing diagram text.");
      }
      const render = code => renderSvg(request.file, code);
      const target = await mapSvgText(baseline, request.edit.index, render);
      const session = randomUUID();
      boundedSet(sessions, session, { snapshot, baseline, target }, 32);
      const line = snapshot.content.slice(0, baseline.from + target.from).split("\n").length;
      return { session, value: target.value, line, from: baseline.from + target.from, to: baseline.from + target.to };
    },
    async prepare(request) {
      const session = sessions.get(request.edit.session);
      if (!session || session.snapshot.file !== request.file || session.snapshot.content !== request.content) {
        throw new Error("The source changed or the editing session expired. Copy your draft and reopen the text editor.");
      }
      const { baseline, target } = session;
      const value = request.edit.value;
      if (typeof value !== "string") throw new Error("Text must be a string");
      const render = code => renderSvg(request.file, code);
      const current = await render(baseline.code);
      if (current.environment !== baseline.environment || current.svg !== baseline.svg) {
        throw new Error("The diagram or its dependencies changed. Copy your draft and refresh the preview.");
      }
      await validateTextChange(baseline, target, target, baseline.code, value, render);
      return {
        from: baseline.from + target.from,
        to: baseline.from + target.to,
        expected: target.raw,
        replacement: labelReplacement(target, value),
      };
    },
  };
}

module.exports = { createPlantUmlEditor, fenceAt, singleSvg };
