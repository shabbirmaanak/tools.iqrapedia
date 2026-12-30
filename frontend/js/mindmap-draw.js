/* Geometry and pictures shared by the editor and the template gallery: where a
   mind map's boxes go, the lines between them, charts, and small previews. */
const Draw = (() => {
  const TINTS = ['#b03a2e', '#c2650c', '#94700a', '#2e7d46', '#13766e', '#1d4d90', '#6b46a8', '#ad3570'];
  // Outlines in a 100 by 100 box, stretched to fit the words.
  const SHAPES = { diamond: 'M50 1L99 50L50 99L1 50Z', slant: 'M13 1H99L87 99H1Z', round: 'M50 1A49 49 0 1 1 49.9 1Z', page: 'M1 1H99V86Q75 74 50 87T1 90Z', store: 'M1 12Q50 -9 99 12V88Q50 109 1 88ZM1 12Q50 33 99 12' };
  const sideOf = (map, c) => map.dir === 'right' ? 1 : map.dir === 'left' ? -1 : c.side || 1;

  /* First branches along a line, each with its own branches hanging below it. */
  function timeline(map, size, closed, pos) {
    const back = isRtl(map.root.t) ? -1 : 1, put = (n, x, y, w, h) => pos.set(n.id, { x: back > 0 ? x : -x - w, y, w, h, s: 0, tl: 1 }), [rw, rh] = size(map.root); let x = rw / 2 + 56; put(map.root, -rw / 2, -rh / 2, rw, rh);
    for (const c of map.root.ch) {
      const [w, h] = size(c); let wide = w, y = h / 2 + 34; put(c, x, -h / 2, w, h);
      const hang = (n, inset) => { if (!closed(n)) for (const k of n.ch) { const [kw, kh] = size(k); put(k, x + inset, y, kw, kh); wide = Math.max(wide, inset + kw); y += kh + (k.ch.length ? 34 : 12); hang(k, inset + 34); } }; hang(c, 34);
      x += wide + 46;
    }
  }

  /* id -> {x, y, w, h, s: side}. size(node) gives [w, h]. */
  function tree(map, size, closed = () => false) {
    const pos = new Map(), kids = n => closed(n) ? [] : n.ch, spread = new Map();
    if (map.dir === 'timeline') { timeline(map, size, closed, pos); return pos; }
    const [rw, rh] = size(map.root), down = map.dir === 'down', gap = down ? 20 : 14, sum = list => list.reduce((s, c) => s + spread.get(c), 0) + Math.max(0, list.length - 1) * gap;
    const measure = n => { kids(n).forEach(measure); spread.set(n, Math.max(size(n)[down ? 0 : 1], sum(kids(n)))); };
    measure(map.root);
    if (down) {
      const back = isRtl(map.root.t) ? -1 : 1;
      const place = (n, cx, y) => { const [w, h] = size(n), list = kids(n); pos.set(n.id, { x: cx - w / 2, y, w, h, s: 0 }); let x = cx - back * sum(list) / 2; for (const c of list) { place(c, x + back * spread.get(c) / 2, y + h + 56); x += back * (spread.get(c) + gap); } };
      place(map.root, 0, -rh / 2);
    } else {
      const stack = (list, x, cy, s) => { let y = cy - sum(list) / 2; for (const c of list) { place(c, x, y + spread.get(c) / 2, s); y += spread.get(c) + gap; } };
      const place = (n, x, cy, s) => { const [w, h] = size(n); pos.set(n.id, { x: s > 0 ? x : x - w, y: cy - h / 2, w, h, s }); stack(kids(n), s > 0 ? x + w + 52 : x - w - 52, cy, s); };
      pos.set(map.root.id, { x: -rw / 2, y: -rh / 2, w: rw, h: rh, s: 1 });
      for (const s of [1, -1]) stack(kids(map.root).filter(c => sideOf(map, c) === s), s * (rw / 2 + 64), 0, s);
    }
    return pos;
  }

  function hanging(a, b, before) {
    const back = b.x + b.w / 2 < 0 ? -1 : 1;
    if (before) return back > 0 ? `M${before.x + before.w} 0H${b.x}` : `M${before.x} 0H${b.x + b.w}`;
    const x = back > 0 ? a.x + 16 : a.x + a.w - 16; return `M${x} ${a.y + a.h}V${b.y + b.h / 2}H${back > 0 ? b.x : b.x + b.w}`;
  }
  /* The line from a box to its branch number i. */
  function branch(map, pos, n, i) {
    const a = pos.get(n.id), b = pos.get(n.ch[i].id), root = n === map.root, line = map.line;
    if (a.tl) return hanging(a, b, root && (i ? pos.get(n.ch[i - 1].id) : a));
    let x1, y1, x2, y2;
    if (!b.s) { x1 = a.x + a.w / 2; y1 = a.y + a.h; x2 = b.x + b.w / 2; y2 = b.y; const m = (y1 + y2) / 2; return line === 'straight' ? `M${x1} ${y1}L${x2} ${y2}` : line === 'elbow' ? `M${x1} ${y1}V${m}H${x2}V${y2}` : `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`; }
    x1 = b.s > 0 ? a.x + a.w : a.x; y1 = a.y + a.h / 2; x2 = b.s > 0 ? b.x : b.x + b.w; y2 = b.y + b.h / 2;
    const m = (x1 + x2) / 2, from = root ? a.x + a.w / 2 : x1;
    return line === 'straight' ? `M${from} ${y1}L${x2} ${y2}` : line === 'elbow' ? `M${from} ${y1}H${m}V${y2}H${x2}` : `M${from} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`;
  }
  /* A connection leaves each box on the side facing the other, and bows a little. */
  function joinLine(a, b) {
    // Boxes stacked on each other are joined around their side, or the line would be hidden between them.
    if (a.s && Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x)) { const s = a.s, out = r => [s > 0 ? r.x + r.w + 5 : r.x - 5, r.y + r.h * .8], p = out(a), q = out(b); return [p, q, [s > 0 ? Math.max(p[0], q[0]) + 90 : Math.min(p[0], q[0]) - 90, (p[1] + q[1]) / 2]]; }
    const mid = r => [r.x + r.w / 2, r.y + r.h / 2], [ax, ay] = mid(a), [bx, by] = mid(b), dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    const c = [(ax + bx) / 2 - dy / len * Math.min(90, len / 4), (ay + by) / 2 + dx / len * Math.min(90, len / 4)];
    const edge = (r, [cx, cy]) => { const X = c[0] - cx, Y = c[1] - cy, k = Math.min(X ? (r.w / 2 + 5) / Math.abs(X) : 9, Y ? (r.h / 2 + 5) / Math.abs(Y) : 9, 1); return [cx + X * k, cy + Y * k]; };
    return [edge(a, [ax, ay]), edge(b, [bx, by]), c];
  }

  /* ---------- charts: {type: bar|line|pie, rows: [[label, number]]}, drawn as a picture ---------- */
  const INK = '#161C21', SOFT = '#434750', GRID = '#dde3ea', MAIN = '#1D4D90';
  const SLICES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#7a828c'];   // the last is only for "Other"
  const say = v => (Math.abs(v) >= 1e6 ? +(v / 1e6).toFixed(1) + 'M' : v.toLocaleString('en', { maximumFractionDigits: 2 }));
  const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
  const word = (x, y, s, at = 'start', fill = SOFT, more = '') => `<text x="${x}" y="${y}" text-anchor="${at}" fill="${fill}" ${more}>${esc(s)}</text>`;
  function steps(low, high) { const span = high - low || 1, raw = span / 4, unit = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * unit).find(k => k >= raw), list = []; for (let v = Math.floor(low / step) * step; v < high + step * .999; v += step) list.push(+v.toFixed(10)); return list; }
  function chart({ type, rows }) {
    const W = 340; let H, s = '';
    if (type === 'pie') {
      const all = rows.filter(r => r[1] > 0), list = all.length > 6 ? [...all.slice(0, 5), ['Other', all.slice(5).reduce((a, r) => a + r[1], 0)]] : all, total = list.reduce((a, r) => a + r[1], 0) || 1; let at = -Math.PI / 2; H = Math.max(150, list.length * 26 + 20);
      const cy = H / 2, color = i => i === 5 ? SLICES[5] : SLICES[i], pt = (r, a) => `${(76 + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
      list.forEach(([label, v], i) => {
        const to = at + v / total * Math.PI * 2, big = to - at > Math.PI ? 1 : 0;
        s += list.length === 1 ? `<circle cx="76" cy="${cy}" r="52" fill="none" stroke="${color(0)}" stroke-width="32"/>` : `<path d="M${pt(68, at)}A68 68 0 ${big} 1 ${pt(68, to)}L${pt(36, to)}A36 36 0 ${big} 0 ${pt(36, at)}Z" fill="${color(i)}" stroke="#fff" stroke-width="2"/>`; at = to;
        const y = cy + (i - (list.length - 1) / 2) * 26; s += `<rect x="162" y="${y - 6}" width="12" height="12" rx="3" fill="${color(i)}"/>` + word(182, y + 5, cut(label, 13), 'start', INK) + word(W - 4, y + 5, Math.round(v / total * 100) + '%', 'end');
      });
    } else if (type === 'line') {
      H = 200; const v = rows.map(r => r[1]), ticks = steps(Math.min(0, ...v), Math.max(...v, 0) || 1), lo = ticks[0], hi = ticks.at(-1), left = 14 + Math.max(...ticks.map(t => say(t).length)) * 7.5, y = k => 168 - (k - lo) / (hi - lo) * 146, x = i => rows.length < 2 ? (left + W) / 2 : left + 8 + i * (W - left - 34) / (rows.length - 1);
      ticks.forEach(t => { s += `<path d="M${left} ${y(t)}H${W - 6}" stroke="${GRID}"/>` + word(left - 6, y(t) + 4, say(t), 'end'); });
      s += `<path d="M${rows.map((r, i) => `${x(i)} ${y(r[1])}`).join('L')}" fill="none" stroke="${MAIN}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      const every = Math.ceil(rows.length / 5); rows.forEach((r, i) => { s += `<circle cx="${x(i)}" cy="${y(r[1])}" r="4.5" fill="${MAIN}" stroke="#fff" stroke-width="2"/>`; if (i % every === 0) s += word(x(i), 190, cut(r[0], Math.max(4, Math.floor(46 / Math.min(5, rows.length)))), 'middle'); });
      const i = rows.length - 1; if (i >= 0) s += word(Math.min(x(i), W - 12), y(v[i]) - 10, say(v[i]), 'middle', INK, 'font-weight="700"');
    } else {
      H = rows.length * 32 + 12; const label = Math.min(130, 14 + Math.max(...rows.map(r => Math.min(16, r[0].length))) * 7.6), v = rows.map(r => r[1]), hi = Math.max(0, ...v), lo = Math.min(0, ...v), room = W - label - 58, wide = k => k / (hi - lo || 1) * room, zero = label + 4 - wide(lo);
      s += `<path d="M${zero} 4V${H - 4}" stroke="${GRID}"/>`;
      rows.forEach(([name, k], i) => { const y = i * 32 + 12, w = Math.max(1, wide(Math.abs(k))), r = Math.min(4, w); s += word(label - 4, y + 14, cut(name, 16), 'end', INK) + (k >= 0 ? `<path d="M${zero} ${y}h${w - r}q${r} 0 ${r} ${r}v${20 - 2 * r}q0 ${r} ${-r} ${r}h${-(w - r)}Z" fill="${MAIN}"/>` : `<path d="M${zero} ${y}h${-(w - r)}q${-r} 0 ${-r} ${r}v${20 - 2 * r}q0 ${r} ${r} ${r}h${w - r}Z" fill="${MAIN}"/>`) + word(zero + (k >= 0 ? w : 0) + 6, y + 15, say(k)); });
    }
    return { w: W, h: H, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="PT Sans, Arial, sans-serif" font-size="14"><rect width="${W}" height="${H}" fill="#fff"/>${s}</svg>` };
  }
  const picture = n => n.img || (n.chart ? 'data:image/svg+xml,' + encodeURIComponent(chart(n.chart).svg) : '');

  /* ---------- small previews, drawn without opening the map ---------- */
  const pen = document.createElement('canvas').getContext('2d');
  const KIND = { hadith: ['#f6e8e2', '#7c2d3c'], qawl: ['#e6eefb', '#1d4d90'], dua: ['#fdedee', '#cf606c'] };
  function thumb(map) {
    const flow = map.type === 'flow', look = new Map(), rootColor = new Map();
    walk(map.root, (n, p, d) => {
      if (flow && !d) return; const level = flow ? 2 : Math.min(d, 2), px = ({ s: 14, l: 22, x: 30 })[n.sz] || [26, 18, 16][level], bold = level < 2, line = px * 1.4, area = n.sh === 'zone';
      pen.font = `${bold || area ? 700 : 400} ${px}px "PT Sans", Amiri, sans-serif`; const lines = [], widest = area ? n.w - 30 : 270;
      for (const part of n.t.slice(0, 220).split('\n')) { let l = ''; for (const w of part.split(' ')) { const next = l ? l + ' ' + w : w; if (l && pen.measureText(next).width > widest) { lines.push(l); l = w; } else l = next; } lines.push(l); }
      const text = Math.max(24, ...lines.map(l => pen.measureText(l).width)), under = !['topic', 'amal'].includes(n.k), art = n.chart ? chart(n.chart) : n.img ? { w: 180, h: 120 } : null, icons = n.ic?.length ? 24 : 0;
      const [px2, py] = area ? [15, 8] : level === 0 ? [27, 15] : ({ diamond: [47, 27], slant: [41, 11], round: [30, 28], page: [19, 17], store: [21, 22], pill: [21, 8] })[n.sh] || [14, 8], extra = n.k === 'amal' ? 26 : 0;
      look.set(n.id, { n, level, px, bold, line, lines, art, icons, extra, under, py, w: area ? n.w : Math.max(flow ? 90 : 0, art ? art.w + 28 : 0, text + px2 * 2 + extra), h: area ? n.h : lines.length * line + py * 2 + (under ? 18 : 0) + icons + (art ? art.h + 6 : 0) });
      if (d === 1 && map.theme === 'colorful') rootColor.set(n.id, TINTS[map.root.ch.indexOf(n) % TINTS.length]); else if (rootColor.has(p?.id)) rootColor.set(n.id, rootColor.get(p.id));
    });
    const size = n => { const l = look.get(n.id); return [l.w, l.h]; }; let pos, lines = '', tags = '', back = '', front = ''; const edge = [1e9, 1e9, -1e9, -1e9], add = (x, y) => { edge[0] = Math.min(edge[0], x); edge[1] = Math.min(edge[1], y); edge[2] = Math.max(edge[2], x); edge[3] = Math.max(edge[3], y); };
    const tag = (t, [x, y]) => { if (!t) return; pen.font = '13px "PT Sans"'; const w = pen.measureText(t).width + 20; add(x - w / 2, y); add(x + w / 2, y); tags += `<rect x="${x - w / 2}" y="${y - 13}" width="${w}" height="26" rx="13" style="fill:var(--card);stroke:var(--acc)" stroke-width="1.5"/><text x="${x}" y="${y + 4.5}" font-size="13" text-anchor="middle" style="fill:var(--ink)">${esc(t)}</text>`; };
    const tip = (end, angle, color) => { const at = s => `${end[0] - 12 * Math.cos(angle + s)} ${end[1] - 12 * Math.sin(angle + s)}`; return `<path d="M${end}L${at(.42)}L${at(-.42)}Z" style="fill:${color}"/>`; };
    if (flow) {
      const boxes = map.root.ch.filter(n => n.sh !== 'zone'); if (map.root.ch.some(n => n.x === undefined)) Flow.tidy({ ...map, root: { ...map.root, ch: boxes } }, i => size(look.get(i).n));
      pos = new Map(map.root.ch.map(n => { const [w, h] = size(n); return [n.id, { x: (n.x || 0) - w / 2, y: (n.y || 0) - h / 2, w, h }]; })); const all = boxes.map(n => pos.get(n.id));
      for (const r of map.rel) { const g = Flow.route(pos.get(r.a), pos.get(r.b), { dir: map.dir, line: map.line, decision: look.get(r.a).n.sh === 'diamond', all }); g.points.forEach(p => add(...p)); lines += `<path d="${g.d}" style="stroke:var(--line)" stroke-width="2.5" fill="none"/>` + tip(g.end, g.angle, 'var(--line)'); tag(r.t, g.mid); }
    } else {
      pos = tree(map, size, n => n.c);
      walk(map.root, n => { if (pos.has(n.id) && !n.c) n.ch.forEach((c, i) => { lines += `<path d="${branch(map, pos, n, i)}" style="stroke:${rootColor.get(c.id) || 'var(--line)'}" stroke-width="2.5" fill="none"/>`; }); });
      for (const r of map.rel) { const a = pos.get(r.a), b = pos.get(r.b); if (!a || !b) continue; const [p, q, c] = joinLine(a, b); lines += `<path d="M${p}Q${c} ${q}" style="stroke:var(--acc)" stroke-width="2.5" stroke-dasharray="7 5" fill="none"/>` + tip(q, Math.atan2(q[1] - c[1], q[0] - c[0]), 'var(--acc)'); tag(r.t, [(p[0] + 2 * c[0] + q[0]) / 4, (p[1] + 2 * c[1] + q[1]) / 4]); }
    }
    for (const [i, p] of pos) {
      const l = look.get(i), { n, level } = l, c = MM.colors[n.col], tint = rootColor.get(i), area = n.sh === 'zone', solid = level === 0 || level === 1 && n.k === 'topic'; add(p.x, p.y); add(p.x + p.w, p.y + p.h);
      const fill = c ? c[0] : KIND[n.k]?.[0] || (area ? 'color-mix(in srgb, var(--main) 7%, var(--bg))' : level === 0 ? 'var(--main)' : solid ? tint || 'var(--deep)' : 'var(--card)'), rim = c ? c[1] : area ? 'var(--line)' : level === 0 || n.k === 'ayah' || n.k === 'amal' ? 'var(--acc)' : KIND[n.k]?.[1] || (solid ? tint || 'var(--deep)' : tint || 'var(--main)'), ink = c ? c[2] : solid ? '#fff' : KIND[n.k] ? INK : 'var(--ink)';
      const r = area ? (n.rd ? Math.min(p.w, p.h) / 2 : 12) : n.sh === 'pill' ? p.h / 2 : level === 0 ? 18 : n.sh === 'box' ? 0 : 9, style = `style="fill:${fill};stroke:${rim}"`, dash = area || n.k === 'question' ? ' stroke-dasharray="7 5"' : '', thick = level === 0 ? 3 : 1.8;
      let s = SHAPES[n.sh] ? `<path d="${SHAPES[n.sh]}" transform="translate(${p.x} ${p.y}) scale(${p.w / 100} ${p.h / 100})" vector-effect="non-scaling-stroke" ${style} stroke-width="1.2"/>` : n.sh === 'none' ? '' : `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${r}" ${style} stroke-width="${thick}"${dash}${n.rd ? ' fill-opacity=".62"' : ''}/>`;
      if (n.k === 'amal') s += `<rect x="${p.x + 13}" y="${p.y + 11}" width="15" height="15" rx="3" fill="${n.done ? 'var(--acc)' : 'none'}" style="stroke:var(--acc)" stroke-width="2"/>`;
      let y = p.y + l.py; if (l.icons) { s += `<text x="${p.x + p.w / 2}" y="${y + 19}" text-anchor="middle" font-size="20" font-family="Material Symbols Outlined" style="fill:${ink}">${n.ic.join(' ')}</text>`; y += 24; }
      if (l.art) { s += n.chart ? `<g transform="translate(${p.x + 14} ${y})">${l.art.svg}</g>` : `<image href="${n.img}" x="${p.x + (p.w - l.art.w) / 2}" y="${y}" width="${l.art.w}" height="${l.art.h}"/>`; y += l.art.h + 6; }
      if (n.rd) y += 26; const start = area && !n.rd, x = start ? p.x + 15 : p.x + (p.w + l.extra) / 2; l.lines.forEach((t, k) => { s += `<text x="${x}" y="${y + (k + .74) * l.line}" text-anchor="${start ? 'start' : 'middle'}" font-size="${l.px}" font-weight="${l.bold || area ? 700 : 400}" style="fill:${area && !c ? 'var(--soft)' : ink}">${esc(t)}</text>`; });
      if (l.under) s += `<text x="${x}" y="${y + l.lines.length * l.line + 12}" text-anchor="middle" font-size="13" style="fill:${ink}">${MM.kinds[n.k][0]}</text>`;
      if (area) back += s; else front += s;
    }
    if (!pos.size) add(0, 0), add(200, 120); const pad = 26;
    return `<svg viewBox="${edge[0] - pad} ${edge[1] - pad} ${edge[2] - edge[0] + pad * 2} ${edge[3] - edge[1] + pad * 2}" font-family="PT Sans, Amiri, sans-serif" aria-hidden="true">${back}${lines}${front}${tags}</svg>`;
  }
  return { TINTS, SHAPES, tree, branch, joinLine, chart, picture, thumb, sideOf };
})();
