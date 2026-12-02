(() => {
  'use strict';
  function parse(code) {
    const header = /^\s*zenuml\b/m.exec(code);
    if (!header) throw new Error('Missing ZenUML declaration');
    const from = header.index + header[0].length, body = code.slice(from);
    const root = window.markdownInteractZenumlParse(body);
    if (!root || root.parser._syntaxErrors) throw new Error('ZenUML rejected the proposed source');
    return { body, from, root, names: root.parser.ruleNames };
  }
  window.markdownInteractZenumlModel = code => {
    const parsed = parse(code);
    function visit(node) {
      if (node.symbol) return { type: node.symbol.type, value: node.symbol.text };
      return { rule: parsed.names[node.ruleIndex], children: (node.children || []).map(visit) };
    }
    const scene = window.markdownInteractZenumlScene(parsed.body);
    if (!scene) throw new Error('ZenUML did not produce a scene');
    return { tree: visit(parsed.root),
      hidden: parsed.root.parser.getTokenStream().tokens.filter(token => token.channel > 0).map(token => ({ type: token.type, value: token.text })),
      participants: scene.participants.map(({ name, label, isStarter, showBottom }) => ({ name, label, isStarter, showBottom })),
      counts: Object.fromEntries(['messages', 'selfCalls', 'creations', 'fragments', 'dividers', 'returns', 'comments', 'groups'].map(key => [key, scene[key].length])) };
  };
  window.markdownInteractZenumlSourceRanges = (code, value) => {
    const parsed = parse(code), ranges = [];
    const add = child => {
      if (!child?.start || !child?.stop) return;
      let from = parsed.from + child.start.start, to = parsed.from + child.stop.stop + 1;
      let raw = code.slice(from, to), quoted = raw[0] === '"' && raw.at(-1) === '"';
      if (quoted) { raw = raw.slice(1, -1); from++; to--; }
      if (raw === value && !ranges.some(range => range.from === from)) ranges.push({ from, to, raw, ...(quoted ? { codec: 'quoted-id' } : {}) });
    };
    function visit(node) {
      const rule = parsed.names[node.ruleIndex];
      if (['parameters', 'condition'].includes(rule)) return;
      if (['to', 'from', 'participant', 'construct', 'starter'].includes(rule)) {
        for (const child of node.children || []) if (parsed.names[child.ruleIndex] === 'name') add(child);
      }
      if (rule === 'ref') node.Participants().forEach(add);
      for (const child of node.children || []) if (!child.symbol) visit(child);
    }
    visit(parsed.root);
    return ranges.length ? ranges : undefined;
  };
  window.markdownInteractZenumlFieldRanges = code => {
    const parsed = parse(code), ranges = [];
    function visit(node) {
      if (node.start && node.stop && node.start.start >= 0 && node.stop.stop >= node.start.start) {
        ranges.push({ from: parsed.from + node.start.start, to: parsed.from + node.stop.stop + 1 });
      }
      for (const child of node.children || []) if (!child.symbol) visit(child);
    }
    visit(parsed.root);
    return ranges;
  };
  window.markdownInteractZenumlCompositeFields = (code, caption) => {
    const parsed = parse(code), creations = [], references = [];
    const range = node => {
      let from = parsed.from + node.start.start, to = parsed.from + node.stop.stop + 1;
      const quoted = code[from] === '"' && code[to - 1] === '"';
      if (quoted) { from++; to--; }
      return { from, to, raw: code.slice(from, to), ...(quoted ? { codec: 'quoted-id' } : {}) };
    };
    function visit(node) {
      const rule = parsed.names[node.ruleIndex];
      if (['parameters', 'condition'].includes(rule)) return;
      if (rule === 'creation' && node.Owner() === caption && node.Assignee()) creations.push(node);
      if (['to', 'from', 'participant', 'starter'].includes(rule)) {
        for (const child of node.children || []) if (parsed.names[child.ruleIndex] === 'name' && child.getFormattedText() === caption) references.push(range(child));
      }
      if (rule === 'ref') for (const child of node.Participants()) if (child.getFormattedText() === caption) references.push(range(child));
      for (const child of node.children || []) if (!child.symbol) visit(child);
    }
    visit(parsed.root);
    if (!creations.length) return [];
    const fields = [];
    for (const part of ['assignee', 'type']) {
      const first = creations[0], value = part === 'assignee' ? first.Assignee() : first.Constructor();
      const ranges = creations.map(node => range(part === 'assignee' ? node.creationBody().assignment().assignee() : node.creationBody().construct()));
      for (const ref of references) {
        const from = part === 'assignee' ? ref.from : ref.to - value.length;
        ranges.push({ ...ref, from, to: from + value.length, raw: code.slice(from, from + value.length) });
      }
      const unique = [...new Map(ranges.map(item => [item.from, item])).values()];
      fields.push({ ...unique[0], value, mode: 'plain', rename: true, ranges: unique,
        composite: { owner: caption, part, assignee: first.Assignee(), type: first.Constructor() } });
    }
    return fields;
  };
})();
