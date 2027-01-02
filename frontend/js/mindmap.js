/* Mind Map tool: drawing, editing, dialogs. Lists are in mindmap-data.js, saving in
   mindmap-store.js, file formats in mindmap-files.js, workflow geometry in
   mindmap-flow.js, flashcards and quiz in mindmap-learn.js. */
(() => {
const view = $('view'), world = $('world'), dlg = $('dlg');
const touch = matchMedia('(pointer: coarse)').matches;
let map, id = null, role = 'owner', sel;            // open map, its saved id, what this person may do, selected node id
let vx = 0, vy = 0, vz = 1;                         // camera
let undo = [], redo = [], editing = null, joining = null;
let mode = '', shown = null, covered = null, latest = '';   // '' | 'play' | 'recall', and what those have on screen
const els = new Map(); let pos = new Map();
const pref = Store.read('mm:pref', {}), savePref = () => Store.write('mm:pref', pref);
// Counts only (a template id and a count of 1), never a map's actual content -
// same fixed pattern as frontend/js/abjad.js's logUsage. Best-effort: a
// logging failure must never interrupt the tool itself, so this is fire-and-forget.
function logUsage(unitLabel) {
  fetch('/api/internal/log-usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: 'mindmap', units: 1, unit_label: unitLabel }) }).catch(() => {});
}
const canEdit = () => role !== 'viewer' && !mode;
const isFlow = () => map.type === 'flow';
const closed = n => n.c && !shown;                  // a display opens every branch
const icon = name => `<i class="ms" aria-hidden="true">${name}</i>`;
// A reference such as 1:1-2 after an Arabic name would otherwise show its numbers backwards.
const srcShow = s => String(s || '').replace(/\d[\d:–-]*\d/g, '\u2066$&\u2069');
const say = m => { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(say.t); say.t = setTimeout(() => $('toast').hidden = true, 3800); };
const find = i => { let r = null; walk(map.root, (n, p, d) => { if (n.id === i) r = { n, p, d }; }); return r; };
const cur = () => find(sel) || (sel = isFlow() && map.root.ch.length ? map.root.ch[0].id : map.root.id, find(sel));
const freshIds = n => ({ ...JSON.parse(JSON.stringify(n)), id: uid(), ch: n.ch.map(freshIds) });

/* ---------- opening and changing ---------- */
function use(data, mapId, mapRole) {
  stop(); if (mode) leave(); map = cleanMap(data); id = mapId; role = mapRole || 'owner'; undo = []; redo = []; sel = ''; cur();
  joinEnd(); els.forEach(e => e.remove()); els.clear();
  if (id) Store.write('mm:last', id);
  address(); show();
  if (isFlow() && map.root.ch.some(n => n.x === undefined)) { tidy(); layout(); }
  fit();
}
const address = () => !Home.open && history.replaceState({ ed: 1 }, '', location.pathname + (id ? '?m=' + id + (embed ? '&embed=1' : '') : ''));
const save = () => { if (canEdit()) { const was = id; id = Store.save(id, map); Store.write('mm:last', id); state(); if (was !== id) address(); } };
function change(f) {
  if (mode) return;
  if (!canEdit()) return say('You are viewing this map. Make your own copy to change it.');
  undo.push(JSON.stringify(map)); if (undo.length > 100) undo.shift(); redo = [];
  f(); prune(); show(); save();
}
const prune = () => { const ids = new Set(); walk(map.root, n => ids.add(n.id)); map.rel = map.rel.filter(r => ids.has(r.a) && ids.has(r.b)); };
function rewind(from, to) { stop(); if (!from.length || !canEdit()) return; to.push(JSON.stringify(map)); map = JSON.parse(from.pop()); cur(); show(); save(); }
async function openMap(mapId, edit) {
  try { const got = await Store.open(mapId, edit); use(got.data, mapId, got.role); if (got.offline) say('No internet. This is the copy kept in this browser.'); return true; }
  catch (e) { home(); say(e.message); return false; }
}
function begin(m) { try { enter(); use(m, null, 'owner'); save(); address(); } catch { home(); say('Could not open that map. Please try again.'); } }
/* The front page and the editor share one page, so the phone's Back button goes from a map to the front page. */
const enter = () => { if (Home.open) { history.pushState({ ed: 1 }, '', location.pathname); Home.hide(); } };
function home() { stop(); if (mode) leave(); if (dlg.open) dlg.close(); if (!$('show').hidden) presentEnd(); Store.flush(); if (history.state?.ed) history.pushState(null, '', location.pathname); document.title = pageTitle; Home.show(sample(), !!id); }
const pageTitle = document.title;

const boxSize = i => { const e = els.get(i); return e ? [e.offsetWidth, e.offsetHeight] : [140, 44]; };
/* Areas are backgrounds: the boxes are arranged, then each area is drawn again around the boxes it held. */
function tidy() {
  const boxes = map.root.ch.filter(n => n.sh !== 'zone'), held = map.root.ch.filter(n => n.sh === 'zone').map(z => [z, boxes.filter(n => n.x !== undefined && Math.abs(n.x - z.x) < z.w / 2 && Math.abs(n.y - z.y) < z.h / 2)]);
  if (held.length && !map.rel.length) {
    // A board: line up the boxes inside each area and leave the areas where they are.
    for (const [z, inside] of held) if (!z.rd) { let y = z.y - z.h / 2 + 62; for (const n of inside.sort((a, b) => a.y - b.y)) { const h = boxSize(n.id)[1]; n.x = z.x; n.y = Math.round(y + h / 2); y += h + 16; } z.h = Math.max(z.h, y - (z.y - z.h / 2) + 10); }
    return;
  }
  Flow.tidy({ ...map, root: { ...map.root, ch: boxes } }, boxSize);
  const edge = (list, k, side, s) => Math[s > 0 ? 'max' : 'min'](...list.map(n => n[k] + s * boxSize(n.id)[side] / 2)); let foot = boxes.length ? edge(boxes, 'y', 1, 1) + 40 : 0;
  for (const [z, inside] of held) {
    if (inside.length) { const l = edge(inside, 'x', 0, -1) - 30, r = edge(inside, 'x', 0, 1) + 30, t = edge(inside, 'y', 1, -1) - 56, b = edge(inside, 'y', 1, 1) + 30; Object.assign(z, { w: r - l, h: b - t, x: (l + r) / 2, y: (t + b) / 2 }); }
    else { z.x = 0; z.y = foot + z.h / 2; foot += z.h + 30; }
  }
}

/* ---------- drawing ---------- */
const sideOf = c => Draw.sideOf(map, c);
function show() {
  view.className = `th ${map.theme}${joining ? ' join' : ''}${isFlow() ? ' flow' : ''}`; document.body.dataset.mode = mode;
  view.style.setProperty('--ar', MM.fonts[map.font][1]);
  let missing = 0; const live = new Set();
  walk(map.root, n => { if (MM.needSource.includes(n.k) && !n.src) missing++; });
  tints.clear();
  (function draw(n, d, tint = '') {
    if (isFlow() && !d) return n.ch.forEach(x => draw(x, 2));
    if (map.theme === 'colorful' && d === 1) tint = TINTS[map.root.ch.indexOf(n) % TINTS.length];
    if (tint) tints.set(n.id, tint);
    live.add(n.id);
    let e = els.get(n.id);
    if (!e) {
      e = document.createElement('div'); e.dataset.id = n.id;
      e.innerHTML = '<div class="m"></div><img class="p" alt="" draggable="false" hidden><div class="t" dir="auto"></div><span class="s"></span><svg class="sv" preserveAspectRatio="none" viewBox="0 0 100 100"><path/></svg><i class="rz" title="Change size"></i>';
      world.append(e); els.set(n.id, e);
    }
    const [marks, pic, text, under, svg] = e.children, right = isRtl(n.t), need = MM.needSource.includes(n.k) && !n.src;
    e.className = ['n', n.k, 'd' + Math.min(d, 2), n.sz && 'sz-' + n.sz, n.sh && 'sh-' + n.sh, n.id === sel && !mode && 'sel', n.done && 'done', shown && !shown.has(n.id) && 'hid', covered?.has(n.id) && 'cover', n.rd && 'rd', n.chart && 'chart'].filter(Boolean).join(' ');
    const c = MM.colors[n.col] || ['', '', '']; e.style.background = n.rd && c[0] ? c[0] + 'a0' : c[0]; e.style.borderColor = c[1]; e.style.color = c[2];
    for (const [k, v] of [['--main', tint], ['--deep', tint], ['--fill', c[0]], ['--rim', c[1]]]) v ? e.style.setProperty(k, v) : e.style.removeProperty(k);
    text.style.fontFamily = n.ff ? MM.fonts[n.ff][1] : ''; text.style.fontWeight = n.b ? '700' : '';
    text.style.fontStyle = n.i ? 'italic' : ''; text.style.textDecoration = n.u ? 'underline' : ''; text.style.color = n.tc || '';
    if (SHAPES[n.sh] && svg.firstChild.getAttribute('d') !== SHAPES[n.sh]) svg.firstChild.setAttribute('d', SHAPES[n.sh]);
    e.style.width = n.sh === 'zone' ? n.w + 'px' : ''; e.style.height = n.sh === 'zone' ? n.h + 'px' : '';
    if (editing !== n.id && text.textContent !== n.t) text.textContent = n.t;
    e.dir = right ? 'rtl' : 'ltr'; text.lang = right ? 'ar' : 'en';
    const key = (n.ic || []).join() + '|' + (n.url || '');
    if (marks.dataset.k !== key) {
      marks.dataset.k = key; marks.innerHTML = (n.ic || []).map(icon).join('') + (n.url ? `<a target="_blank" rel="noopener noreferrer" title="Open link">${icon('link')}</a>` : '');
      if (n.url) marks.lastChild.href = n.url;
    }
    const art = Draw.picture(n); if (art && pic.src !== art) { pic.onload = layout; pic.src = art; } pic.hidden = !art;
    under.className = 's' + (need ? ' need' : '');
    under.textContent = need ? `${MM.kinds[n.k][0]}, source needed` : [['topic', 'amal'].includes(n.k) ? '' : MM.kinds[n.k][0], srcShow(n.src), n.right && canEdit() && 'right answer', n.ok && 'checked', n.note && 'has a note'].filter(Boolean).join(' · ');
    under.hidden = !under.textContent;
    if (!closed(n)) n.ch.forEach(x => draw(x, d + 1, tint));
  })(map.root, 0);
  for (const [i, e] of els) if (!live.has(i)) { e.remove(); els.delete(i); }
  layout();
  if (document.activeElement !== $('title')) $('title').value = map.title;
  $('title').readOnly = !canEdit();
  $('need').hidden = !missing || !canEdit(); $('need').textContent = missing === 1 ? '1 source missing' : `${missing} sources missing`;
  $('dock').hidden = !canEdit(); $('viewbar').hidden = role !== 'viewer' || !!mode;
  dock(); state();
}
function state() {
  $('b-undo').disabled = !undo.length || !canEdit(); $('b-redo').disabled = !redo.length || !canEdit();
  const s = Store.status(id);
  $('state').textContent = role === 'viewer' ? 'View only' : s === 'none' ? 'Not saved yet. It saves once you change it.' : s === 'saved' ? 'Saved' : s === 'here' ? 'Saved on this device only' : s === 'full' ? 'Not saved. This browser has no room left.' : navigator.onLine ? 'Saving' : 'Kept in this browser until you are online';
}

const tints = new Map(), { TINTS, SHAPES, joinLine } = Draw;
function flowLayout() {
  let paths = '';
  for (const n of map.root.ch) { const [w, h] = boxSize(n.id), x = (n.x ?? 0) - w / 2, y = (n.y ?? 0) - h / 2; pos.set(n.id, { x, y, w, h, s: 0 }); els.get(n.id).style.transform = `translate(${x}px, ${y}px)`; }
  arrows = []; const all = map.root.ch.filter(n => n.sh !== 'zone').map(n => pos.get(n.id));
  map.rel.forEach((r, i) => {
    const a = pos.get(r.a), b = pos.get(r.b); if (!a || !b || shown && !(shown.has(r.a) && shown.has(r.b))) return;
    const g = Flow.route(a, b, { dir: map.dir, line: map.line, decision: find(r.a).n.sh === 'diamond', all }), tip = s => `${g.end[0] - 12 * Math.cos(g.angle + s)} ${g.end[1] - 12 * Math.sin(g.angle + s)}`, fresh = latest && (r.a === latest || r.b === latest) ? ' new' : '';
    arrows.push(...g.points); paths += `<path class="rel fl${fresh}" d="${g.d}"/><path class="tip fl${fresh}" d="M${g.end} L${tip(.42)} L${tip(-.42)}Z"/>`;
    if (r.t || canEdit() && [r.a, r.b].includes(sel)) arrowLabel(r, i, g.mid);
  });
  $('links').innerHTML = paths + guide;
}
let arrows = [], guide = '';
function arrowLabel(r, i, at) {
  const l = document.createElement('button'); l.className = 'rl' + (r.t ? '' : ' dot'); l.dir = 'auto'; l.textContent = r.t || '…'; l.setAttribute('aria-label', 'Connection: ' + (r.t || 'no label'));
  l.style.left = at[0] + 'px'; l.style.top = at[1] + 'px'; l.onclick = () => canEdit() && relation(i); world.append(l);
}
function layout() {
  pos = new Map();
  world.querySelectorAll('.f, .plus, .rl').forEach(e => e.remove());
  if (isFlow()) return flowLayout();
  pos = Draw.tree(map, n => boxSize(n.id), closed);
  let paths = '';
  walk(map.root, n => {
    const a = pos.get(n.id); if (!a) return;
    els.get(n.id).style.transform = `translate(${a.x}px, ${a.y}px)`;
    if (!closed(n)) n.ch.forEach((c, i) => { if (!shown || shown.has(c.id)) paths += `<path${c.id === latest ? ' class="new"' : ''}${tints.has(c.id) ? ` style="stroke:${tints.get(c.id)}"` : ''} d="${Draw.branch(map, pos, n, i)}"/>`; });
    const hasFold = n !== map.root && n.ch.length && !mode;
    if (hasFold) {
      const b = document.createElement('button'); let inside = -1; if (n.c) walk(n, () => inside++);
      b.className = 'f'; b.textContent = n.c ? inside : '–'; b.setAttribute('aria-label', n.c ? 'Open branch' : 'Close branch');
      b.style.left = (a.s ? (a.s > 0 ? a.x + a.w + 3 : a.x - 29) : a.x + a.w / 2 - 13) + 'px'; b.style.top = (a.s ? a.y + a.h / 2 - 13 : a.y + a.h + 3) + 'px';
      b.onclick = () => fold(n); world.append(b);
    }
    // A quick "+" beside every box, so a branch can be added with one tap
    // instead of needing Tab or the bottom dock. Sits right where the first
    // child would branch out from, nudged further out when the fold button
    // (above) already occupies that exact spot.
    if (!mode && canEdit()) {
      const shift = hasFold ? 29 : 0, p = document.createElement('button');
      p.className = 'plus'; p.textContent = '+'; p.setAttribute('aria-label', 'Add a branch here');
      p.style.left = (a.s ? (a.s > 0 ? a.x + a.w + 3 + shift : a.x - 29 - shift) : a.x + a.w / 2 - 13) + 'px';
      p.style.top = (a.s ? a.y + a.h / 2 - 13 : a.y + a.h + 3 + shift) + 'px';
      p.onclick = () => { pick(n.id); child(); }; world.append(p);
    }
  });
  map.rel.forEach((r, i) => {
    const a = pos.get(r.a), b = pos.get(r.b); if (!a || !b || shown && !(shown.has(r.a) && shown.has(r.b))) return;
    const [p, q, c] = joinLine(a, b), angle = Math.atan2(q[1] - c[1], q[0] - c[0]), tip = s => `${q[0] - 12 * Math.cos(angle + s)} ${q[1] - 12 * Math.sin(angle + s)}`;
    paths += `<path class="rel" d="M${p} Q${c} ${q}"/><path class="tip" d="M${q} L${tip(.45)} L${tip(-.45)}Z"/>`;
    if (!r.t && !(canEdit() && [r.a, r.b].includes(sel))) return;
    arrowLabel(r, i, [(p[0] + 2 * c[0] + q[0]) / 4, (p[1] + 2 * c[1] + q[1]) / 4]);
  });
  $('links').innerHTML = paths;
}
const bounds = () => {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9; const add = (x, y) => { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); };
  for (const p of pos.values()) { add(p.x, p.y); add(p.x + p.w, p.y + p.h); }
  if (!pos.size) return [-100, -60, 100, 60];
  if (isFlow()) arrows.forEach(p => add(...p));
  else for (const r of map.rel) { const x = pos.get(r.a), y = pos.get(r.b); if (x && y) { const [p, q, m] = joinLine(x, y); add((p[0] + 2 * m[0] + q[0]) / 4, (p[1] + 2 * m[1] + q[1]) / 4); } }
  return [a, b, c, d];
};
const camera = () => world.style.transform = `translate(${vx}px, ${vy}px) scale(${vz})`;
function fit(all) {
  const [a, b, c, d] = bounds(), W = view.clientWidth, H = view.clientHeight, small = W < 600;
  vz = Math.min(1.15, Math.max(all ? .05 : small ? .42 : .2, Math.min((W - (small ? 30 : 150)) / (c - a), (H - (small ? 110 : 50)) / (d - b))));
  vx = (c - a) * vz <= W ? W / 2 - (a + c) / 2 * vz : W / 2; vy = (d - b) * vz <= H ? H / 2 - (b + d) / 2 * vz : H / 2; camera();
}
function zoom(f, x = view.clientWidth / 2, y = view.clientHeight / 2) { const z = Math.min(3, Math.max(.05, vz * f)); vx = x - (x - vx) * z / vz; vy = y - (y - vy) * z / vz; vz = z; camera(); }
function reveal(i, top) {
  const p = pos.get(i); if (!p) return; if (top && vz < .8) zoom(.9 / vz);
  const W = view.clientWidth, H = view.clientHeight * (top ? .55 : 1), x = p.x * vz + vx, y = p.y * vz + vy, m = 24;
  if (x < m || p.w * vz > W) vx += m - x; else if (x + p.w * vz > W - m) vx -= x + p.w * vz - W + m;
  if (y < m) vy += m - y; else if (y + p.h * vz > H - m) vy -= y + p.h * vz - H + m;
  camera();
}

/* ---------- editing ---------- */
function pick(i) {
  if (joining && i !== joining) { const a = joining; joinEnd(); if (map.rel.some(r => r.a === a && r.b === i)) return say('These two are already connected.'); change(() => map.rel.push({ a, b: i, t: '' })); return relation(map.rel.length - 1); }
  if (editing && editing !== i) stop();
  sel = i; els.forEach((e, k) => e.classList.toggle('sel', k === i)); if (map.rel.length) layout(); dock();
}
function edit(i, fresh) {
  if (!canEdit()) return;
  const { n, p } = find(i); if (isFlow() && !p) return;
  if (n.lock) return say('Ayah text stays exactly as inserted. Delete it or insert another.');
  if (editing) stop(); pick(i); editing = i;
  const t = els.get(i).querySelector('.t'); t.contentEditable = 'true';
  Object.assign(edit, { was: n.t, fresh, before: JSON.stringify(map) });
  reveal(i, touch); t.focus({ preventScroll: true });
  const r = document.createRange(), s = getSelection(); r.selectNodeContents(t); s.removeAllRanges(); s.addRange(r);
}
function stop() {
  if (!editing) return;
  const i = editing, t = els.get(i)?.querySelector('.t'), g = find(i); editing = null; if (!t || !g) return;
  const v = t.innerText.replace(/\n$/, '').trim(); t.removeAttribute('contenteditable'); t.blur(); t.textContent = v;
  if (v === edit.was) return show();
  if (!edit.fresh) { undo.push(edit.before); redo = []; }
  g.n.t = v; if (!g.p && v && /^(Untitled map|My topic)$/.test(map.title)) map.title = v.split('\n')[0].slice(0, 120);
  show(); save();
}
const lighter = () => { let r = 0, l = 0; map.root.ch.forEach(c => (c.side || 1) > 0 ? r++ : l++); return r <= l ? 1 : -1; };
/* In a workflow, new boxes are joined to the chosen one unless `loose`. */
function addBoxes(nodes, loose, label) {
  change(() => {
    const from = cur().p ? sel : null, put = (n, after) => {
      delete n.side; delete n.c; const kids = n.ch; n.ch = []; const size = n.sh === 'zone' ? [n.w, n.h] : [150, n.sh === 'diamond' ? 90 : 46];
      Object.assign(n, Flow.place(pos.get(after || from), loose ? (map.dir === 'down' ? 'right' : 'down') : map.dir, ...size, [...pos.values()]));
      pos.set(n.id, { x: n.x - size[0] / 2, y: n.y - size[1] / 2, w: size[0], h: size[1] }); map.root.ch.push(n);
      if (after) map.rel.push({ a: after, b: n.id, t: after === from && label || '' }); kids.forEach(k => put(k, n.id));
    };
    nodes.forEach(n => put(n, loose ? null : from)); sel = nodes[0].id;
  });
  reveal(sel);
}
/* The area a box sits on, or the chosen area itself. */
const areaOf = n => n.sh === 'zone' ? n : map.root.ch.filter(z => z.sh === 'zone' && !z.rd && Math.abs(n.x - z.x) < z.w / 2 && Math.abs(n.y - z.y) < z.h / 2)[0];
function step(kind, loose) {
  stop(); const { n, p } = cur(), z = p && (loose || n.sh === 'zone' || !map.rel.length) && areaOf(n);
  if (z) {
    // On a board, a new box goes under the last one in the same area, which grows if needed.
    const inside = map.root.ch.filter(o => o !== z && o.sh !== 'zone' && Math.abs(o.x - z.x) < z.w / 2 && Math.abs(o.y - z.y) < z.h / 2), top = z.y - z.h / 2, y = Math.max(top + 52, ...inside.map(o => o.y + boxSize(o.id)[1] / 2)) + 40, x = node('', 'topic', [], { ...MM.steps[kind], x: z.rd ? z.x : inside.at(-1)?.x ?? z.x, y });
    change(() => { map.root.ch.push(x); sel = x.id; const more = y + 40 - top - z.h; if (more > 0) { for (const o of map.root.ch) if (o !== x && o.y > top + z.h) o.y += more; z.y += more / 2; z.h += more; } }); return edit(x.id, 1);
  }
  const used = map.rel.filter(r => r.a === n.id).length;
  addBoxes([node('', 'topic', [], { ...MM.steps[kind] })], loose, n.sh === 'diamond' ? ['Yes', 'No'][used] : ''); edit(sel, 1);
}
/* A new area goes behind the chosen box, ready to be stretched over its neighbours. */
const area = () => {
  stop(); const p = cur().p && pos.get(sel), z = node('', 'topic', [], { sh: 'zone', w: Math.max(300, (p?.w || 0) + 120), h: Math.max(200, (p?.h || 0) + 130) });
  z.x = p ? p.x + p.w / 2 : 0; z.y = p ? p.y + p.h / 2 : 0; change(() => { map.root.ch.push(z); sel = z.id; }); edit(sel, 1);
};
function add(nodes) { if (isFlow()) return addBoxes(nodes); change(() => { const { n, d } = cur(); delete n.c; nodes.forEach(x => { if (d) delete x.side; else x.side = lighter(); n.ch.push(x); }); sel = nodes[0].id; }); reveal(sel); }
const guard = f => () => canEdit() ? f() : say('You are viewing this map. Make your own copy to change it.');
const child = guard(() => { if (isFlow()) return step('step'); stop(); add([node('')]); edit(sel, 1); });
const beside = guard(() => { if (isFlow()) return step('step', true); stop(); const { n, p } = cur(); if (!p) return child(); change(() => { const x = node('', n.k === 'amal' ? 'amal' : 'topic', [], n.side ? { side: n.side } : {}); p.ch.splice(p.ch.indexOf(n) + 1, 0, x); sel = x.id; }); edit(sel, 1); });
const remove = guard(() => { stop(); const { n, p } = cur(); if (!p) return say('The main topic stays. Use My maps to delete the whole map.'); change(() => { const i = p.ch.indexOf(n); p.ch.splice(i, 1);
  // Taking out one step of a chain joins its neighbours, so the workflow stays whole.
  if (isFlow()) { const into = map.rel.filter(r => r.b === n.id), out = map.rel.filter(r => r.a === n.id); if (into.length && out.length === 1 && n.sh !== 'diamond') into.forEach(r => { if (r.a !== out[0].b && !map.rel.some(x => x.a === r.a && x.b === out[0].b)) map.rel.push({ a: r.a, b: out[0].b, t: r.t }); }); } sel = (p.ch[i] || p.ch[i - 1] || p).id; }); say('Deleted. Undo brings it back.'); });
function move(by) { if (isFlow()) return; stop(); const { n, p } = cur(); if (!p) return; const a = p.ch, i = a.indexOf(n); let j = i + by; if (p === map.root && map.dir === 'both') while (a[j] && sideOf(a[j]) !== sideOf(n)) j += by; if (a[j]) change(() => { [a[i], a[j]] = [a[j], a[i]]; }); }
function fold(n) { const f = () => n.c ? delete n.c : n.c = 1; if (canEdit()) change(f); else { f(); show(); } }
const foldAll = close => { const f = () => walk(map.root, (n, p, d) => { if (d && n.ch.length && close) n.c = 1; else delete n.c; }); canEdit() ? change(f) : (f(), show()); fit(); };
const copy = () => { stop(); Store.write('mm:clip', cur().n); say('Copied. Paste it here or in another map.'); };
const cut = () => { if (!cur().p) return say('The main topic cannot be cut.'); copy(); remove(); };
const paste = () => { stop(); const c = Store.read('mm:clip', null); if (!c) return say('Copy a branch first.'); add([freshIds(cleanMap({ root: c }).root)]); };
const duplicate = () => { stop(); const { n, p } = cur(); if (!p) return say('Use My maps to copy the whole map.'); change(() => { const x = freshIds(n); if (isFlow()) { x.x += 30; x.y += 30; } p.ch.splice(p.ch.indexOf(n) + 1, 0, x); sel = x.id; }); };
const join = () => { stop(); joining = sel; view.classList.add('join'); $('banner').innerHTML = 'Tap the box to connect to<button>Cancel</button>'; $('banner').hidden = false; $('banner').lastChild.onclick = joinEnd; };
function joinEnd() { joining = null; view.classList.remove('join'); $('banner').hidden = true; }

const viewKey = () => MM.views[pref.view] ? pref.view : 'general', branches = () => pref.lenses?.[viewKey()] || MM.views[viewKey()].branches;
function askView(then) {
  if (MM.views[pref.view]) return then();
  open(`<h2>Whose perspective?</h2><p>This sets the branches and the kitab suggestions. You can change it later in the menu.</p><div class="list">${Object.entries(MM.views).map(([k, v]) => `<button data-v="${k}"><b>${v.name}</b><small>${v.about}</small></button>`).join('')}</div>${row('Cancel')}`);
  each('[data-v]', b => { pref.view = b.dataset.v; savePref(); Home.fresh(); dlg.close(); then(); });
}
const deeniBranches = () => { stop(); askView(() => add(linesToNodes(branches()))); };
const deeni = () => { const [html, wire] = tiles([['auto_stories', 'Insert an ayah', ayah], ['mosque', 'Add deeni branches', deeniBranches], ['translate', 'Write in Lisan al-Dawat', toLisan], ['tune', 'Change perspective and branches', deeniSettings]]); open(`<h2>Deeni tools</h2><p>Use these in any map or workflow. Hadith, saying and dua boxes are under Details.</p>${html}${row()}`); wire(); };
async function toLisan() {
  stop(); const { n } = cur();
  if (n.lock || !/[A-Za-z]/.test(n.t)) return say('Type the words in English letters first, then press this.');
  try {
    const r = await fetch('/api/phonetic/convert', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: n.t }) }), out = await r.json();
    if (!r.ok || !out.plainText) throw 0;
    if (out.plainText === n.t) return say('These words are not in the dictionary yet.');
    const target = find(n.id)?.n; if (target) change(() => target.t = out.plainText);
    say(/[A-Za-z]/.test(out.plainText) ? 'Some words are not in the dictionary yet and stay in English letters.' : 'Written in Lisan al-Dawat. Please check the spelling.');
  } catch { say('Could not convert it. Check your connection and try again.'); }
}

