/* Reading and writing map files for the Mind Map tool. */
const Files = (() => {
  const kindOf = kindNamed;

  function outline(map) {
    let s = '';
    walk(map.root, (n, p, d) => {
      const text = n.t.replace(/\n/g, ' '), kind = n.k === 'topic' ? '' : `[${MM.kinds[n.k][0]}] `, pad = '  '.repeat(Math.max(0, d - 1));
      s += d ? `${pad}- ${kind}${text}${n.src ? ` (${n.src})` : ''}${n.url ? ` ${n.url}` : ''}\n` : `# ${text}\n\n`;
      if (map.type === 'flow') map.rel.filter(r => r.a === n.id).forEach(r => { const to = map.root.ch.find(x => x.id === r.b); if (to) s += `${pad}  > Next${r.t ? ` (${r.t})` : ''}: ${to.t.replace(/\n/g, ' ')}\n`; });
      if (n.chart) s += n.chart.rows.map(x => `${pad}  - ${x[0]}: ${x[1]}\n`).join('');
      if (n.note) s += `${pad}  > ${n.note.replace(/\n/g, ' ')}\n`;
    });
    return s;
  }

  function freemind(map) {
    const f = n => `<node ID="${esc(n.id)}" TEXT="${esc(n.t)}"${n.c ? ' FOLDED="true"' : ''}${n.side ? ` POSITION="${n.side > 0 ? 'right' : 'left'}"` : ''}${n.url ? ` LINK="${esc(n.url)}"` : ''}${n.col ? ` BACKGROUND_COLOR="${MM.colors[n.col][0]}"` : ''}>`
      + (n.k !== 'topic' ? `<attribute NAME="kind" VALUE="${n.k}"/>` : '') + (n.src ? `<attribute NAME="source" VALUE="${esc(n.src)}"/>` : '')
      + (n.note ? `<richcontent TYPE="NOTE"><html><head/><body>${n.note.split('\n').map(l => `<p>${esc(l)}</p>`).join('')}</body></html></richcontent>` : '')
      + map.rel.filter(r => r.a === n.id).map(r => `<arrowlink DESTINATION="${esc(r.b)}"${r.t ? ` MIDDLE_LABEL="${esc(r.t)}"` : ''}/>`).join('')
      + n.ch.map(f).join('') + '</node>';
    return `<map version="1.0.1">${f(map.root)}</map>`;
  }

  // FreeMind, Freeplane, OPML and WiseMapping's own XML.
  function fromXml(text, title) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    if (doc.querySelector('parsererror')) throw new Error('bad xml');
    const kids = (e, tag) => [...e.children].filter(c => c.tagName.toLowerCase() === tag);
    const words = c => !c ? '' : [...c.querySelectorAll('p')].map(p => p.textContent.trim()).join('\n').trim() || c.textContent.trim();
    const isNode = c => /^(node|outline|topic)$/i.test(c.tagName), rel = [];
    const f = e => {
      const at = name => kids(e, 'attribute').find(a => a.getAttribute('NAME') === name)?.getAttribute('VALUE') || '';
      const rich = kids(e, 'richcontent'), a = k => e.getAttribute(k);
      const n = node(a('TEXT') ?? a('text') ?? (kids(e, 'text')[0]?.textContent || words(rich.find(c => c.getAttribute('TYPE') === 'NODE'))), at('kind') || 'topic', [], {
        src: at('source'), note: words(rich.find(c => c.getAttribute('TYPE') === 'NOTE')) || kids(e, 'note')[0]?.textContent.trim() || a('_note') || '',
        url: a('LINK') || kids(e, 'link')[0]?.getAttribute('url') || '', side: a('POSITION') === 'left' ? -1 : a('POSITION') === 'right' ? 1 : 0, c: a('FOLDED') === 'true' ? 1 : 0,
      });
      n.id = a('ID') || a('id') || n.id;
      kids(e, 'arrowlink').forEach(l => rel.push({ a: n.id, b: l.getAttribute('DESTINATION'), t: l.getAttribute('MIDDLE_LABEL') || '' }));
      n.ch = [...e.children].filter(isNode).map(f);
      return n;
    };
    const base = doc.querySelector('body') || doc.documentElement, top = [...base.children].filter(isNode).map(f);
    kids(doc.documentElement, 'relationship').forEach(r => rel.push({ a: r.getAttribute('srcTopicId'), b: r.getAttribute('destTopicId') }));
    if (!top.length) throw new Error('empty');
    return { title, rel, root: top.length === 1 ? top[0] : node(title, 'topic', top) };
  }

  function fromList(text, title) {
    const stack = [], top = [];
    let heading = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const h = line.match(/^(#+)\s+(.*)/), quote = line.match(/^\s*>\s*(.*)/);
      if (quote && stack.length) { const n = stack.at(-1).n; n.note = (n.note ? n.note + '\n' : '') + quote[1]; continue; }
      const depth = h ? h[1].length : heading + 1 + line.match(/^\s*/)[0].replace(/\t/g, '    ').length;
      if (h) heading = depth;
      let t = h ? h[2] : line.trim().replace(/^([-*+•]|\d+[.)])\s+/, ''), k = 'topic';
      const m = t.match(/^\[([^\]]+)\]\s*(.*)/);
      if (m && kindOf(m[1])) { k = kindOf(m[1]); t = m[2]; }
      const n = node(t, k);
      while (stack.length && stack.at(-1).depth >= depth) stack.pop();
      (stack.length ? stack.at(-1).n.ch : top).push(n);
      stack.push({ depth, n });
    }
    if (!top.length) throw new Error('empty');
    return { title: top.length === 1 ? top[0].t.slice(0, 120) : title, root: top.length === 1 ? top[0] : node(title, 'topic', top) };
  }

  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
  async function fromXmind(file, title) {
    if (!self.JSZip) await script('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
    const zip = await JSZip.loadAsync(file);
    if (zip.file('content.json')) {
      const f = t => { const n = node(t.title || '', 'topic', (t.children?.attached || []).map(f), { note: t.notes?.plain?.content || '', url: t.href || '', c: t.branch === 'folded' ? 1 : 0 }); n.id = t.id || n.id; return n; };
      const sheet = JSON.parse(await zip.file('content.json').async('string'))[0];
      return { title: sheet.rootTopic.title || title, root: f(sheet.rootTopic), rel: (sheet.relationships || []).map(r => ({ a: r.end1Id, b: r.end2Id, t: r.title })) };
    }
    const doc = new DOMParser().parseFromString(await zip.file('content.xml').async('string'), 'text/xml');
    const kid = (e, tag) => [...e.children].find(c => c.localName === tag);
    const f = e => {
      const lists = kid(e, 'children'), attached = lists && ([...lists.children].find(c => c.getAttribute('type') === 'attached') || kid(lists, 'topics'));
      return node(kid(e, 'title')?.textContent || '', 'topic', attached ? [...attached.children].filter(c => c.localName === 'topic').map(f) : [], { note: kid(e, 'notes')?.textContent.trim() || '' });
    };
    const root = f(doc.querySelector('sheet > topic'));
    return { title: root.t || title, root };
  }

  async function parse(input, name) {
    const title = name.replace(/\.\w+$/, '') || 'Imported map';
    if (typeof input !== 'string') {
      if (/\.xmind$/i.test(name)) return cleanMap(await fromXmind(input, title));
      input = await input.text();
    }
    const text = input.replace(/^\ufeff/, '');
    if (/^\s*\{/.test(text)) return cleanMap(JSON.parse(text));
    return cleanMap(/^\s*</.test(text) ? fromXml(text, title) : fromList(text, title));
  }

  function download(name, data, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
    a.download = name.replace(/[\\/:*?"<>|\n]+/g, ' ').trim();
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /* One step per line, or "From -> To: label" lines. A name ending in ? becomes a decision. */
  function fromSteps(text) {
    const boxes = [], arrows = [], seen = new Map(), at = t => { t = t.trim(); if (!seen.has(t)) { seen.set(t, boxes.length); boxes.push([/[?؟]$/.test(t) ? 'decision' : 'step', t]); } return seen.get(t); };
    const lines = text.split(/\r?\n/).map(l => l.trim().replace(/^([-*+•]|\d+[.)])\s+/, '')).filter(Boolean), drawn = lines.some(l => /->|→|⇒/.test(l)); let last = -1;
    for (const l of lines) {
      if (!drawn) { boxes.push([/[?؟]$/.test(l) ? 'decision' : 'step', l]); if (last >= 0) arrows.push([last, boxes.length - 1]); last = boxes.length - 1; continue; }
      const m = l.match(/^(.*(?:->|→|⇒)[^:]*?)(?::\s*(.*))?$/); if (!m) { at(l); continue; }
      const names = m[1].split(/->|→|⇒/).filter(x => x.trim()).map(at); names.slice(1).forEach((b, i) => { if (names[i] !== b) arrows.push([names[i], b, i === names.length - 2 ? m[2] || '' : '']); });
    }
    if (!boxes.length) return null;
    const into = new Set(arrows.map(a => a[1])), out = new Set(arrows.map(a => a[0])); boxes.forEach((b, i) => { if (b[0] === 'step' && boxes.length > 1 && (!into.has(i) || !out.has(i))) b[0] = 'start'; });
    return stepsToFlow('Untitled workflow', boxes, arrows);
  }

  return { outline, fromSteps, freemind, parse, download };
})();
