const { randomUUID } = require('node:crypto');
const { changesFor, applyChanges } = require('./mermaid-fields.cjs');

function fenceAt(content, line) {
  const lines = content.split('\n');
  const opening = /^ {0,3}(`{3,}|~{3,})mermaid\b[^\r\n]*\r?$/.exec(lines[line - 1] || '');
  if (!opening) return null;
  const from = lines.slice(0, line).reduce((n, s) => n + s.length + 1, 0);
  let to = from;
  for (let i = line; i < lines.length; i++) {
    const closing = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(lines[i]);
    if (closing && closing[1][0] === opening[1][0] && closing[1].length >= opening[1].length) return { from, to, code: content.slice(from, to), line };
    to = Math.min(content.length, to + lines[i].length + 1);
  }
  return null;
}
const put = (map, key, value) => { map.set(key, value); while (map.size > 32) map.delete(map.keys().next().value); };
const decode = text => text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, entity => {
  if (entity.startsWith('&#')) return String.fromCodePoint(entity[2].toLowerCase() === 'x' ? parseInt(entity.slice(3, -1), 16) : Number(entity.slice(2, -1)));
  return ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[entity];
});
function createMermaidEditor() {
  const snapshots = new Map(), sessions = new Map();
  return {
    attach(html, file, content) {
      const id = randomUUID(), diagrams = [];
      const result = html.replace(/<div\b([^>]*\bclass="[^"]*\bmermaid\b[^"]*"[^>]*)>([\s\S]*?)<\/div>/g, (whole, attributes, body) => {
        const line = Number(/\bdata-source-line="(\d+)"/.exec(attributes)?.[1]);
        const fence = fenceAt(content, line);
        if (!fence || decode(body).replace(/\r\n/g, '\n').trim() !== fence.code.replace(/\r\n/g, '\n').trim()) return whole;
        // Preserve CRLF in the browser's source snapshot via JSON, rather than
        // relying on HTML's mandatory newline normalization.
        const index = diagrams.length; diagrams.push(fence);
        return `<div${attributes} data-markdown-interact-diagram="${id}:${index}" data-mermaid-from="${fence.from}" data-mermaid-source="${Buffer.from(fence.code).toString('base64')}">${body}</div>`;
      });
      if (diagrams.length) put(snapshots, id, { file, content, diagrams });
      return result;
    },
    map(request) {
      const [id, index] = String(request.edit.diagram).split(':');
      const snapshot = snapshots.get(id), baseline = snapshot?.diagrams[Number(index)];
      if (!baseline || snapshot.file !== request.file || snapshot.content !== request.content) throw new Error('The Mermaid preview is out of date. Refresh it before editing.');
      const target = request.edit.target;
      if (!target || typeof target.value !== 'string' || !target.semantic?.paths?.length) throw new Error('No verified Mermaid source field');
      const ranges = target.rename ? target.ranges : [target];
      if (!Array.isArray(ranges) || !ranges.length || ranges.length > 10000) throw new Error('Invalid Mermaid source ranges');
      for (const range of ranges) {
        if (!Number.isInteger(range.from) || !Number.isInteger(range.to) || range.from < 0 || range.to <= range.from
            || range.to > baseline.code.length || baseline.code.slice(range.from, range.to) !== range.raw) throw new Error('The Mermaid source field could not be verified');
      }
      applyChanges(baseline.code, ranges.map(range => ({ ...range, insert: range.raw })));
      const session = randomUUID(); put(sessions, session, { snapshot, baseline, target });
      const from = baseline.from + target.from, to = baseline.from + target.to;
      return { session, value: target.value, hint: target.codec === 'enum' ? 'Allowed values: ' + target.options.join(', ') : '',
        line: snapshot.content.slice(0, from).split('\n').length, from, to };
    },
    prepare(request) {
      const bound = sessions.get(request.edit.session);
      if (!bound || bound.snapshot.file !== request.file || bound.snapshot.content !== request.content) throw new Error('The source changed or the Mermaid editing session expired. Your draft has been kept.');
      const { baseline, target } = bound;
      if (typeof request.edit.value !== 'string' || request.edit.value.length > 10000) throw new Error('Invalid Mermaid text value');
      const changes = changesFor(target, request.edit.value, target.semantic.family);
      applyChanges(baseline.code, changes);
      return { changes: changes.map(change => ({ from: baseline.from + change.from, to: baseline.from + change.to,
        expected: baseline.code.slice(change.from, change.to), replacement: change.insert })) };
    }
  };
}
module.exports = { createMermaidEditor, fenceAt };