const DOCKS = {
  map: [['child', 'subdirectory_arrow_right', 'Branch', child], ['beside', 'playlist_add', 'Beside', beside]],
  flow: [['next', 'arrow_downward', 'Next step', () => step('step')], ['decision', 'help_center', 'Decision', () => step('decision')], ['loose', 'add_box', 'Box', () => step('step', true)], ['area', 'select_all', 'Area', area]],
  both: [['edit', 'edit', 'Edit', () => edit(sel)], ['style', 'palette', 'Style', () => style()], ['info', 'description', 'Details', () => details()], ['join', 'conversion_path', 'Connect', join], ['del', 'delete', 'Delete', remove], ['deeni', 'mosque', 'Deeni', deeni], ['more', 'more_horiz', 'More', () => more()]],
};
function dock() {
  const g = cur(), type = isFlow() ? 'flow' : 'map', none = isFlow() && !g.p;
  if ($('dock').dataset.type !== type) {
    $('dock').dataset.type = type; const list = [...DOCKS[type], ...DOCKS.both];
    $('dock').innerHTML = list.map(d => `<button id="d-${d[0]}">${icon(d[1])}${d[2]}</button>`).join('');
    list.forEach(d => { const b = $('d-' + d[0]); b.onpointerdown = e => { if (e.pointerType === 'mouse') e.preventDefault(); }; b.onclick = d[3]; });
  }
  const off = (i, no) => { if ($('d-' + i)) $('d-' + i).disabled = no; };
  off('beside', !g.p); off('del', !g.p); off('edit', !!g.n.lock || none); for (const i of ['style', 'info', 'join']) off(i, none);
}

