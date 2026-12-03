window.markdownInteractInstallTextEditing = send => {
  let active = null, clickTimer = 0, pendingNavigation = null;
  const diagramFor = node => node.closest('p.plantuml, .markdown-interact-mermaid');
  const lineFor = node => Number((diagramFor(node) || node.closest('[data-source-line]'))?.dataset.sourceLine || 1);
  const labelsFor = svg => svg.closest('.markdown-interact-mermaid') && window.markdownInteractMermaid ? window.markdownInteractMermaid.labels(svg) : [...svg.querySelectorAll('text, foreignObject')];
  const diagramTextAt = target => {
    const label = target.closest?.('p.plantuml svg text, .markdown-interact-mermaid svg text, .markdown-interact-mermaid svg foreignObject');
    if (label) return label.closest('.markdown-interact-mermaid') ? labelsFor(label.closest('svg')).find(node => node === target || node.contains(target)) || label : label;
    const diagram = target.closest?.('p.plantuml svg, .markdown-interact-mermaid svg');
    if (!diagram) return null;
    for (let group = target.closest('g'); group && diagram.contains(group); group = group.parentElement?.closest('g')) {
      const labels = labelsFor(group);
      if (labels.length === 1) return labels[0];
      if (labels.length > 1) break;
    }
    return null;
  };
  const textAt = event => {
    if (event.target.closest?.('.markdown-interact-floating-toc, .md-toc, button, input, select, textarea')) return null;
    return diagramTextAt(event.target)
      || (!event.target.closest?.('svg, p.plantuml, .mermaid') && event.target.closest?.('[data-markdown-interact-markdown]'));
  };
  const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  const close = () => {
    if (!active || active.busy) return;
    active.form.remove(); active = null;
    send({ type: 'textEditing', open: false, top: Math.round(scrollY) });
  };
  const position = () => {
    if (!active) return;
    const box = active.anchor.getBoundingClientRect();
    active.form.style.left = Math.max(8, Math.min(box.left, innerWidth - active.form.offsetWidth - 8)) + 'px';
    active.form.style.top = Math.max(8, Math.min(box.bottom + 6, innerHeight - active.form.offsetHeight - 8)) + 'px';
  };
  const status = message => { active.message.textContent = message; };
  const submit = async () => {
    if (!active || active.busy || active.composing || !active.session) return;
    if (active.input.value === active.original) { close(); return; }
    active.busy = true;
    active.input.readOnly = true;
    active.submit.disabled = true;
    status('正在校验并更新源码…');
    const current = active;
    try {
      if (current.mermaid) await window.markdownInteractMermaid.prepare(current.diagram, current.index, current.input.value);
      if (active !== current) return;
      send({ type: current.markdown ? 'commitMarkdownText' : current.mermaid ? 'commitMermaidText' : 'commitPlantUmlText', request: current.id, session: current.session, value: current.input.value });
    } catch (error) {
      if (active !== current) return;
      current.busy = false; current.input.readOnly = false; current.submit.disabled = false;
      status('无法提交：' + error.message);
    }
  };
  const begin = anchor => {
    if (active) {
      if (active.busy || active.composing || active.input.value !== active.original) {
        active.input.focus({ preventScroll: true }); return;
      }
      close();
    }
    const paragraph = diagramFor(anchor);
    const svg = anchor.closest('svg');
    const markdown = !!anchor.dataset.markdownInteractMarkdown;
    const mermaid = paragraph?.classList.contains('markdown-interact-mermaid');
    const form = document.createElement('div');
    form.className = 'markdown-interact-label-editor';
    form.setAttribute('role', 'group'); form.setAttribute('aria-label', markdown ? '编辑 Markdown' : '编辑图中文字');
    if (markdown) form.classList.add('markdown-interact-markdown-editor');
    const input = document.createElement('textarea');
    input.setAttribute('aria-label', markdown ? 'Markdown 源码片段' : '图中文字'); input.spellcheck = false; input.rows = 3; input.readOnly = true;
    const actions = document.createElement('div'); actions.className = 'markdown-interact-label-actions';
    const button = (label, action) => {
      const element = document.createElement('button'); element.type = 'button'; element.textContent = label;
      element.addEventListener('click', action); actions.append(element); return element;
    };
    const submitButton = button('提交 ⌘/Ctrl+Enter', submit); submitButton.disabled = true;
    button('取消 Esc', close);
    button('定位源码', () => {
      if (!active || active.busy) return;
      const navigation = { type: 'navigate', line: active.line || lineFor(anchor), ...active.range };
      close();
      send(navigation);
    });
    const message = document.createElement('div'); message.className = 'markdown-interact-label-message';
    form.append(input, actions, message);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
    active = { id, form, input, anchor, markdown, mermaid, diagram: paragraph?.dataset.markdownInteractDiagram,
      index: svg ? labelsFor(svg).indexOf(anchor) : -1, submit: submitButton, message, original: '', line: lineFor(anchor), busy: false, composing: false };
    input.addEventListener('compositionstart', () => { if (active?.id === id) active.composing = true; });
    input.addEventListener('compositionend', () => { if (active?.id === id) active.composing = false; });
    form.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing || active?.composing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault(); if (!event.repeat) submit();
      }
    });
    for (const name of ['click', 'dblclick', 'mousedown', 'pointerdown', 'wheel']) form.addEventListener(name, event => event.stopPropagation());
    document.body.append(form); position();
    send({ type: 'textEditing', open: true, top: Math.round(scrollY) });
    if (markdown) {
      status('正在确认文字来源…');
      send({ type: 'mapMarkdownText', request: id, block: anchor.dataset.markdownInteractMarkdown });
      return;
    }
    if (!paragraph?.dataset.markdownInteractDiagram) {
      status('无法确认这段文字对应的源码，请使用“定位源码”。'); return;
    }
    status('正在确认文字来源…');
    if (mermaid) {
      const current = active;
      window.markdownInteractMermaid.map(current.diagram, current.index).then(result => {
        if (active !== current) return;
        if (result.readOnly) {
          const base = Number(paragraph.dataset.mermaidFrom);
          const navigation = { type: 'navigate', line: lineFor(anchor), from: base + result.from, to: base + result.to };
          close();
          const notice = document.createElement('div'); notice.className = 'markdown-interact-label-notice'; notice.setAttribute('role', 'status'); notice.textContent = result.reason;
          document.body.append(notice); setTimeout(() => notice.remove(), 7000);
          send(navigation); return;
        }
        if (result.choices?.length) {
          const label = document.createElement('label'); label.textContent = '修改字段：';
          const choice = document.createElement('select'); choice.setAttribute('aria-label', '选择图中文字字段');
          current.choice = choice; choice.disabled = true;
          result.choices.forEach((value, index) => { const option = document.createElement('option'); option.value = index; option.textContent = value; choice.append(option); });
          label.append(choice); form.prepend(label);
          input.addEventListener('input', () => { choice.disabled = input.value !== current.original; });
          choice.addEventListener('change', async () => {
            choice.disabled = true; input.readOnly = true; current.submit.disabled = true; current.session = null;
            try {
              const target = await window.markdownInteractMermaid.choose(current.diagram, current.index, Number(choice.value));
              if (active === current) send({ type: 'mapMermaidText', request: id, diagram: current.diagram, target });
            } catch (error) { if (active === current) { status(error.message); choice.disabled = false; } }
          });
        }
        send({ type: 'mapMermaidText', request: id, diagram: current.diagram, target: result.target });
      }).catch(error => { if (active === current) status('暂时无法确认文字来源，请使用“定位源码”。\n' + error.message); });
    } else send({ type: 'mapPlantUmlText', request: id, diagram: paragraph.dataset.markdownInteractDiagram, index: [...svg.querySelectorAll('text')].indexOf(anchor) });
  };
  window.markdownInteractReceiveTextEdit = (id, response) => {
    if (!active || active.id !== id) return;
    active.busy = false;
    if (response.error) {
      active.input.readOnly = !active.session;
      active.submit.disabled = !active.session;
      status(response.error); return;
    }
    if (response.committed) { close(); return; }
    active.session = response.session;
    active.original = response.value;
    active.line = response.line;
    active.range = Number.isInteger(response.from) && Number.isInteger(response.to) ? { from: response.from, to: response.to } : {};
    active.input.value = response.value;
    active.input.rows = Math.max(3, Math.min(12, response.value.split('\n').length + 1));
    active.input.readOnly = false; active.submit.disabled = false;
    if (active.choice) active.choice.disabled = false;
    status((active.markdown ? '编辑原始 Markdown，保留所需格式与缩进。\n' : '') + (response.hint ? response.hint + '\n' : '') + 'Enter 换行 · ⌘/Ctrl+Enter 提交 · Esc 取消');
    position(); active.input.focus({ preventScroll: true });
    active.input.setSelectionRange(active.input.value.length, active.input.value.length);
  };
  window.markdownInteractReceiveSourceLocation = (id, response) => {
    if (!pendingNavigation || pendingNavigation.id !== id || active) return;
    const fallback = pendingNavigation.line;
    pendingNavigation = null;
    send(response.error ? { type: 'navigate', line: fallback }
      : { type: 'navigate', line: response.line, from: response.from, to: response.to });
  };
  // Delay editable text navigation so its first click cannot steal focus
  // before the second click. TOC links and preview controls are excluded.
  document.addEventListener('click', event => {
    if (active?.form.contains(event.target)) return;
    pendingNavigation = null;
    clearTimeout(clickTimer);
    if (active) {
      stop(event);
      if (!active.busy && !active.composing && active.input.value === active.original) close();
      return;
    }
    const text = textAt(event);
    if (!text) return;
    stop(event);
    if (event.detail <= 1) clickTimer = setTimeout(() => {
      const link = text.closest('a');
      // The anchor is a whole Markdown fragment; its actual clicked child may
      // be a link nested within that fragment.
      const clickedLink = event.target.closest('a') || link;
      const href = clickedLink?.getAttribute('href');
      if (href?.startsWith('#')) {
        let id = href.slice(1); try { id = decodeURIComponent(id); } catch { /* Keep literal ID. */ }
        document.getElementById(id)?.scrollIntoView();
      }
      else if (href) send({ type: 'link', href: clickedLink.href.baseVal || clickedLink.href });
      else if (diagramFor(text)?.dataset.markdownInteractDiagram) {
        const paragraph = diagramFor(text), svg = text.closest('svg');
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
        pendingNavigation = { id, line: lineFor(text) };
        if (paragraph.classList.contains('markdown-interact-mermaid')) {
          window.markdownInteractMermaid.map(paragraph.dataset.markdownInteractDiagram, labelsFor(svg).indexOf(text)).then(result => {
            if (!pendingNavigation || pendingNavigation.id !== id || active) return;
            if (result.readOnly) {
              const base = Number(paragraph.dataset.mermaidFrom);
              window.markdownInteractReceiveSourceLocation(id, { line: lineFor(text), from: base + result.from, to: base + result.to });
            } else send({ type: 'locateMermaidText', request: id, diagram: paragraph.dataset.markdownInteractDiagram, target: result.target });
          }).catch(error => window.markdownInteractReceiveSourceLocation(id, { error: error.message }));
        } else send({ type: 'locatePlantUmlText', request: id, diagram: paragraph.dataset.markdownInteractDiagram,
          index: [...svg.querySelectorAll('text')].indexOf(text) });
      }
      else if (text.matches('td, th') && text.dataset.markdownInteractMarkdown) {
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
        pendingNavigation = { id, line: lineFor(text) };
        send({ type: 'locateMarkdownText', request: id, block: text.dataset.markdownInteractMarkdown });
      }
      else send({ type: 'navigate', line: lineFor(text) });
    }, 500);
  }, true);
  document.addEventListener('dblclick', event => {
    if (active?.form.contains(event.target)) return;
    pendingNavigation = null;
    clearTimeout(clickTimer);
    const text = textAt(event);
    if (!text) return;
    stop(event); begin(text);
  }, true);
  addEventListener('resize', position);
  addEventListener('scroll', position, true);
};
