/*
 * PlantUML field mapping adapted from obsidian-diagram-ink 0.3.2:
 * src/text-mapping.ts and src/svg-text.ts. Renderer probes verify source ranges
 * before edits; source order and visible string matches are never identities.
 *
 * MIT License
 * 
 * Copyright (c) 2026 Crossnote Preview contributors
 * 
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * 
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * 
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/** Pure SVG text decoding shared by diagram language adapters. */
function xmlText(text) {
    return text.replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity) => {
        if (entity[0] === '#')
            return String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
        return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }[entity.toLowerCase()];
    });
}
function svgText(svg) {
    const clean = svg.replace(/<!--[\s\S]*?-->/g, '');
    return {
        topology: [...clean.matchAll(/<\/?([\w:-]+)\b[^>]*>/g)].map(m => `${m[0][1] === '/' ? '/' : ''}${m[1]}${m[0].endsWith('/>') ? '/' : ''}`).join(','),
        texts: [...clean.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m => xmlText(m[1])),
    };
}
// Retain source offsets for visible characters. Formatting tokens are never
// written back from SVG, and untouched delimiters survive a text replacement.
function projection(raw, mode) {
    let value = '';
    const units = [];
    for (let i = 0; i < raw.length;) {
        const start = i;
        if (mode !== 'json') {
            const format = /^(?:<\/?(?:b|i|u|s|w|plain|color|back|size|font|sup|sub|strike)(?::[^>]*)?>|\*\*|__|~~|\/\/)/i.exec(raw.slice(i));
            if (format) {
                i += format[0].length;
                continue;
            }
        }
        let char = raw[i++];
        if (char === '\\' && i < raw.length) {
            const next = raw[i];
            if (next === 'n' || next === 'r' || next === 't' || next === '"' || next === '\\') {
                i++;
                char = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' }[next];
            }
            else if (mode === 'json' && /^u[\da-f]{4}/i.test(raw.slice(i))) {
                char = String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
                i += 5;
            }
        }
        value += char;
        units.push({ from: start, to: i });
    }
    return { value, units };
}
function encode(value, field) {
    if (field.mode === 'json')
        return JSON.stringify(value).slice(1, -1);
    let result = value.replace(/\\/g, '\\\\');
    if (field.mode === 'quoted')
        result = result.replace(/"/g, '\\"');
    return field.multiline ? result : result.replace(/\r?\n/g, '\\n');
}
function labelReplacement(field, value) {
    if (value === field.value)
        return field.raw;
    const p = projection(field.raw, field.mode);
    let start = 0, end = p.value.length, tail = value.length;
    while (start < end && start < tail && p.value[start] === value[start])
        start++;
    while (end > start && tail > start && p.value[end - 1] === value[tail - 1]) {
        end--;
        tail--;
    }
    const insertAt = p.units[start]?.from ?? p.units.at(-1)?.to ?? 0;
    const removed = new Set();
    const insertions = new Map();
    const replacement = value.slice(start, tail), units = p.units.slice(start, end);
    if (!units.length)
        insertions.set(insertAt, encode(replacement, field));
    for (let j = 0; j < units.length; j++) {
        const unit = units[j];
        // Preserve formatting boundaries between the replaced characters. In
        // particular, equal-length probes must not move a bold/color end marker
        // across a later unformatted line of the same display field.
        const a = Math.floor(j * replacement.length / units.length), b = Math.floor((j + 1) * replacement.length / units.length);
        insertions.set(unit.from, encode(replacement.slice(a, b), field));
        for (let i = unit.from; i < unit.to; i++)
            removed.add(i);
    }
    let raw = '';
    for (let i = 0; i <= field.raw.length; i++) {
        raw += insertions.get(i) ?? '';
        if (i < field.raw.length && !removed.has(i))
            raw += field.raw[i];
    }
    return raw;
}
function displayValue(field, value = field.value) {
    return field.decoration === 'brackets' ? `[${value}]` : value;
}
function allowedLines(code) {
    const allowed = new Set();
    let macro = false;
    let offset = 0;
    for (const line of code.split('\n')) {
        if (/^\s*!(?:startsub|function|procedure|definelong)\b/i.test(line))
            macro = true;
        if (!macro && !/^\s*(?:!|@|skinparam\b|style\b|hide\b|show\b|scale\b|autonumber\b|'|\/')/i.test(line))
            allowed.add(offset);
        if (/^\s*!(?:endsub|endfunction|endprocedure|enddefinelong)\b/i.test(line))
            macro = false;
        offset += line.length + 1;
    }
    return allowed;
}
/** Candidates are hypotheses only. Two successful renderer probes must bind a
 * concrete range to the selected SVG text; source order is never an identity. */
function labelFields(code, selected) {
    const fields = [];
    const allowed = allowedLines(code);
    const add = (from, to, mode = 'plain', decoration) => {
        if (mode === 'plain') {
            while (from < to && /[ \t]/.test(code[from]))
                from++;
            while (to > from && /[ \t\r]/.test(code[to - 1]))
                to--;
        }
        const line = code.lastIndexOf('\n', from - 1) + 1;
        if (from >= to || !allowed.has(line) || fields.some(f => f.from === from && f.to === to))
            return;
        const raw = code.slice(from, to), value = projection(raw, mode).value;
        const field = { from, to, raw, value, mode, multiline: raw.includes('\n'), ...(decoration ? { decoration } : {}) };
        if (selected !== undefined && !displayValue(field).includes(selected))
            return;
        fields.push(field);
    };
    // Sequence fragments decorate their condition with brackets in SVG. Keep
    // that generated display separate from the writable source and color tokens.
    // These remain hypotheses: both renderer probes must confirm the binding.
    for (const m of code.matchAll(/^([ \t]*(?:&[ \t]*)?(opt|alt|loop|par|par2|break|critical|else|also|group|partition)\b(?:#\w+)?(?:[ \t]+#\w+)?[ \t]+)([^\n]*)/gmi)) {
        const from = m.index + m[1].length, value = m[3];
        const group = m[2].toLowerCase() === 'group';
        const secondary = group ? /^(.*\[\[.*\]\].*?|.*?)\[(.*)\][ \t\r]*$/.exec(value) : null;
        if (secondary) {
            add(from, from + secondary[1].length);
            add(from + secondary[1].length + 1, from + secondary[1].length + 1 + secondary[2].length, 'plain', 'brackets');
        }
        else
            add(from, from + value.length, 'plain', group ? undefined : 'brackets');
    }
    const json = /^\s*@startjson\b/m.test(code);
    for (const m of code.matchAll(/"(?:\\[\s\S]|[^"\\])*"/g))
        add(m.index + 1, m.index + m[0].length - 1, json ? 'json' : 'quoted');
    for (const m of code.matchAll(/\[(?:\\[^\n]|[^\]\\\n])*\]|\((?:\\[^\n]|[^)\\\n])*\)/g))
        add(m.index + 1, m.index + m[0].length - 1);
    for (const m of code.matchAll(/^[ \t]*:([\s\S]*?);[ \t]*(?:\n|$)/gm))
        add(m.index + m[0].indexOf(':') + 1, m.index + m[0].lastIndexOf(';'));
    for (const m of code.matchAll(/^[ \t]*(?:note|rnote|hnote|title|legend|header|footer)\b[^\n]*\n([\s\S]*?)\n[ \t]*end\s*(?:note|rnote|hnote|title|legend|header|footer)\b/gm)) {
        const from = m.index + m[0].indexOf('\n') + 1;
        add(from, from + m[1].length);
    }
    for (const m of code.matchAll(/^[ \t]*(?:abstract\s+)?(?:class|object|enum|interface|entity|annotation|struct|record|protocol)\b[^\n{]*(?:\n\s*)?\{([^{}]*?)^[ \t]*\}/gm)) {
        let from = m.index + m[0].indexOf('{') + 1;
        for (const line of m[1].split('\n')) {
            const member = /^[ \t]*[+#~\-]?[ \t]*(.+)$/.exec(line);
            if (member)
                add(from + line.indexOf(member[1]), from + line.length);
            from += line.length + 1;
        }
    }
    let offset = 0;
    for (const line of code.split('\n')) {
        if (allowed.has(offset)) {
            const quoteRanges = fields.filter(f => f.mode !== 'plain' && f.from >= offset && f.to <= offset + line.length);
            if (/^\s*@startcreole\b/m.test(code))
                add(offset, offset + line.length);
            // The suffix of a PlantUML statement is a common display field (message,
            // member, edge, YAML value). Probing rejects colons that are syntax/data.
            for (let i = 0; i < line.length; i++)
                if (line[i] === ':' && !quoteRanges.some(f => offset + i >= f.from - 1 && offset + i <= f.to)) {
                    let to = offset + line.length;
                    if (code[to - 1] === ';')
                        to--;
                    add(offset + i + 1, to);
                    break;
                }
            const tree = /^\s*(?:[*+\-]+|[LR]+)[ \t]+(.+)$/.exec(line);
            if (tree)
                add(offset + line.indexOf(tree[1]), offset + line.length);
            const heading = /^\s*(?:title|caption|header|footer|legend(?:\s+(?:left|right|center))?)\s+(.+)$/i.exec(line);
            if (heading)
                add(offset + line.indexOf(heading[1]), offset + line.length);
            if (selected)
                for (let at = line.indexOf(selected); at >= 0; at = line.indexOf(selected, at + 1)) {
                    const word = /[\p{L}\p{N}_]/u;
                    if ((at && word.test(line[at - 1]) && word.test(selected[0])) || (at + selected.length < line.length && word.test(line[at + selected.length]) && word.test(selected.at(-1))))
                        continue;
                    if (!quoteRanges.some(f => offset + at >= f.from && offset + at + selected.length <= f.to))
                        add(offset + at, offset + at + selected.length);
                }
        }
        offset += line.length + 1;
    }
    // A full field wins over a contained fragment after both have been verified.
    return fields.sort((a, b) => (b.to - b.from) - (a.to - a.from));
}
function scopeIdentity(code, field) {
    for (const m of code.matchAll(/^[ \t]*(?:abstract\s+)?(class|object|enum|interface|entity|annotation|struct|record|protocol)\b([^\n{]*)(?:\n\s*)?\{([^{}]*?)^[ \t]*\}/gm)) {
        const start = m.index + m[0].indexOf('{') + 1, end = m.index + m[0].lastIndexOf('}');
        if (field.from >= start && field.to <= end) {
            const id = /\bas\s+([\w.$]+)/.exec(m[2])?.[1] ?? m[2].trim();
            return `${m[1]}:${id}`;
        }
    }
    return '';
}
function marker(value, seed) {
    let i = 0;
    const alphabet = 'QZXVJK';
    return value.replace(/[^\s()]/g, c => { let next = alphabet[(i++ + seed) % alphabet.length]; if (next === c)
        next = 'R'; return next; });
}
async function bindSvgField(baseline, field, render, selectedIndex) {
    const base = svgText(baseline.svg);
    let indices = [];
    for (const seed of [0, 3]) {
        const value = marker(field.value, seed), raw = labelReplacement(field, value);
        const probe = await render(baseline.code.slice(0, field.from) + raw + baseline.code.slice(field.to));
        const result = svgText(probe.svg);
        if (probe.environment !== baseline.environment || result.topology !== base.topology || result.texts.length !== base.texts.length)
            throw new Error('Text replacement changed the diagram structure');
        const changes = base.texts.flatMap((text, i) => text === result.texts[i] ? [] : [i]);
        if (selectedIndex !== undefined && !changes.includes(selectedIndex))
            throw new Error('The field does not correspond to the selected text');
        if (!changes.length || changes.some(i => !displayValue(field).includes(base.texts[i]) || !displayValue(field, value).includes(result.texts[i])) || indices.length && indices.join(',') !== changes.join(','))
            throw new Error('The text source could not be verified');
        indices = changes;
    }
    return indices;
}
async function mapSvgText(baseline, index, render) {
    if (/^\s*@startflow\b/m.test(baseline.code))
        throw new Error('Text mapping is unavailable for @startflow. Edit its source directly.');
    const base = svgText(baseline.svg);
    const selected = base.texts[index];
    if (!selected?.trim())
        throw new Error('This text has no editable source field');
    const current = await render(baseline.code);
    if (current.environment !== baseline.environment || current.svg !== baseline.svg)
        throw new Error('The diagram or its dependencies changed. Refresh the preview and retry.');
    const candidates = labelFields(baseline.code, selected);
    if (candidates.length > 64)
        throw new Error('Too many identical labels to verify their source');
    const matches = [];
    for (const field of candidates) {
        // Candidates are largest-first. A contained fragment cannot supersede an
        // already verified complete field, while unrelated overlaps still probe.
        if (matches.some(other => other.from <= field.from && other.to >= field.to))
            continue;
        try {
            const indices = await bindSvgField(baseline, field, render, index);
            matches.push({ ...field, indices });
        }
        catch { /* A rejected hypothesis is never used to write. */ }
    }
    const full = matches.filter(f => !matches.some(other => other !== f && other.from <= f.from && other.to >= f.to));
    if (!full.length && /^(?:opt|alt|loop|par|par2|break|critical|else|also|group|partition)$/i.test(selected)
        && candidates.some(f => f.value === selected && /^[ \t]*(?:&[ \t]*)?$/.test(baseline.code.slice(baseline.code.lastIndexOf('\n', f.from - 1) + 1, f.from))))
        throw new Error(`${selected} is a structural keyword. Edit its source directly.`);
    if (full.length !== 1)
        throw new Error(full.length ? 'This text corresponds to multiple source fields' : 'This text has no verified independent source. It may be generated or come from a macro, an identifier, or an included file.');
    return full[0];
}
/** Syntax can remain valid even when pasted punctuation introduces a new node.
 * Verify the proposed field still affects text only before touching Markdown. */
async function validateTextChange(baseline, target, field, code, value, render) {
    const current = code === baseline.code ? baseline : { ...baseline, code, ...await render(code) };
    if (current.environment !== baseline.environment)
        throw new Error('Rendering dependencies changed. Your draft has been kept; refresh the preview.');
    const indices = code === baseline.code ? target.indices : await bindSvgField(current, field, render);
    const raw = labelReplacement(field, value), proposed = code.slice(0, field.from) + raw + code.slice(field.to);
    const result = await render(proposed);
    const changed = { ...current, ...result, code: proposed };
    const nextIndices = value === '' ? [] : await bindSvgField(changed, { ...field, to: field.from + raw.length, raw, value }, render);
    const shape = (svg) => svgText(svg.replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, '')).topology;
    const others = (svg, editable) => svgText(svg).texts.filter((_, i) => !editable.includes(i));
    if (result.environment !== baseline.environment || shape(current.svg) !== shape(result.svg) || JSON.stringify(others(current.svg, indices)) !== JSON.stringify(others(result.svg, nextIndices)))
        throw new Error('The input changes diagram structure or other labels. Your draft has been kept; edit the source directly.');
    return changed;
}
module.exports = { svgText, labelFields, labelReplacement, mapSvgText, validateTextChange };