/* ---------- pointer and keys ---------- */
/* Moving a box: it settles in line with the others when it comes close. An area takes what is on it along. */
function dragBox(m, dx, dy) {
  if (!m.before) {
    m.before = JSON.stringify(map); const n = find(m.id).n, z = pos.get(m.id); m.start = m.size ? [n.w, n.h, n.x, n.y] : [n.x, n.y];
    m.with = n.sh === 'zone' && !m.size ? map.root.ch.filter(o => o !== n && Math.abs(o.x - n.x) < z.w / 2 && Math.abs(o.y - n.y) < z.h / 2).map(o => [o.id, o.x, o.y]) : [];
  }
  const n = find(m.id).n; guide = '';
  if (m.size) { n.w = Math.max(120, Math.round(m.start[0] + dx)); n.h = Math.max(80, Math.round(m.start[1] + dy)); n.x = m.start[2] + (n.w - m.start[0]) / 2; n.y = m.start[3] + (n.h - m.start[1]) / 2; return show(); }
  let x = Math.round(m.start[0] + dx), y = Math.round(m.start[1] + dy); const own = new Set(m.with.map(o => o[0]));
  if (n.sh !== 'zone') { const others = map.root.ch.filter(o => o !== n && o.sh !== 'zone' && !own.has(o.id)), near = (k, v) => others.filter(o => Math.abs(o[k] - v) < 7).sort((p, q) => Math.abs(p[k] - v) - Math.abs(q[k] - v))[0], v = near('x', x), h = near('y', y); if (v) { x = v.x; guide += `<path class="guide" d="M${x} ${Math.min(y, v.y)}V${Math.max(y, v.y)}"/>`; } if (h) { y = h.y; guide += `<path class="guide" d="M${Math.min(x, h.x)} ${y}H${Math.max(x, h.x)}"/>`; } }
  n.x = x; n.y = y; for (const [i, a, b] of m.with) { const o = find(i).n; o.x = a + x - m.start[0]; o.y = b + y - m.start[1]; } layout();
}
{
  const held = new Map(); let m = null, last = 0, lastId = '';
  view.addEventListener('pointerdown', e => {
    if (e.target.closest('button, a') || e.target.isContentEditable) return;
    held.set(e.pointerId, e); const n = e.target.closest('.n');
    if (held.size === 2) { if (m?.on && m.id) { if (m.before) { undo.push(m.before); redo = []; m.before = 0; save(); } layout(); } m = null; return; }
    if (!n) stop();
    m = { x: e.clientX, y: e.clientY, vx, vy, id: n?.dataset.id, size: e.target.classList.contains('rz') }; try { view.setPointerCapture(e.pointerId); } catch {}
  });
  view.addEventListener('pointermove', e => {
    if (!held.has(e.pointerId)) return; const r = view.getBoundingClientRect();
    if (held.size === 2) {
      const [a, b] = [...held.values()], was = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); held.set(e.pointerId, e);
      const [c, d] = [...held.values()]; vx += (c.clientX + d.clientX - a.clientX - b.clientX) / 2; vy += (c.clientY + d.clientY - a.clientY - b.clientY) / 2;
      return zoom(Math.hypot(c.clientX - d.clientX, c.clientY - d.clientY) / (was || 1), (c.clientX + d.clientX) / 2 - r.left, (c.clientY + d.clientY) / 2 - r.top);
    }
    held.set(e.pointerId, e); if (!m) return;
    const dx = e.clientX - m.x, dy = e.clientY - m.y; if (!m.on && Math.hypot(dx, dy) < 8) return; m.on = 1;
    if (m.id && isFlow() && !editing && canEdit() && !joining) return dragBox(m, dx / vz, dy / vz);
    if (m.id && m.id !== map.root.id && !editing && canEdit() && !joining) {
      const el = els.get(m.id), p = pos.get(m.id); el.classList.add('drag'); el.style.transform = `translate(${p.x + dx / vz}px, ${p.y + dy / vz}px)`;
      const X = (e.clientX - r.left - vx) / vz, Y = (e.clientY - r.top - vy) / vz, own = new Set(); walk(find(m.id).n, n => own.add(n.id)); m.to = null;
      for (const [i, q] of pos) if (!own.has(i) && X > q.x && X < q.x + q.w && Y > q.y && Y < q.y + q.h) m.to = i;
      els.forEach((x, i) => x.classList.toggle('drop', i === m.to));
    } else { view.classList.add('pan'); vx = m.vx + dx; vy = m.vy + dy; camera(); }
  });
  const end = e => {
    held.delete(e.pointerId); view.classList.remove('pan'); const q = m; m = null; if (!q) return;
    if (q.before) { guide = ''; if (e.type === 'pointercancel') { map = JSON.parse(q.before); return show(); } undo.push(q.before); redo = []; sel = q.id; show(); return save(); }
    if (e.type === 'pointercancel') { if (q.on) show(); return; }
    if (q.on) {
      if (q.id && q.to) change(() => { const { n, p } = find(q.id), t = find(q.to); p.ch.splice(p.ch.indexOf(n), 1); delete n.side; if (!t.d) n.side = lighter(); delete t.n.c; t.n.ch.push(n); sel = n.id; });
      else if (q.id) { els.get(q.id)?.classList.remove('drag'); layout(); }
      return;
    }
    if (!q.id) return;
    if (mode === 'recall') { covered.delete(q.id); return show(); }
    if (mode) return;
    const el = els.get(q.id), g = find(q.id); if (!el || !g) return;
    if (g.n.k === 'amal' && !joining && canEdit()) { const r = el.getBoundingClientRect(), o = (el.dir === 'rtl' ? r.right - e.clientX : e.clientX - r.left) / vz; if (o < 34) { pick(q.id); return change(() => g.n.done ? delete g.n.done : g.n.done = 1); } }
    const twice = e.timeStamp - last < 350 && lastId === q.id; last = e.timeStamp; lastId = q.id;
    if (!canEdit()) { pick(q.id); if (g.n.note) reading(g.n); return; }
    pick(q.id); if (twice) edit(q.id);
  };
  view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end);
  view.addEventListener('wheel', e => { e.preventDefault(); const r = view.getBoundingClientRect(); if (e.ctrlKey || e.metaKey || !e.deltaX && Math.abs(e.deltaY) >= 80) zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) / (e.ctrlKey ? 100 : 500)), e.clientX - r.left, e.clientY - r.top); else { vx -= e.deltaX; vy -= e.deltaY; camera(); } }, { passive: false });
  view.addEventListener('focusout', e => { if (e.target.classList?.contains('t')) stop(); });
  view.addEventListener('input', e => { if (editing && e.target.classList?.contains('t')) { const r = isRtl(e.target.innerText); els.get(editing).dir = r ? 'rtl' : 'ltr'; e.target.lang = r ? 'ar' : 'en'; layout(); } });
  view.addEventListener('scroll', () => { view.scrollTop = view.scrollLeft = 0; });
}
addEventListener('paste', async e => {
  if (dlg.open || Home.open || /INPUT|TEXTAREA/.test(e.target.tagName) || !canEdit()) return;
  const pic = [...e.clipboardData.items].find(i => i.type.startsWith('image/'));
  if (pic) { e.preventDefault(); stop(); return picture(pic.getAsFile()); }
  if (!editing) return; e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
});
addEventListener('keydown', e => {
  if (!$('show').hidden) return showKey(e);
  if (mode && !dlg.open) return modeKey(e);
  if (dlg.open || Home.open) return; const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), go = f => { e.preventDefault(); f(); };
  if (e.target.isContentEditable) { if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey) go(stop); else if (e.key === 'Tab') go(child); else if (e.key === 'Escape') { e.target.textContent = edit.was; stop(); } return; }
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (c) { const f = { z: () => e.shiftKey ? rewind(redo, undo) : rewind(undo, redo), y: () => rewind(redo, undo), f: search, c: copy, x: cut, v: null, d: duplicate, p: pdf }[k]; if (k === 'v' && Store.read('mm:clip', null)) return go(guard(paste)); if (k === 'c' && String(getSelection())) return; if (f) go(['f', 'p', 'c'].includes(k) ? f : guard(f)); return; }
  if (e.target.closest('button, a') && /^(Tab|Enter| )$/.test(e.key)) return;
  if (e.key === 'Escape' && joining) joinEnd(); else if (e.key === 'Tab' && !e.shiftKey && canEdit()) go(child); else if (e.key === 'Enter') go(beside); else if (e.key === 'F2') go(() => edit(sel)); else if (/^(Delete|Backspace)$/.test(e.key)) go(remove); else if (e.key === ' ') go(() => { const { n, p } = cur(); if (p && n.ch.length) fold(n); });
  else if (/^Arrow/.test(e.key)) go(() => { if (e.altKey && /Up|Down/.test(e.key)) return guard(() => move(e.key === 'ArrowUp' ? -1 : 1))(); arrow(/Left|Right/.test(e.key), /Right|Down/.test(e.key) ? 1 : -1); });
  else if (e.key.length === 1 && !e.altKey && canEdit() && !cur().n.lock) edit(sel);
});
function arrow(flat, s) { const a = pos.get(sel); let best = null, bd = 1e9; if (!a) return; for (const [i, q] of pos) { if (i === sel) continue; const dx = q.x + q.w / 2 - a.x - a.w / 2, dy = q.y + q.h / 2 - a.y - a.h / 2, m = flat ? dx * s : dy * s, o = Math.abs(flat ? dy : dx); if (m <= 4 || flat && m < 30) continue; const d = m + o * (flat ? 2 : 3); if (d < bd) { bd = d; best = i; } } if (best) { pick(best); reveal(best); } }

