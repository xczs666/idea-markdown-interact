(() => {
  'use strict';
  // IDEA 2022.3 embeds Chromium 104. Keep the browser baseline without
  // requiring a newer IDE for Mermaid's Event Modeling adapter.
  if (!Object.groupBy) Object.defineProperty(Object, 'groupBy', { configurable: true, writable: true,
    value: (items, select) => {
      if (typeof select !== 'function') throw new TypeError('The grouping callback must be a function');
      const groups = Object.create(null); let index = 0;
      for (const item of items) {
        const value = select(item, index++), key = typeof value === 'symbol' ? value : String(value);
        (groups[key] || (groups[key] = [])).push(item);
      }
      return groups;
    }
  });
  const version = '12.4.0';
  const fields = window.markdownInteractMermaidFields;
  const config = { startOnLoad: false, securityLevel: 'strict', theme: 'default',
    deterministicIds: true, deterministicIDSeed: 'markdown-interact', suppressErrorRendering: true,
    maxTextSize: 200000, secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering'] };
  const databases = {
    'flowchart-v2': ['vertices', 'edges', 'classes', 'subGraphs', 'tooltips', 'direction'],
    'flowchart-elk': ['vertices', 'edges', 'classes', 'subGraphs', 'tooltips', 'direction'],
    swimlane: ['vertices', 'edges', 'classes', 'subGraphs', 'tooltips', 'direction'],
    agentflow: ['vertices', 'edges', 'classes', 'subGraphs', 'globalNodes', 'connectors', 'tooltips', 'direction'],
    classDiagram: ['classes', 'relations', 'notes', 'interfaces', 'namespaces', 'styleClasses', 'direction'],
    stateDiagram: ['rootDoc', 'nodes', 'edges', 'classes', 'links'], sequence: ['state'],
    er: ['entities', 'relationships', 'classes', 'subGraphs', 'direction'],
    gantt: ['getSections', 'getTasks', 'getDateFormat', 'getAxisFormat', 'getIncludes', 'getExcludes', 'getLinks'],
    gitGraph: ['getCommits', 'getBranches', 'getCurrentBranch', 'getHead', 'getDirection'],
    pie: ['getSections', 'getShowData'], mindmap: ['nodes'], kanban: ['getData'],
    timeline: ['getSections', 'getTasks', 'getDirection'], journey: ['getSections', 'getTasks', 'getActors'],
    quadrantChart: ['getQuadrantData'], xychart: ['getXYChartData'],
    requirement: ['requirements', 'elements', 'relations', 'classes', 'direction'], sankey: ['getGraph'],
    architecture: ['nodes', 'groups', 'edges', 'layoutHints'],
    c4: ['getC4ShapeArray', 'getBoundaries', 'getRels', 'getTitle', 'getC4Type'],
    block: ['getBlocks', 'getEdges', 'getColumns', 'getClasses'],
    railroad: ['getRules'], railroadEbnf: ['getRules'], railroadAbnf: ['getRules'], railroadPeg: ['getRules'],
    treeView: ['getRoot'], cynefin: ['getDomains', 'getTransitions'], wardley: ['getWardleyData'],
    usecase: ['getActors', 'getUseCases', 'getSystemBoundaries', 'getRelationships', 'getNotes', 'getClassDefs', 'getDirection'],
    venn: ['getSubsetData', 'getTextData', 'getStyleData'], ishikawa: ['root'], packet: ['packet'],
    radar: ['getAxes', 'getCurves', 'getOptions'], treemap: ['getRoot'], info: ['getVersion'], eventmodeling: [], zenuml: []
  };
  const familyFor = type => ({ 'flowchart-v2': 'flowchart', 'flowchart-elk': 'flowchart', classDiagram: 'class', stateDiagram: 'state',
    railroadEbnf: 'railroad', railroadAbnf: 'railroad', railroadPeg: 'railroad' })[type] || type;
  let queue = Promise.resolve(), alive = true, rendererTimedOut = false;
  const vendorReady = (async () => {
    if (!window['mermaid-zenuml']) return;
    // ZenUML's native SVG embeds its own styles. Its optional interactive UI
    // stylesheet includes global resets that must not restyle the Markdown.
    const append = document.head.appendChild;
    document.head.appendChild = function(node) {
      if (node.tagName === 'STYLE' && node.textContent.includes('.zenuml .sequence-diagram')) return node;
      return append.call(this, node);
    };
    try { await mermaid.registerExternalDiagrams([window['mermaid-zenuml']]); }
    finally { document.head.appendChild = append; }
  })();
  const baselines = new Map(), targets = new Map();
  addEventListener('pagehide', () => { alive = false; baselines.clear(); targets.clear(); });
  const serial = task => { const result = queue.then(() => { if (!alive) throw new Error('The preview was closed'); return task(); }); queue = result.catch(() => {}); return result; };
  function canonical(value, path = '', ancestors = new Map(), budget = { count: 0 }) {
    if (++budget.count > 100000) throw new Error('The semantic model exceeds the editing limit');
    if (value === undefined) return { $undefined: true };
    if (value === null || typeof value !== 'object') return typeof value === 'function' ? null : value;
    if (ancestors.has(value)) return { $cycle: ancestors.get(value) };
    if (value instanceof Date) return { $date: value.toISOString() };
    ancestors.set(value, path);
    const visit = (v, k) => canonical(v, path + '/' + k, ancestors, budget);
    let out;
    if (value instanceof Map) out = { $map: [...value].map(([k, v], i) => [visit(k, '$map/' + i + '/0'), visit(v, '$map/' + i + '/1')]) };
    else if (value instanceof Set) out = { $set: [...value].map((v, i) => visit(v, '$set/' + i)) };
    else if (Array.isArray(value)) out = value.map((v, i) => visit(v, i));
    else out = Object.fromEntries(Object.keys(value).sort().filter(k => !['$cstNode', '$container', '$document', 'domId', 'config'].includes(k)
      && typeof value[k] !== 'function').map(k => [k, visit(value[k], k)]));
    ancestors.delete(value); return out;
  }
  function snapshot(diagram, code, parsedConfig) {
    if (!databases[diagram.type]) throw new Error('No semantic adapter for Mermaid type: ' + diagram.type);
    const data = {}, db = diagram.db;
    for (const name of databases[diagram.type]) {
      const key = name.replace(/^get([A-Z])/, (_, c) => c.toLowerCase());
      data[key] = canonical(typeof db[name] === 'function' ? db[name]() : db[name]);
    }
    if (['flowchart-v2', 'flowchart-elk', 'agentflow', 'swimlane'].includes(diagram.type)) {
      data.edges?.forEach((edge, i) => { if (!edge.isUserDefinedId) edge.id = 'generated-edge-' + i; });
    }
    if (diagram.type === 'timeline') data.tasks?.forEach((task, i) => { task.id = i; });
    if (diagram.type === 'er') {
      const ids = new Map(data.entities.$map.map(([, entity], i) => [entity.id, 'generated-entity-' + i]));
      data.entities.$map.forEach(([, entity]) => { entity.id = ids.get(entity.id); });
      data.relationships.forEach(relation => { relation.entityA = ids.get(relation.entityA); relation.entityB = ids.get(relation.entityB); });
    }
    if (diagram.type === 'eventmodeling') {
      const state = db.getState();
      data.frames = canonical(state.boxes.map(box => box.frame));
      data.relations = canonical(state.relations.map(rel => ({ from: rel.sourceBox.frame.name, to: rel.targetBox.frame.name })));
      // Entity content is independent of computed box positions and dimensions.
      data.content = canonical(state.boxes.map(box => ({ text: box.text })));
    }
    if (diagram.type === 'zenuml') data.zenuml = window.markdownInteractZenumlModel(code);
    data.title = db.getDiagramTitle?.() ?? db.getTitle?.() ?? db.getCommonDb?.().getDiagramTitle?.() ?? '';
    data.frontmatterTitle = /^(?:---[ \t]*\r?\n)([\s\S]*?)\r?\n---/.exec(code)?.[1].match(/^title:\s*(.*)$/m)?.[1] ?? '';
    data.configuration = canonical(parsedConfig);
    return data;
  }
  function stableTreemap(svg, root) {
    // D3 sorts leaves by value. Identify them using the unsorted semantic tree
    // so equal values and value edits cannot move a source binding to a sibling.
    let order = 0;
    const build = data => {
      const node = { order: order++, name: data.name, children: (Array.isArray(data.children) ? data.children : []).map(build), value: typeof data.value === 'number' ? data.value : 0 };
      node.value += node.children.reduce((sum, child) => sum + child.value, 0);
      node.children.sort((a, b) => b.value - a.value);
      return node;
    };
    const tree = build(root), branches = [], leaves = [], queue = [tree];
    while (queue.length) { const node = queue.shift(); if (node.children.length) branches.push(node); queue.push(...node.children); }
    const visit = node => { if (node.children.length) node.children.forEach(visit); else leaves.push(node); };
    visit(tree);
    const doc = new DOMParser().parseFromString(svg, 'text/html'), element = doc.querySelector('svg');
    for (const [selector, nodes] of [['g.treemapSection', branches], ['.treemapLeafGroup', leaves]]) {
      const groups = [...element.querySelectorAll(selector)];
      if (groups.length !== nodes.length) throw new Error('The pinned Treemap renderer changed its node structure');
      groups.forEach((group, i) => [...group.querySelectorAll('text')].forEach((label, field) => {
        label.dataset.markdownInteractTreeOrder = nodes[i].order * 2 + field;
        // Section headers can be shortened to "...". Preserve the semantic
        // name behind that exact tree node instead of editing a visible prefix.
        if (label.matches('.treemapSectionLabel, .treemapLabel')) label.dataset.markdownInteractFullLabel = nodes[i].name;
      }));
    }
    return element.outerHTML;
  }
  async function render(code, id = 'markdown-interact-mermaid-probe') {
    await vendorReady;
    // GitGraph generates IDs using Math.random. Reset only inside this serialized
    // operation and restore immediately, including parser failures.
    const random = Math.random; let seed = 42;
    Math.random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:-100000px;top:0;width:1200px;visibility:hidden;pointer-events:none';
    document.body.append(host);
    try {
      mermaid.initialize(config);
      const parsed = await mermaid.parse(code);
      const diagram = await mermaid.mermaidAPI.getDiagramFromText(code);
      const model = fields ? snapshot(diagram, code, parsed.config) : null;
      seed = 42;
      const result = await mermaid.render(id, code, host);
      return { svg: fields && diagram.type === 'treemap' ? stableTreemap(result.svg, model.root) : result.svg,
        model, family: familyFor(diagram.type), environment: 'mermaid-' + version };
    } finally { Math.random = random; host.remove(); }
  }
  function generated(baseline, text, index) {
    const family = baseline.family, code = baseline.code;
    const doc = new DOMParser().parseFromString(baseline.svg, 'text/html');
    const node = fields.mermaidLabelNodes(doc.querySelector('svg'))[index];
    let pattern, reason;
    if (family === 'info') { pattern = /^\s*info\b/m; reason = 'Mermaid 版本信息由渲染器生成'; }
    else if (family === 'sequence' && node?.classList.contains('sequenceNumber') && /^\s*autonumber\b/m.test(code)) {
      pattern = /^\s*autonumber[^\n]*/m; reason = '时序图编号由 autonumber 自动生成';
    } else if (family === 'pie' && node?.classList.contains('slice')) {
      pattern = /[^\n]+:\s*[\d.]+/; reason = '百分比由图中的数值计算生成';
    } else if (family === 'sankey' && node?.tagName === 'tspan' && node.previousElementSibling) {
      pattern = /^\s*[^\n]+,[^\n]+,[^\n]+$/m; reason = '节点总量由连接数值计算生成';
    } else if (family === 'packet' && node?.classList.contains('packetByte')) {
      pattern = /^\s*\d+(?:-\d+)?:[^\n]*/m; reason = '位位置由报文范围配置生成';
    } else if (family === 'xychart' && /^[-+\d.,%\s/]+$/.test(text.trim()) && node?.closest('.x-axis, .y-axis, .left-axis, .bottom-axis')) {
      pattern = /^\s*(?:y-axis|x-axis)[^\n]*/m; reason = '数值坐标刻度由坐标范围生成';
    } else if (['gantt', 'quadrantChart', 'radar'].includes(family) && node?.closest('.tick, .radarAxis, .radarAxisLabel')) {
      pattern = family === 'gantt' ? /^\s*(?:axisFormat|dateFormat)[^\n]*/m : /^\s*(?:y-axis|x-axis|axis)[^\n]*/m;
      reason = '坐标刻度由数据和坐标配置生成';
    } else if (family === 'sequence' && node?.classList.contains('labelText') && /^(alt|loop|opt|par|critical|break|rect)$/.test(text)) {
      pattern = new RegExp('^\\s*' + text + '\\b[^\\n]*', 'm'); reason = '分组类型由时序图语法关键字生成';
    } else if (family === 'c4' && /^\[(?:Person|Software System|System|Container|Component|Enterprise|Deployment Node|Node)\]$/.test(text.trim())) {
      pattern = /^\s*(?:Person|System|Container|Component|Enterprise|Deployment_Node)\b[^\n]*/m; reason = '元素类型标记由 C4 声明生成';
    } else if (family === 'requirement' && /^<<[\w ]+>>$/.test(text.trim())) {
      pattern = /^\s*\w*(?:requirement|element)\s+[^\n]*/mi; reason = '类型标记由需求声明生成';
    } else if (family === 'treeView' && text === '/' && node?.classList.contains('treeView-node-label') && !code.includes('"/"')) {
      pattern = /^\s*treeView\b/m; reason = '目录根标记由渲染器生成';
    } else if (family === 'cynefin' && node?.matches('.cynefinDomainLabel, .cynefinSubtitle') && !code.includes(text)) {
      pattern = /^\s*cynefin\b/m; reason = '默认领域名称和说明由 Cynefin 模板生成';
    } else if (family === 'wardley' && node?.matches('.wardley-axis-label, .wardley-stage-label') && !code.includes(text)) {
      pattern = /^\s*wardley(?:-beta)?\b/m; reason = '默认坐标名称和阶段由 Wardley 模板生成';
    } else if (family === 'eventmodeling' && node?.tagName === 'text' && ['UI/Automation', 'Command/Read Model', 'Event'].includes(text)) {
      pattern = /^\s*(?:tf|swimlane|eventmodeling)\b[^\n]*/m; reason = '泳道类型名称由 Event Modeling 模板生成';
    } else if (family === 'treemap' && node?.classList.contains('treemapSectionValue')) {
      pattern = /[^\n]+:\s*[\d.]+/; reason = '分组合计由下属节点的数值计算生成';
    } else if (family === 'zenuml' && node?.classList.contains('seq-number')) {
      pattern = /^\s*[^\n]+\.[^\n]+/m; reason = '消息序号由 ZenUML 自动生成';
    } else if (family === 'gitGraph' && text === (baseline.model?.configuration.gitGraph?.mainBranchName || 'main') && !/\bmainBranchName\s*:/.test(code)) {
      pattern = /^\s*gitGraph\b/m; reason = '默认主分支名称由 gitGraph 配置生成';
    }
    if (!reason) return null;
    // Calculated output can depend on several statements (a percentage's
    // denominator, a node's incoming/outgoing flows, or a group total). Select
    // the contributing statement range instead of an unrelated first row.
    const matches = [...code.matchAll(new RegExp(pattern.source, pattern.flags + 'g'))];
    const first = matches[0], last = matches.at(-1);
    return { readOnly: true, reason: reason + '，没有独立的文字源码字段，无法直接修改。', from: first?.index ?? 0,
      to: last ? last.index + last[0].length : code.split('\n')[0].length };
  }
  if (fields) window.markdownInteractMermaid = Object.freeze({
    labels: svg => fields ? fields.mermaidLabelNodes(svg) : [...svg.querySelectorAll('text, foreignObject')],
    map: (id, index) => serial(async () => {
      const baseline = baselines.get(id);
      if (!baseline) throw new Error('The diagram is not ready or this preview is out of date');
      const text = fields.mermaidTexts(baseline.svg)[index];
      if (text === undefined) throw new Error('The selected diagram label is no longer available');
      const node = fields.mermaidLabelNodes(new DOMParser().parseFromString(baseline.svg, 'text/html').querySelector('svg'))[index];
      // These exact DOM roles always represent calculated output, even when
      // their text happens to equal a writable label elsewhere in the diagram.
      if (node?.matches('.treemapSectionValue, .packetByte, .sequenceNumber, .seq-number, .slice, .markdown-interact-sankey-value')) {
        const automatic = generated(baseline, text, index); if (automatic) return automatic;
      }
      let target;
      try { target = await fields.mapMermaidText(baseline, index, render); }
      catch (error) { const automatic = generated(baseline, text, index); if (automatic) return automatic; throw error; }
      const choices = target.alternatives || [target];
      targets.set(id + ':' + index, { baseline, target: choices[0], choices });
      return { target: choices[0], choices: choices.length > 1 ? choices.map(field => field.value) : [] };
    }),
    choose: (id, index, choice) => serial(() => {
      const bound = targets.get(id + ':' + index);
      if (!bound || !Number.isInteger(choice) || !bound.choices[choice]) throw new Error('The source field choice expired');
      bound.target = bound.choices[choice]; return bound.target;
    }),
    prepare: (id, index, value) => serial(async () => {
      const bound = targets.get(id + ':' + index);
      if (!bound) throw new Error('The editing target expired. Reopen the editor');
      await fields.validateMermaidChange(bound.baseline, bound.target, bound.target, bound.baseline.code, value, render);
    })
  });
  const state = { status: 'pending', diagrams: [], resources: [] };
  window.markdownInteractRenderState = state;
  window.markdownInteractReady = (async () => {
    state.status = 'rendering';
    const elements = [...document.querySelectorAll('div.mermaid')];
    for (let i = 0; i < elements.length; i++) {
      const element = elements[i];
      const code = element.dataset.mermaidSource ? new TextDecoder().decode(Uint8Array.from(atob(element.dataset.mermaidSource), c => c.charCodeAt(0))) : element.textContent;
      const entry = { index: i, status: 'rendering' }; state.diagrams.push(entry);
      try {
        if (rendererTimedOut) throw new Error('Mermaid renderer is unavailable after a rendering timeout');
        let timer;
        const result = await Promise.race([serial(() => render(code, 'markdown-interact-mermaid-' + i)),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Mermaid rendering timed out')), 30000); })]).finally(() => clearTimeout(timer));
        if (!alive) return state;
        element.innerHTML = result.svg;
        element.classList.add('markdown-interact-mermaid');
        if (element.dataset.markdownInteractDiagram) baselines.set(element.dataset.markdownInteractDiagram, { ...result, code });
        element.dataset.renderStatus = entry.status = 'success';
      } catch (error) {
        if (!alive) return state;
        if (/timed out/.test(error.message)) rendererTimedOut = true;
        element.textContent = 'Mermaid: ' + error.message;
        element.classList.add('markdown-interact-diagram-error');
        element.dataset.renderStatus = entry.status = /timed out/.test(error.message) ? 'timeout' : 'error';
        entry.error = error.message;
      }
    }
    // Export uses the same completion contract as the preview. A failed image
    // or font must never silently become a successfully exported document.
    const resource = async (kind, task) => {
      const entry = { kind, status: 'loading' }; state.resources.push(entry);
      let timer;
      try {
        await Promise.race([task(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(kind + ' loading timed out')), 10000);
        })]);
        entry.status = 'success';
      } catch (error) { entry.status = 'error'; entry.error = error.message; }
      finally { clearTimeout(timer); }
    };
    const imageReady = img => new Promise((resolve, reject) => {
      const finish = () => { img.removeEventListener('load', finish); img.removeEventListener('error', finish);
        img.naturalWidth > 0 ? resolve() : reject(new Error('Image loading failed: ' + (img.currentSrc || img.src))); };
      if (img.complete) finish();
      else { img.addEventListener('load', finish, { once: true }); img.addEventListener('error', finish, { once: true }); }
    });
    await Promise.all([
      resource('Fonts', async () => {
        await document.fonts?.ready;
        if (document.fonts && [...document.fonts].some(font => font.status === 'error')) throw new Error('Font loading failed');
      }),
      ...[...document.images].map(img => resource('Image', () => imageReady(img))),
      ...[...document.querySelectorAll('svg image')].map(node => resource('SVG image', () => {
        const image = new Image(); image.src = new URL(node.getAttribute('href') || node.getAttribute('xlink:href'), document.baseURI).href;
        return imageReady(image);
      }))
    ]);
    if (!alive) return state;
    state.status = [...state.diagrams, ...state.resources].every(d => d.status === 'success') ? 'success' : 'error';
    dispatchEvent(new CustomEvent('markdown-interact-ready', { detail: state }));
    return state;
  })();
})();