/* ---------- dialogs ---------- */
function open(html) { stop(); dlg.innerHTML = html; dlg.querySelectorAll('[data-x]').forEach(b => b.onclick = () => dlg.close()); if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
const each = (q, f) => dlg.querySelectorAll(q).forEach(b => b.onclick = () => f(b));
const row = (close = 'Close', main = '') => `<div class="row">${main}<button data-x>${close}</button></div>`;
const pressed = (q, b) => dlg.querySelectorAll(q).forEach(x => x.setAttribute('aria-pressed', x === b));
/* Keys go back to the map when a dialog closes, not to the button that opened it. */
dlg.addEventListener('close', () => { if (!editing && $('show').hidden && !Home.open) view.focus({ preventScroll: true }); });
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
const tiles = list => { const t = `<div class="tiles">${list.map((x, i) => `<button data-i="${i}">${icon(x[0])}<span>${x[1]}</span></button>`).join('')}</div>`; return [t, () => each('.tiles [data-i]', b => { dlg.close(); list[b.dataset.i][2](); })]; };
const options = (list, now) => Object.entries(list).map(([k, v]) => `<option value="${k}"${k === now ? ' selected' : ''}>${Array.isArray(v) ? v[0] : v.name || v}</option>`).join('');

function details() {
  const { n, p } = cur(), off = n.lock ? 'disabled' : ''; let k = n.k;
  open(`<h2>Details</h2><div class="kinds">${Object.entries(MM.kinds).map(([i, v]) => `<button data-k="${i}" aria-pressed="${i === k}" ${off}><b lang="ar">${v[1]}</b>${v[0]}</button>`).join('')}</div>
  <label for="f-src">Source</label><input type="text" id="f-src" list="f-books" dir="auto" ${off} value="${esc(n.src)}" placeholder="Kitab and page, who said it, or surah and ayah"><datalist id="f-books">${MM.views[viewKey()].books.map(b => `<option value="${esc(b)}">`).join('')}</datalist>
  <label class="c"><input type="checkbox" id="f-ok" ${n.ok ? 'checked' : ''}>I have checked this against the source</label>
  <label for="f-note">Note</label><textarea id="f-note" dir="auto" placeholder="Explanation, translation or reminder">${esc(n.note)}</textarea>
  <label for="f-url">Web link</label><input type="url" id="f-url" value="${esc(n.url)}" placeholder="https://">${p?.k === 'question' ? `<label class="c"><input type="checkbox" id="f-right" ${n.right ? 'checked' : ''}>This is a right answer to the question</label>` : ''}${row('Cancel', '<button class="p" id="f-go">Save</button>')}`);
  each('[data-k]', b => { k = b.dataset.k; pressed('[data-k]', b); });
  $('f-go').onclick = () => {
    let url = $('f-url').value.trim(); if (url && !/^[a-z]+:/i.test(url)) url = 'https://' + url; if (url && !/^https?:\/\/\S+$/i.test(url)) return say('Give a web link that starts with https://');
    const v = { src: $('f-src').value.trim(), note: $('f-note').value.trim(), ok: $('f-ok').checked ? 1 : 0, url, right: $('f-right')?.checked ? 1 : 0 }; dlg.close();
    change(() => { n.k = k; if (k !== 'amal') delete n.done; for (const i in v) v[i] ? n[i] = v[i] : delete n[i]; });
  };
}
const reading = n => { open(`<h2>Note</h2><p dir="auto" style="white-space:pre-wrap">${esc(n.note)}</p>${n.src ? `<p dir="auto"><b>Source:</b> ${esc(srcShow(n.src))}</p>` : ''}${row()}`); };
function style() {
  const { n } = cur(), set = (key, v) => { change(() => v ? n[key] = v : delete n[key]); style(); };
  open(`<h2>Style</h2><label>Colour</label><div class="pick"><button data-c="" aria-pressed="${!n.col}">Theme colour</button>${Object.entries(MM.colors).map(([k, c]) => `<button class="sw" data-c="${k}" aria-label="${k}" aria-pressed="${n.col === k}" style="background:${c[0]}!important;border-color:${c[1]}!important;color:${c[2]}!important">ع</button>`).join('')}</div>
  <label>Icons, up to five</label><div class="pick">${MM.icons.map(i => `<button data-ic="${i}" aria-label="${i.replace(/_/g, ' ')}" aria-pressed="${!!n.ic?.includes(i)}">${icon(i)}</button>`).join('')}</div>
  <label for="st-ff">Font</label><select id="st-ff"><option value="">Map default (${MM.fonts[map.font][0]})</option>${options(MM.fonts, n.ff || '')}</select>
  <label>Bold, italic, underline, colour</label><div class="pick"><button data-fb aria-pressed="${!!n.b}" aria-label="Bold"><b>B</b></button><button data-fi aria-pressed="${!!n.i}" aria-label="Italic"><i>I</i></button><button data-fu aria-pressed="${!!n.u}" aria-label="Underline"><u>U</u></button><input type="color" id="st-tc" aria-label="Text colour" value="${n.tc || '#000000'}">${n.tc ? '<button id="st-tc-x">Map colour</button>' : ''}</div>
  <label>Text size</label><div class="pick">${Object.entries(MM.sizes).map(([k, v]) => `<button data-sz="${k}" aria-pressed="${(n.sz || '') === k}">${v}</button>`).join('')}</div>
  <label>Shape</label><div class="pick">${Object.entries(MM.shapes).filter(([k]) => n.sh === 'zone' ? k === 'zone' : k !== 'zone').map(([k, v]) => `<button data-sh="${k}" aria-pressed="${(n.sh || '') === k}">${v}</button>`).join('')}</div>
  ${row('Done', '<button id="s-pic">' + (n.img ? 'Change picture' : 'Add a picture') + '</button>' + (n.img ? '<button id="s-nopic">Remove picture</button>' : '') + '<button id="s-all">Use this style on its branches</button>')}`);
  each('[data-c]', b => set('col', b.dataset.c)); each('[data-sz]', b => set('sz', b.dataset.sz)); each('[data-sh]', b => set('sh', b.dataset.sh));
  each('[data-ic]', b => { const i = b.dataset.ic, now = n.ic || [], next = now.includes(i) ? now.filter(x => x !== i) : [...now, i].slice(-5); set('ic', next.length ? next : 0); });
  $('st-ff').onchange = e => set('ff', e.target.value);
  each('[data-fb]', () => set('b', n.b ? 0 : 1)); each('[data-fi]', () => set('i', n.i ? 0 : 1)); each('[data-fu]', () => set('u', n.u ? 0 : 1));
  $('st-tc').onchange = e => set('tc', e.target.value); if ($('st-tc-x')) $('st-tc-x').onclick = () => set('tc', 0);
  $('s-pic').onclick = () => { dlg.close(); $('pic').click(); }; if ($('s-nopic')) $('s-nopic').onclick = () => set('img', 0);
  $('s-all').onclick = () => { change(() => walk(n, x => { for (const k of ['col', 'sz', 'sh', 'ff', 'b', 'i', 'u', 'tc']) n[k] ? x[k] = n[k] : delete x[k]; })); dlg.close(); };
}
/* Pictures are shrunk here and kept inside the map, so a map stays one piece. */
async function picture(file) {
  const target = sel;
  try {
    const im = await createImageBitmap(file), k = Math.min(1, 480 / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = Math.max(1, im.width * k); c.height = Math.max(1, im.height * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
    const img = c.toDataURL('image/jpeg', .8), g2 = find(target); if (g2) change(() => g2.n.img = img);
  } catch { say('That picture could not be opened. Try a JPG or PNG.'); }
}
$('pic').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) picture(f); };
/* A chart is a box with numbers. They are typed as a list, which also keeps them readable without the picture. */
function chartBox() {
  stop(); const old = cur().n.chart && cur().p ? cur().n : null, now = old?.chart || { type: 'bar', rows: [['First', 40], ['Second', 25], ['Third', 15]] };
  open(`<h2>${old ? 'Change the chart' : 'Add a chart'}</h2><label for="c-k">Kind</label><select id="c-k">${options({ bar: 'Bars, to compare amounts', line: 'Line, for change over time', pie: 'Pie, for parts of a whole' }, now.type)}</select>
  <label for="c-r">Numbers, one per line</label><textarea id="c-r" dir="auto">${esc(now.rows.map(r => r.join(': ')).join('\n'))}</textarea><p id="c-v"></p>${row('Cancel', `<button class="p" id="c-go">${old ? 'Save' : 'Add chart'}</button>`)}`);
  const read = () => $('c-r').value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).split('\n').map(l => l.trim().match(/^(.*?)[\s:=,\t]+(-?[\d,]*\.?\d+)\s*%?$/)).filter(Boolean).map(m => [m[1].slice(0, 40), +m[2].replace(/,/g, '')]).slice(0, 24);
  const draw = () => { const rows = read(); $('c-go').disabled = !rows.length; $('c-v').innerHTML = rows.length ? `<img alt="Preview of the chart" src="${Draw.picture({ chart: { type: $('c-k').value, rows } })}">` : 'Write a name and a number on each line, such as Food: 40'; };
  $('c-r').oninput = $('c-k').onchange = draw; draw();
  $('c-go').onclick = () => { const chart = { type: $('c-k').value, rows: read() }; dlg.close(); if (old) return change(() => old.chart = chart); add([node('Chart', 'topic', [], { chart })]); edit(sel, 1); };
}
function relation(i) {
  const r = map.rel[i]; if (!r) return;
  open(`<h2>Connection</h2><label for="r-t">Words on the line, if any</label><input type="text" id="r-t" dir="auto" maxlength="80" value="${esc(r.t)}" placeholder="For example: leads to">${row('Cancel', '<button class="p" id="r-go">Save</button><button id="r-turn">Turn around</button><button id="r-del">Remove connection</button>')}`);
  $('r-go').onclick = () => { const t = $('r-t').value.trim(); dlg.close(); if (t !== r.t) change(() => r.t = t); };
  $('r-t').onkeydown = e => { if (e.key === 'Enter') $('r-go').click(); };
  $('r-turn').onclick = () => { dlg.close(); change(() => { [r.a, r.b] = [r.b, r.a]; }); }; $('r-del').onclick = () => { dlg.close(); change(() => map.rel.splice(i, 1)); };
}
const tidyUp = () => { stop(); change(tidy); layout(); fit(); };
function more() {
  const { p, n } = cur(), [html, wire] = tiles([...(isFlow() ? [['schema', 'Tidy up', tidyUp], ['flag', 'Start or end box', () => step('start')]] : []), ['bar_chart', n.chart ? 'Change the chart' : 'Chart', chartBox], ['image', 'Picture', () => $('pic').click()], ['content_copy', 'Copy', copy], ['content_cut', 'Cut', cut], ['content_paste', 'Paste', paste], ['control_point_duplicate', 'Duplicate', duplicate], ...(isFlow() ? [] : [['arrow_upward', 'Move up', () => move(-1)], ['arrow_downward', 'Move down', () => move(1)]]), ...(p && n.ch.length ? [['unfold_less', n.c ? 'Open branch' : 'Close branch', () => fold(n)]] : [])]);
  open(`<h2>More for this branch</h2>${html}${row()}`); wire();
}

let quran = null;
const arDigits = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const bare = s => String(s || '').toLowerCase().replace(/[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed]/g, '').replace(/[ٱأإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/\s+/g, ' ');
async function ayah() {
  open(`<h2>Insert an ayah</h2><p>Choose the surah and ayah, or search a few Arabic words. The text goes in exactly and cannot be edited by mistake.</p>
  <label for="q-s">Surah</label><select id="q-s"><option>Loading</option></select><label for="q-a">Ayah, or a range such as 1-5</label><input type="text" id="q-a" autocomplete="off">${row('Cancel', '<button class="p" id="q-go" disabled>Show ayah</button>')}
  <label for="q-t">Search words</label><input type="search" id="q-t" dir="rtl" lang="ar"><div class="res" id="q-r"></div><p><small>Quran text, Simple 1.1, unchanged.</small></p>`);
  try { if (!quran) { const r = await fetch('/static/data/quran.json'); if (!r.ok) throw 0; const q = await r.json(), s = q.suras.map(name => ({ name, ayat: [] })); q.ayat.forEach(a => s[a[0] - 1].ayat.push(a[2])); quran = s; } } catch { if ($('q-r')) $('q-r').textContent = 'The Quran text did not load. Check your connection and try again.'; return; }
  if (!$('q-s')) return; $('q-s').innerHTML = quran.map((s, i) => `<option value="${i}">${i + 1}. ${esc(s.name)}</option>`).join(''); $('q-go').disabled = false;
  const make = (s, a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(`${quran[s].ayat[i - 1]} ﴿${arDigits(i)}﴾`); return { t: o.join(' '), src: `${quran[s].name} ${s + 1}:${a}${b > a ? '-' + b : ''}` }; };
  const list = (found, none) => { $('q-r').innerHTML = found.map((x, i) => `<button data-i="${i}" lang="ar" dir="rtl">${esc(x.t)}<small dir="auto">${esc(srcShow(x.src))}</small></button>`).join('') || `<p>${none}</p>`; each('#q-r button', b => { const x = found[b.dataset.i]; dlg.close(); add([node(x.t, 'ayah', [], { src: x.src, lock: 1 })]); }); };
  const byNumber = () => {
    let s = +$('q-s').value; const m = $('q-a').value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).trim().match(/^(?:(\d+)\s*:\s*)?(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (m?.[1] && quran[m[1] - 1]) { s = m[1] - 1; $('q-s').value = s; } const len = quran[s].ayat.length, a = +m?.[2], b = +(m?.[3] || a);
    if (!m || a < 1 || b < a || b > len) return list([], `Give an ayah from 1 to ${len}.`); if (b - a > 9) return list([], 'Insert up to ten ayat at a time.'); list([make(s, a, b)]);
  };
  $('q-go').onclick = byNumber; $('q-a').onkeydown = e => { if (e.key === 'Enter') byNumber(); };
  $('q-t').oninput = () => { const w = bare($('q-t').value).trim(), found = []; if (w.length < 3) return $('q-r').textContent = ''; quran.forEach((s, i) => s.ayat.forEach((t, j) => { if (found.length < 30 && bare(t).includes(w)) found.push(make(i, j + 1, j + 1)); })); list(found, 'No ayah found with these words.'); };
}

const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
/* Opens a template. It is only saved once something is changed, so looking around leaves nothing behind. */
function template(t) {
  // enter() hides the dashboard before use() can fail, so a thrown error must
  // send the person back there instead of leaving a blank, dead canvas.
  const go = () => { try { enter(); use(Templates.make(t, branches()), null, 'owner'); address(); logUsage(t.id); } catch { home(); say('Could not open that. Please try again.'); } };
  t.deeni ? askView(go) : go();
}
// A one-time, hard-to-miss notice about where maps live (see the on-page
// .notice box too) - shown once per browser, tracked in the same mm:pref
// localStorage object as every other per-browser preference here.
function disclaimer() {
  open(`<h2>Please read before you start</h2><p>This tool has no account and no sign-in, and nothing you make is ever sent to our server.</p><ul class="notice-list"><li>Every map is kept only inside <b>this one browser</b>, on this one device.</li><li>Clearing this browser's history or site data, reinstalling it, or opening the tool on a different browser or device will lose every map here for good.</li><li>There is no account and no backup on our end, so a lost map cannot be recovered.</li><li>If a map matters to you, download a copy from the menu regularly and keep it somewhere safe.</li></ul><div class="interest-box"><p class="kicker">Optional - does not close this notice</p><div class="interest"><label for="w-email-d">Want maps saved to an account one day, instead of only this browser? Leave your email and we'll let you know if that's ever built.</label><input type="email" id="w-email-d" placeholder="you@example.com" aria-label="Email address"><button id="w-go-d">Notify me</button></div></div><div class="row final"><button data-x class="p">I understand, continue</button></div>`);
  $('w-go-d').onclick = () => interestSubmit($('w-email-d'), $('w-go-d'));
}
// Reusable email-capture dialog for the "let me know about per-user saving"
// ask on the home dashboard (see disclaimer() above for the one inside the
// first-visit notice). Never tied to a person's maps or usage.
function interestSignup() {
  open(`<h2>Get notified</h2><p>Mind Map has no accounts today - every map stays only in this browser (see the notice on the home page). Want maps saved to an account one day instead? Leave your email and we'll let you know if that's ever built.</p><div class="interest"><input type="email" id="w-email" placeholder="you@example.com" aria-label="Email address"><button id="w-go">Notify me</button></div>${row('Close')}`);
  $('w-go').onclick = () => interestSubmit($('w-email'), $('w-go'));
}
async function interestSubmit(inputEl, buttonEl) {
  const email = inputEl.value.trim();
  if (!email) return say('Please enter an email address.');
  buttonEl.disabled = true;
  try {
    const r = await fetch('/api/mindmap/interest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.detail || 'Could not save that.');
    inputEl.value = ''; inputEl.disabled = true; buttonEl.textContent = 'Thanks!';
  } catch (e) { buttonEl.disabled = false; say(e.message); }
}
function search() {
  open(`<h2>Find in map</h2><input type="search" id="s-q" aria-label="Words to find" dir="auto"><div class="list" id="s-r" style="margin-top:12px"></div>${row()}`);
  $('s-q').oninput = () => { const w = bare($('s-q').value).trim(), r = []; if (w) walk(map.root, n => { if ([n.t, n.src, n.note].some(x => bare(x).includes(w))) r.push(n); }); $('s-r').innerHTML = r.slice(0, 40).map(n => `<button data-g="${esc(n.id)}" dir="auto">${esc(n.t.slice(0, 120))}</button>`).join('') || (w ? '<p>Nothing found.</p>' : ''); each('[data-g]', b => { dlg.close(); goTo(b.dataset.g); }); };
  $('s-q').focus();
}
function goTo(i) { let opened = 0; (function f(n) { if (n.id === i) return true; const hit = n.ch.some(f); if (hit && n.c) { delete n.c; opened = 1; } return hit; })(map.root); sel = i; show(); if (opened) save(); if (vz < .7) zoom(.9 / vz); reveal(i); }
function outlineView() { const f = n => `<li><button data-g="${esc(n.id)}" dir="auto">${esc(n.t.replace(/\n/g, ' ').slice(0, 200)) || '…'}</button>${n.ch.length ? `<ul>${n.ch.map(f).join('')}</ul>` : ''}</li>`; open(`<h2>Outline</h2><ul class="tree">${f(map.root)}</ul>${row()}`); each('[data-g]', b => { dlg.close(); goTo(b.dataset.g); }); }
async function historyView() {
  open('<h2>Earlier versions</h2><p>Loading…</p>'); let v = [];
  try { if (id && !Store.isLocal(id)) v = (await Store.versions(id)).versions; } catch (e) { say(e.message); } if (!dlg.open) return;
  open(`<h2>Earlier versions</h2><p>${v.length ? 'Choose one to bring it back. You can undo this.' : 'No earlier versions yet. One is kept about every ten minutes while you work.'}</p><div class="list">${v.map(x => `<button data-r="${+x.rev}"><b dir="auto">${esc(x.title)}</b><small>Before the change on ${when(x.saved_at * 1000)}</small></button>`).join('')}</div>${row()}`);
  each('[data-r]', async b => { try { const old = cleanMap((await Store.version(id, b.dataset.r)).data); dlg.close(); change(() => map = old); fit(); say('Earlier version is back. Undo returns to the newer one.'); } catch (e) { say(e.message); } });
}
function settings() {
  open(`<h2>How this map looks</h2><label for="o-t">Colours</label><select id="o-t">${options(MM.themes, map.theme)}</select><label for="o-d">Layout</label><select id="o-d">${options(isFlow() ? MM.flowDirs : MM.layouts, map.dir)}</select><label for="o-l">Lines</label><select id="o-l">${options(MM.lines, map.line)}</select><label for="o-f">Arabic lettering</label><select id="o-f">${options(MM.fonts, map.font)}</select>${row('Done')}`);
  for (const [i, k] of [['o-t', 'theme'], ['o-d', 'dir'], ['o-l', 'line'], ['o-f', 'font']]) $(i).onchange = e => { change(() => map[k] = e.target.value); if (k === 'dir' && isFlow()) { tidy(); layout(); save(); } document.fonts.ready.then(() => { layout(); fit(); }); };
}
function deeniSettings() {
  open(`<h2>Perspective and branches</h2><label for="v-v">Perspective</label><select id="v-v">${options(MM.views, viewKey())}</select><label for="v-b">Branches it adds, one per line</label><p>Start a line with ${Object.values(MM.kinds).map(k => k[0]).join(', ')} and a colon to set its type.</p><textarea id="v-b" dir="auto" style="min-height:200px">${esc(branches())}</textarea>${row('Close', '<button class="p" id="v-go">Save branches</button><button id="v-r">Put back the original</button>')}`);
  $('v-v').onchange = e => { pref.view = e.target.value; savePref(); $('v-b').value = branches(); };
  const set = v => { pref.lenses = { ...pref.lenses, [viewKey()]: v }; savePref(); say('Saved in this browser.'); }; $('v-go').onclick = () => set($('v-b').value.trim()); $('v-r').onclick = () => { set(''); $('v-b').value = branches(); };
}
const KEYS = [['Tab', 'Add a branch or next step'], ['Enter', 'Add one beside it'], ['F2 or typing', 'Edit the words'], ['Shift + Enter', 'New line while editing'], ['Delete', 'Delete the branch'], ['Arrows', 'Move around the map'], ['Alt + Up or Down', 'Move the branch up or down'], ['Space', 'Close or open the branch'], ['Ctrl + Z, Ctrl + Y', 'Undo, redo'], ['Ctrl + C, X, V, D', 'Copy, cut, paste, duplicate'], ['Ctrl + F', 'Find']];
const help = () => { open(`<h2>Help</h2><p>Tap a branch to select it, tap twice to edit it. Drag it onto another branch to move it there. Drag the empty space to move the map, and pinch or scroll to zoom.</p><p>Your maps stay in this browser only and are never sent anywhere. Download a copy from the menu if you want to keep one or move it to another device.</p><h2>Keyboard</h2><div class="list">${KEYS.map(k => `<div style="justify-content:space-between"><span>${k[1]}</span><kbd>${k[0]}</kbd></div>`).join('')}</div>${row()}`); };
function menu() {
  const [html, wire] = tiles([['slideshow', 'Present slides', present], ['smart_display', 'Play as a display', () => play()], ['school', 'Learn: cards and quiz', learn], ['format_list_bulleted', 'Outline', outlineView], ['search', 'Find', search], ...(canEdit() ? [['tune', 'Colours and layout', settings], ['mosque', 'Deeni tools', deeni], ...(isFlow() ? [['schema', 'Tidy up', tidyUp]] : []), ['history', 'Earlier versions', historyView]] : []), ...(isFlow() ? [] : [['unfold_less', 'Close all branches', () => foldAll(1)], ['unfold_more', 'Open all branches', () => foldAll(0)]]), ['upload_file', 'Import', importView], ['download', 'Download or print', exportView], ['home', 'My maps and templates', home], ['help', 'Help and shortcuts', help]]);
  open(`<h2>Menu</h2>${html}<p style="margin-top:16px"><a href="/">All Lisan al-Dawat tools</a></p>${row()}`); wire();
}

/* ---------- files ---------- */
async function bring(input, name) {
  // A download of every map comes back as separate maps.
  let all = null; try { all = JSON.parse(input instanceof Blob ? await input.text() : input).maps; } catch {}
  if (Array.isArray(all)) { let n = 0; for (const x of all) try { Store.save(null, cleanMap(x)); n++; } catch {} dlg.close(); home(); return say(n === 1 ? '1 map imported.' : `${n} maps imported.`); }
  try { const m = await Files.parse(input, name); dlg.close(); begin(m); say('Imported as a new map.'); } catch { say('That could not be read as a mind map.'); } }
function importView() {
  open(`<h2>Import</h2><p>WiseMapping, FreeMind or Freeplane (.mm), XMind, OPML, an indented list, or a backup from here. It opens as a new map.</p>${row('Close', '<button class="p" id="i-f">Choose a file</button>')}<label for="i-t">Or paste a list</label><textarea id="i-t" dir="auto" placeholder="Topic&#10;  First point&#10;    Detail&#10;  Second point"></textarea><div class="row"><button id="i-go">Make a mind map</button><button id="i-flow">Make a workflow</button></div><p><small>For a workflow, write one step per line. End a line with ? for a decision. To choose the arrows yourself, write lines such as Approved? -> Do the work: Yes</small></p>`);
  $('i-f').onclick = () => $('file').click(); $('i-go').onclick = () => $('i-t').value.trim() ? bring($('i-t').value, 'Imported map') : $('i-t').focus();
  $('i-flow').onclick = () => { const f = Files.fromSteps($('i-t').value); if (!f) return $('i-t').focus(); dlg.close(); begin(f); };
}
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) bring(f, f.name); };
function exportView() {
  const [html, wire] = tiles([['image', 'Picture (PNG)', async () => Files.download(map.title + '.png', await png())], ['picture_as_pdf', 'Print or save as PDF', pdf], ['notes', 'Outline text', () => Files.download(map.title + '.md', Files.outline(map), 'text/markdown')], ['account_tree', 'FreeMind file, for other mind map apps', () => Files.download(map.title + '.mm', Files.freemind(map), 'text/xml')], ['save', 'Full backup', () => Files.download(map.title + '.json', JSON.stringify(map), 'application/json')]]);
  open(`<h2>Download or print</h2>${html}${row()}`); wire();
}
/* One page exactly the size of the map, so nothing is cut and text stays sharp. */
function pdf() {
  stop(); if (dlg.open) dlg.close(); const [a, b, c, d] = bounds(), k = Math.min(1, 4800 / Math.max(c - a + 80, d - b + 80)), w = Math.ceil((c - a + 80) * k), h = Math.ceil((d - b + 80) * k), keep = [vx, vy, vz], css = document.createElement('style');
  css.textContent = `@media print { @page { size: ${w}px ${h}px; } html, body { width: ${w}px; height: ${h - 1}px; } }`; document.head.append(css); view.style.setProperty('--pw', w + 'px'); view.style.setProperty('--ph', h - 1 + 'px');
  vz = k; vx = (40 - a) * k; vy = (40 - b) * k; camera(); const title = document.title; document.title = map.title;
  addEventListener('afterprint', () => { css.remove(); document.title = title; [vx, vy, vz] = keep; camera(); }, { once: true }); print();
}
async function png() {
  await document.fonts.ready; const [a, b, c, d] = bounds(), m = 40, S = Math.min(2, 7000 / Math.max(c - a + 80, d - b + 80)), cv = document.createElement('canvas'), g = cv.getContext('2d'), css = getComputedStyle(view);
  cv.width = (c - a + 2 * m) * S; cv.height = (d - b + 2 * m) * S; g.scale(S, S); g.fillStyle = css.backgroundColor; g.fillRect(0, 0, cv.width, cv.height); g.translate(m - a, m - b);
  const lines = () => $('links').querySelectorAll('path').forEach(p => { const s = getComputedStyle(p), q = new Path2D(p.getAttribute('d')); g.setLineDash(s.strokeDasharray === 'none' ? [] : [7, 5]); if (s.fill !== 'none') { g.fillStyle = s.fill; g.fill(q); } if (s.stroke !== 'none') { g.strokeStyle = s.stroke; g.lineWidth = parseFloat(s.strokeWidth); g.stroke(q); } });
  /* Words are placed line by line where the page itself put them, which keeps Arabic joining and wrapping right. */
  const words = (x, box, p) => {
    const s = getComputedStyle(x), T = x.firstChild; if (!T?.data) return; g.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; g.fillStyle = s.color; const lines = [];
    for (const w of T.data.matchAll(/\S+/g)) { const r = document.createRange(); r.setStart(T, w.index); r.setEnd(T, w.index + w[0].length); const q = [...r.getClientRects()]; if (!q.length) continue; const y = (q[0].top + q[0].height / 2 - box.top) / vz, lo = Math.min(...q.map(o => o.left)), hi = Math.max(...q.map(o => o.right)), L = lines.at(-1); if (L && Math.abs(L.y - y) < 4) { L.t += ' ' + w[0]; L.lo = Math.min(L.lo, lo); L.hi = Math.max(L.hi, hi); } else lines.push({ y, t: w[0], lo, hi }); }
    for (const L of lines) { const r = isRtl(L.t); g.direction = r ? 'rtl' : 'ltr'; g.textAlign = r ? 'right' : 'left'; const f = g.measureText('x'); g.fillText(L.t, p.x + ((r ? L.hi : L.lo) - box.left) / vz, p.y + L.y + (f.fontBoundingBoxAscent - f.fontBoundingBoxDescent) / 2); if (s.textDecorationLine === 'line-through') g.fillRect(p.x + (L.lo - box.left) / vz, p.y + L.y, (L.hi - L.lo) / vz, 1); else if (s.textDecorationLine === 'underline') g.fillRect(p.x + (L.lo - box.left) / vz, p.y + L.y + f.fontBoundingBoxDescent, (L.hi - L.lo) / vz, 1); }
  };
  const flat = []; walk(map.root, n => flat.push(n)); flat.sort((a, b) => (b.sh === 'zone') - (a.sh === 'zone'));
  // Areas go behind the arrows, everything else in front.
  for (const n of flat) { if (n.sh === 'zone') { const p = pos.get(n.id), s = getComputedStyle(els.get(n.id)); if (!p) continue; g.fillStyle = s.backgroundColor; g.beginPath(); g.roundRect(p.x, p.y, p.w, p.h, n.rd ? Math.min(p.w, p.h) / 2 : 12); g.fill(); } }
  lines();
  flat.forEach(n => {
    const p = pos.get(n.id); if (!p) return; const e = els.get(n.id), s = getComputedStyle(e), box = e.getBoundingClientRect(), bw = parseFloat(s.borderBottomWidth), R = Math.min(n.rd ? 1e4 : parseFloat(s.borderTopLeftRadius) || 0, p.h / 2, p.w / 2);
    g.setLineDash([]); if (n.sh !== 'zone') { g.fillStyle = s.backgroundColor; g.beginPath(); g.roundRect(p.x, p.y, p.w, p.h, R); g.fill(); }
    if (SHAPES[n.sh]) { const o = getComputedStyle(e.querySelector('.sv path')), q = new Path2D(); q.addPath(new Path2D(SHAPES[n.sh]), new DOMMatrix([p.w / 100, 0, 0, p.h / 100, p.x, p.y])); g.fillStyle = o.fill; g.fill(q); g.strokeStyle = o.stroke; g.lineWidth = 1.8; g.stroke(q); }
    g.strokeStyle = s.borderBottomColor; g.setLineDash(s.borderBottomStyle === 'dashed' ? [5, 4] : []);
    if (s.borderTopWidth === '0px') { g.lineWidth = bw; g.beginPath(); g.moveTo(p.x, p.y + p.h - bw / 2); g.lineTo(p.x + p.w, p.y + p.h - bw / 2); g.stroke(); }
    else for (const o of n.k === 'ayah' ? [.7, 3.3] : [bw / 2]) { g.lineWidth = n.k === 'ayah' ? 1.3 : bw; g.beginPath(); g.roundRect(p.x + o, p.y + o, p.w - 2 * o, p.h - 2 * o, Math.max(0, R - o)); g.stroke(); }
    g.setLineDash([]);
    if (n.k === 'amal') { const x = e.dir === 'rtl' ? p.x + p.w - 29 : p.x + 13; g.lineWidth = 2; g.strokeStyle = g.fillStyle = css.getPropertyValue('--acc'); g.strokeRect(x, p.y + 12, 15, 15); if (n.done) g.fillRect(x, p.y + 12, 15, 15); }
    const at = x => { const r = x.getBoundingClientRect(); return [p.x + (r.left - box.left) / vz, p.y + (r.top - box.top) / vz, r.width / vz, r.height / vz]; };
    e.querySelectorAll('.m .ms').forEach(x => { const [X, Y, w] = at(x); g.font = `${w}px "Material Symbols Outlined"`; g.fillStyle = getComputedStyle(x).color; g.direction = 'ltr'; g.textAlign = 'left'; const f = g.measureText(x.textContent); g.fillText(x.textContent, X, Y + w / 2 + (f.fontBoundingBoxAscent - f.fontBoundingBoxDescent) / 2); });
    const pic = e.querySelector('.p'); if (!pic.hidden && pic.complete) g.drawImage(pic, ...at(pic)); words(e.querySelector('.t'), box, p); if (!e.querySelector('.s').hidden) words(e.querySelector('.s'), box, p);
  });
  g.setLineDash([]); world.querySelectorAll('.rl').forEach(l => { if (l.textContent === '…') return; const s = getComputedStyle(l); g.font = `${s.fontSize} ${s.fontFamily}`; g.direction = isRtl(l.textContent) ? 'rtl' : 'ltr'; g.textAlign = 'center'; const x = parseFloat(l.style.left), y = parseFloat(l.style.top), w = l.offsetWidth, h = l.offsetHeight; g.fillStyle = s.backgroundColor; g.strokeStyle = s.borderColor; g.lineWidth = 1.5; g.beginPath(); g.roundRect(x - w / 2, y - h / 2, w, h, 13); g.fill(); g.stroke(); g.fillStyle = s.color; g.fillText(l.textContent, x, y + 4, w - 12); });
  return new Promise(r => cv.toBlob(r, 'image/png'));
}

/* ---------- presenting: one slide per branch that has something under it ---------- */
let slides = [], at = 0;
let showKey = () => {};
const curtain = (keys, full) => { showKey = keys; $('show').hidden = false; $('show').style.setProperty('--ar', MM.fonts[map.font][1]); if (full) document.documentElement.requestFullscreen?.().catch(() => {}); };
const flowOrder = () => { const by = new Map(map.root.ch.map(n => [n.id, n])); return Flow.read(map).order.map(i => by.get(i)).filter(n => n.sh !== 'zone'); };
function present() {
  slides = []; if (isFlow()) flowOrder().forEach(n => slides.push({ n, path: [], next: map.rel.filter(r => r.a === n.id).map(r => ({ ...find(r.b).n, t: (r.t ? r.t + ': ' : 'Next: ') + find(r.b).n.t })) }));
  else (function f(n, path) { if (n === map.root || n.ch.length || n.note || Draw.picture(n)) slides.push({ n, path }); n.ch.forEach(c => f(c, [...path, n])); })(map.root, []); at = 0; if (!slides.length) return; curtain(slideKey, true); slide();
}
function slide() {
  const { n, path, next } = slides[at], line = c => `<li dir="auto" class="${c.k === 'ayah' ? 'q' : ''}">${esc(c.t)}${c.src ? `<small dir="auto">${esc(srcShow(c.src))}</small>` : ''}</li>`, long = n.k === 'ayah' || n.t.length > 160;
  $('show').innerHTML = `<div class="in"><div><div class="path" dir="auto">${path.map(p => esc(p.t.split('\n')[0].slice(0, 60))).join(' / ')}</div>${long ? `<ul>${line(n)}</ul>` : `<h1 dir="auto">${esc(n.t)}</h1>`}${Draw.picture(n) ? `<img alt="" src="${Draw.picture(n)}">` : ''}${n.src && !long ? `<small dir="auto">${esc(srcShow(n.src))}</small>` : ''}${n.note ? `<p dir="auto" style="white-space:pre-wrap;font-size:20px">${esc(n.note)}</p>` : ''}<ul>${(next || n.ch).map(line).join('')}</ul></div></div><nav><button id="p-b" ${at ? '' : 'disabled'}>Back</button><span>${at + 1} of ${slides.length}</span><button id="p-x">Finish</button><button id="p-n" ${at < slides.length - 1 ? '' : 'disabled'}>Next</button></nav>`;
  $('p-b').onclick = () => turn(-1); $('p-n').onclick = () => turn(1); $('p-x').onclick = presentEnd;
}
const turn = by => { if (slides[at + by]) { at += by; slide(); } };
const presentEnd = () => { $('show').hidden = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
const slideKey = e => { if (e.key === 'Escape') presentEnd(); else if (/^(ArrowRight|ArrowDown|PageDown| )$/.test(e.key)) { e.preventDefault(); turn(1); } else if (/^(ArrowLeft|ArrowUp|PageUp)$/.test(e.key)) { e.preventDefault(); turn(-1); } };

/* ---------- learning ---------- */
function learn() {
  stop(); const cards = Learn.cards(map).length, quiz = Learn.quiz(map).length, enough = map.root.ch.length > 1;
  const list = [['style', 'Flashcards', cards ? `${cards} cards from this map` : 'Add branches or notes first', cards, () => { curtain(endKey); Learn.runCards(map, presentEnd); }], ['quiz', 'Quiz', quiz ? `${quiz} questions` : 'Needs a few more branches', quiz, () => { curtain(endKey); Learn.runQuiz(map, presentEnd); }], ['visibility_off', 'Hide and recall', 'Boxes are covered. Remember, then tap to check.', enough, recall]];
  open(`<h2>Learn from this map</h2><div class="list">${list.map((x, i) => `<button data-i="${i}" ${x[3] ? '' : 'disabled'}><b>${icon(x[0])} ${x[1]}</b><small>${x[2]}</small></button>`).join('')}</div>${role === 'viewer' ? '' : '<p style="margin-top:14px">To write your own quiz, set a branch to Question in Details, add the answers under it, and mark the right ones in their Details.</p>'}${row()}`);
  each('.list [data-i]', b => { dlg.close(); list[b.dataset.i][4](); });
}
const endKey = e => { if (e.key === 'Escape') presentEnd(); };
function recall() {
  stop(); mode = 'recall'; shown = new Set(); walk(map.root, n => shown.add(n.id)); covered = new Set([...shown].filter(i => { const g = find(i); return g.p && g.n.sh !== 'zone' && (isFlow() ? g.n !== flowOrder()[0] : g.d > 1 || !g.p.ch.some(c => c.ch.length)); }));
  const all = new Set(covered); show(); fit();
  $('play').innerHTML = '<span>Tap a box to check it</span><button id="y-all">Show all</button><button id="y-hide">Hide again</button><button id="y-end">Finish</button>'; $('play').hidden = false;
  $('y-all').onclick = () => { covered.clear(); show(); }; $('y-hide').onclick = () => { covered = new Set(all); show(); }; $('y-end').onclick = leave;
}

/* ---------- display: the map draws itself, piece by piece, for a screen or TV ---------- */
let playing = null;
function play(loop = pref.loop) {
  stop(); if (dlg.open) dlg.close(); mode = 'play'; playing = { at: 0, run: true, loop, seen: Date.now(), timer: 0 };
  $('play').innerHTML = `<button id="y-b" aria-label="Back">${icon('skip_previous')}</button><button id="y-p" aria-label="Pause or play"></button><button id="y-n" aria-label="Next">${icon('skip_next')}</button><select id="y-s" aria-label="Speed"><option value="1.7">Slow</option><option value="1">Normal</option><option value="0.55">Fast</option></select><button id="y-l">${icon('repeat')}Repeat</button><button id="y-end">Finish</button>`; $('play').hidden = false;
  $('y-s').value = pref.pace || '1'; $('y-s').onchange = e => { pref.pace = e.target.value; savePref(); scene(); };
  $('y-b').onclick = () => { playing.at = Math.max(0, playing.at - 1); scene(); }; $('y-n').onclick = () => { playing.at++; scene(); };
  $('y-p').onclick = () => { playing.run = !playing.run; scene(); }; $('y-l').onclick = () => { playing.loop = pref.loop = !playing.loop; savePref(); scene(); }; $('y-end').onclick = leave;
  document.documentElement.requestFullscreen?.().catch(() => {}); navigator.wakeLock?.request('screen').then(w => { if (mode === 'play') playing.wake = w; else w.release(); }).catch(() => {});
  awake(); scene();
}
const order = () => { if (isFlow()) return flowOrder(); const l = []; walk(map.root, n => l.push(n)); return l; };
async function scene() {
  const p = playing, list = order(); clearTimeout(p.timer); if (!list.length) return leave();
  if (p.at > list.length) { if (!p.loop) { p.at = list.length; p.run = false; } else { p.at = 0; await renew(p); if (playing !== p) return; return scene(); } }
  const end = p.at === list.length, n = end ? null : list[p.at];
  shown = new Set(list.slice(0, p.at + 1).map(x => x.id)); if (isFlow()) map.root.ch.forEach(x => { if (x.sh === 'zone') shown.add(x.id); }); latest = n?.id || '';
  show(); world.classList.add('glide'); if (end) fit(true); else focusOn(n);
  $('y-p').innerHTML = icon(p.run ? 'pause' : 'play_arrow'); $('y-l').setAttribute('aria-pressed', !!p.loop);
  if (p.run) p.timer = setTimeout(() => { p.at++; scene(); }, (end ? 6000 : 1500 + Math.min(12000, n.t.length * 45) + (Draw.picture(n) ? 2500 : 0)) * +(pref.pace || 1));
}
/* Before each repeat, a shared or saved map is read again, so a screen shows new notices by itself. */
async function renew(p) {
  if (!id || Store.isLocal(id) || Store.index[id]?.dirty || Date.now() - p.seen < 60000) return; p.seen = Date.now(); const rev = Store.index[id]?.rev;
  try { const got = await Store.open(id); if (playing === p && got.rev !== rev) { map = cleanMap(got.data); role = got.role; cur(); } } catch {}
}
function focusOn(n) {
  const a = pos.get(n.id), from = isFlow() ? map.rel.filter(r => r.b === n.id && shown.has(r.a)).map(r => r.a)[0] : find(n.id).p?.id, b = pos.get(from) || a, W = view.clientWidth, H = view.clientHeight;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.max(a.x + a.w, b.x + b.w) - x, h = Math.max(a.y + a.h, b.y + b.h) - y; vz = Math.max(.3, Math.min(2.2, W * .8 / w, H * .6 / h));
  // When both do not fit at a readable size, the new one matters more.
  const one = vz < .75; if (one) vz = Math.min(1.6, W * .8 / a.w, H * .6 / a.h); vx = W / 2 - (one ? a.x + a.w / 2 : x + w / 2) * vz; vy = H / 2 - (one ? a.y + a.h / 2 : y + h / 2) * vz; camera();
}
let quiet = 0; const awake = () => { $('play').classList.remove('idle'); clearTimeout(quiet); quiet = setTimeout(() => { if (mode === 'play' && playing.run) $('play').classList.add('idle'); }, 3500); };
addEventListener('pointermove', awake); addEventListener('pointerdown', awake);
function leave() {
  clearTimeout(playing?.timer); playing?.wake?.release().catch(() => {}); playing = null; mode = ''; shown = covered = null; latest = ''; world.classList.remove('glide'); $('play').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); show(); fit();
}
function modeKey(e) { awake(); if (e.key === 'Escape') leave(); else if (mode === 'play') { if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); $('y-p').click(); } else if (e.key === 'ArrowRight') $('y-n').click(); else if (e.key === 'ArrowLeft') $('y-b').click(); } }

/* ---------- buttons, saving, start ---------- */
$('b-maps').onclick = home; $('h-imp').onclick = importView; $('b-find').onclick = search; $('b-menu').onclick = menu;
$('b-undo').onclick = () => rewind(undo, redo); $('b-redo').onclick = () => rewind(redo, undo);
$('z-in').onclick = () => zoom(1.25); $('z-out').onclick = () => zoom(.8); $('z-fit').onclick = () => fit(true);
$('title').onchange = e => change(() => map.title = e.target.value.trim() || 'Untitled map');
$('need').onclick = () => { const m = []; walk(map.root, n => { if (MM.needSource.includes(n.k) && !n.src) m.push(n.id); }); goTo(m[(m.indexOf(sel) + 1) % m.length]); details(); $('f-src').focus(); };
$('b-copy').onclick = () => { const m = JSON.parse(JSON.stringify(map)); m.title = `${m.title} (copy)`.slice(0, 120); if (embed) return window.open(location.pathname + '?m=' + id, '_blank', 'noopener'); begin(m); say('This copy is yours. Change it as you like.'); };

Store.on.state = () => { if (map) state(); };
Store.on.moved = (was, now) => { if (id === was) { id = now; Store.write('mm:last', id); address(); state(); } };
Store.on.problem = say;
/* The same map changed in another tab of this browser. */
Store.on.changed = i => { if (i === id && !editing && !mode && Store.body(i)) { const keep = [vx, vy, vz], s = sel; use(Store.body(i), i, Store.index[i].role); if (find(s)) sel = s; [vx, vy, vz] = keep; camera(); show(); } };
Store.on.conflict = i => {
  if (i !== id) return Store.settle(i, 'both').catch(() => {});
  open(`<h2>This map was changed somewhere else</h2><p>It was saved from another device or by someone else while you were working. What should happen to your changes?</p><div class="list"><button data-h="both"><b>Keep both</b><small>Your version becomes a separate map, and this one shows the other changes.</small></button><button data-h="mine"><b>Use mine</b><small>Replaces the other changes. They stay under Earlier versions if ten minutes have passed since the last one was kept.</small></button><button data-h="theirs"><b>Use the other version</b><small>Your last changes are dropped.</small></button></div>`);
  each('[data-h]', async b => { dlg.close(); try { await Store.settle(i, b.dataset.h); if (b.dataset.h !== 'mine') use(Store.body(i), i, Store.index[i].role); } catch (e) { say(e.message); } });
};
/* Coming back to the tab picks up changes made on another device. */
let looked = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { stop(); Store.flush(); return; }
  if (mode || !id || Store.isLocal(id) || Store.index[id]?.dirty || Date.now() - looked < 5000) return; looked = Date.now(); const was = id, rev = Store.index[id]?.rev;
  try { const got = await Store.open(id); if (was === id && !editing && !mode && !Store.index[id].dirty && got.rev !== rev) { const keep = [vx, vy, vz], s = sel; use(got.data, id, got.role); sel = find(s) ? s : map.root.id; [vx, vy, vz] = keep; camera(); show(); } } catch {}
});
const sample = () => ({ title: 'Sample map', theme: 'colorful', root: node('Your ideas\non one page', 'topic', [
  node('Mind maps', 'topic', [node('Break a subject into branches'), node('Add colours, icons and pictures'), node('Join two ideas with a line')], { side: 1, ic: ['lightbulb'] }),
  node('Workflows', 'topic', [node('Steps, decisions and arrows'), node('Move the boxes anywhere')], { side: 1, ic: ['flag'] }),
  node('Displays', 'topic', [node('Play a map on a screen or TV'), node('It repeats and shows your latest changes')], { side: 1, ic: ['groups'] }),
  node('Learning', 'topic', [node('Flashcards and quizzes from any map'), node('Cover the boxes and test yourself')], { side: -1, ic: ['school'] }),
  node('Deeni tools', 'topic', [node('Insert exact ayat'), node('Keep the source with every quote')], { side: -1, ic: ['mosque'] }),
  node('Try it now', 'amal', [node('Change any words here', 'amal'), node('Download a copy', 'amal')], { side: -1 })]) });
const ask = new URLSearchParams(location.search), hash = location.hash.slice(1), embed = ask.has('embed');
new ResizeObserver(() => { const w = view.clientWidth; if (map && !editing && w !== view.seen) { view.seen = w; if (mode === 'play') scene(); else fit(); } }).observe(view);
(async () => {
  const wanted = /^[\w-]{10,40}$/.test(ask.get('m') || '') ? ask.get('m') : '', edit = /^e=[\w-]{20,64}$/.test(hash) ? hash.slice(2) : '';
  // Secret parts leave the address bar at once, so copying the address never gives them away.
  if (hash) history.replaceState(null, '', location.pathname + location.search);
  document.body.classList.toggle('embed', embed);
  Object.assign(Home.on, {
    say, branches, make: template, gone: i => { if (i === id) { id = null; use(sample(), null, 'owner'); } },
    async open(i) { enter(); if (!await openMap(i)) home(); },
    async copy(i) { try { const d = (await Store.open(i)).data; d.title = `${d.title} (copy)`.slice(0, 120); begin(d); } catch (e) { say(e.message); } },
  });
  if ($('h-interest')) $('h-interest').onclick = interestSignup;
  if ($('t-go')) {
    const tGo = $('t-go'), tMenu = $('t-menu');
    const closeTools = () => { tMenu.hidden = true; tGo.setAttribute('aria-expanded', 'false'); };
    tGo.onclick = e => { e.stopPropagation(); const open = tMenu.hidden; if (open) { tMenu.hidden = false; tGo.setAttribute('aria-expanded', 'true'); } else closeTools(); };
    document.addEventListener('click', e => { if (!tMenu.hidden && !tMenu.contains(e.target) && e.target !== tGo) closeTools(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeTools(); });
  }
  if (!pref.seenWarn && !embed) { pref.seenWarn = 1; savePref(); disclaimer(); }
  const wish = Templates.get(ask.get('t')), start = async () => { use(sample(), null, 'owner'); if (wanted) { Home.hide(); if (!await openMap(wanted, edit)) { if (!embed) home(); if (!(Store.who && Store.isLocal(wanted))) say('That map could not be opened. It may be private or deleted.'); } } else if (wish) template(wish); else Home.show(sample()); };
  addEventListener('popstate', async () => { const m = new URLSearchParams(location.search).get('m'); if (dlg.open) dlg.close(); if (m && history.state?.ed) { Home.hide(); if (m !== id) await openMap(m); else show(); } else home(); });
  await start();
  if (wanted && id === wanted) { if (ask.has('play')) play(true); else if (ask.has('learn')) learn(); }
  Store.flush(); document.fonts.ready.then(() => { layout(); if (mode === 'play') scene(); else fit(); });
})();
})();
