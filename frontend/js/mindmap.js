/* Mind Map tool: drawing, editing, dialogs. Lists are in mindmap-data.js,
   saving in mindmap-store.js, file formats in mindmap-files.js. */
(() => {
const view = $('view'), world = $('world'), dlg = $('dlg');
const touch = matchMedia('(pointer: coarse)').matches;
let map, id = null, role = 'owner', sel;            // open map, its saved id, what this person may do, selected node id
let vx = 0, vy = 0, vz = 1;                         // camera
let undo = [], redo = [], editing = null, joining = null;
const els = new Map(); let pos = new Map();
const pref = Store.read('mm:pref', {}), savePref = () => Store.write('mm:pref', pref);
const canEdit = () => role !== 'viewer';
const icon = name => `<i class="ms" aria-hidden="true">${name}</i>`;
// A reference such as 1:1-2 after an Arabic name would otherwise show its numbers backwards.
const srcShow = s => String(s || '').replace(/\d[\d:–-]*\d/g, '\u2066$&\u2069');
const say = m => { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(say.t); say.t = setTimeout(() => $('toast').hidden = true, 3800); };
const find = i => { let r = null; walk(map.root, (n, p, d) => { if (n.id === i) r = { n, p, d }; }); return r; };
const cur = () => find(sel) || (sel = map.root.id, find(sel));
const freshIds = n => ({ ...JSON.parse(JSON.stringify(n)), id: uid(), ch: n.ch.map(freshIds) });

/* ---------- opening and changing ---------- */
function use(data, mapId, mapRole) {
  stop(); map = cleanMap(data); id = mapId; role = mapRole || 'owner'; undo = []; redo = []; sel = map.root.id;
  joinEnd(); els.forEach(e => e.remove()); els.clear();
  if (id) Store.write('mm:last', id);
  address(); show(); fit();
}
const address = () => history.replaceState(null, '', location.pathname + (id && !Store.isLocal(id) ? '?m=' + id + (embed ? '&embed=1' : '') : ''));
const save = () => { if (canEdit()) { id = Store.save(id, map); Store.write('mm:last', id); } };
function change(f) {
  if (!canEdit()) return say('You are viewing this map. Make your own copy to change it.');
  undo.push(JSON.stringify(map)); if (undo.length > 100) undo.shift(); redo = [];
  f(); prune(); show(); save();
}
const prune = () => { const ids = new Set(); walk(map.root, n => ids.add(n.id)); map.rel = map.rel.filter(r => ids.has(r.a) && ids.has(r.b)); };
function step(from, to) { stop(); if (!from.length || !canEdit()) return; to.push(JSON.stringify(map)); map = JSON.parse(from.pop()); cur(); show(); save(); }
async function openMap(mapId, edit) {
  try { const got = await Store.open(mapId, edit); use(got.data, mapId, got.role); if (got.offline) say('No internet. This is the copy kept in this browser.'); return true; }
  catch (e) { say(e.message); return false; }
}
function begin(m) { use(m, null, 'owner'); save(); address(); }

/* ---------- drawing ---------- */
const sideOf = c => map.dir === 'right' ? 1 : map.dir === 'left' ? -1 : c.side || 1;
function show() {
  view.className = `${map.theme}${joining ? ' join' : ''}`;
  view.style.setProperty('--ar', MM.fonts[map.font][1]);
  let missing = 0; const live = new Set();
  walk(map.root, n => { if (MM.needSource.includes(n.k) && !n.src) missing++; });
  (function draw(n, d) {
    live.add(n.id);
    let e = els.get(n.id);
    if (!e) {
      e = document.createElement('div'); e.dataset.id = n.id;
      e.innerHTML = '<div class="m"></div><img class="p" alt="" draggable="false" hidden><div class="t" dir="auto"></div><span class="s"></span>';
      world.append(e); els.set(n.id, e);
    }
    const [marks, pic, text, under] = e.children, right = isRtl(n.t), need = MM.needSource.includes(n.k) && !n.src;
    e.className = ['n', n.k, 'd' + Math.min(d, 2), n.sz && 'sz-' + n.sz, n.sh && 'sh-' + n.sh, n.id === sel && 'sel', n.done && 'done'].filter(Boolean).join(' ');
    const c = MM.colors[n.col] || ['', '', '']; e.style.background = c[0]; e.style.borderColor = c[1]; e.style.color = c[2];
    if (editing !== n.id && text.textContent !== n.t) text.textContent = n.t;
    e.dir = right ? 'rtl' : 'ltr'; text.lang = right ? 'ar' : 'en';
    const key = (n.ic || []).join() + '|' + (n.url || '');
    if (marks.dataset.k !== key) {
      marks.dataset.k = key; marks.innerHTML = (n.ic || []).map(icon).join('') + (n.url ? `<a target="_blank" rel="noopener noreferrer" title="Open link">${icon('link')}</a>` : '');
      if (n.url) marks.lastChild.href = n.url;
    }
    if (n.img) { if (pic.src !== n.img) { pic.onload = layout; pic.src = n.img; } } pic.hidden = !n.img;
    under.className = 's' + (need ? ' need' : '');
    under.textContent = need ? `${MM.kinds[n.k][0]}, source needed` : [['topic', 'amal'].includes(n.k) ? '' : MM.kinds[n.k][0], srcShow(n.src), n.ok && 'checked', n.note && 'has a note'].filter(Boolean).join(' · ');
    under.hidden = !under.textContent;
    if (!n.c) n.ch.forEach(x => draw(x, d + 1));
  })(map.root, 0);
  for (const [i, e] of els) if (!live.has(i)) { e.remove(); els.delete(i); }
  layout();
  if (document.activeElement !== $('title')) $('title').value = map.title;
  $('title').readOnly = !canEdit();
  $('need').hidden = !missing || !canEdit(); $('need').textContent = missing === 1 ? '1 source missing' : `${missing} sources missing`;
  $('dock').hidden = !canEdit(); $('viewbar').hidden = canEdit();
  dock(); state();
}
function state() {
  $('b-undo').disabled = !undo.length || !canEdit(); $('b-redo').disabled = !redo.length || !canEdit();
  const s = Store.status(id);
  $('state').textContent = role === 'viewer' ? 'View only' : s === 'none' ? 'Sample, saved once you change it' : s === 'saved' ? 'Saved' : navigator.onLine ? 'Saving' : 'Kept in this browser until you are online';
}

function layout() {
  pos = new Map();
  const size = n => { const e = els.get(n.id); return [e.offsetWidth, e.offsetHeight]; }, kids = n => n.c ? [] : n.ch, spread = new Map();
  const [rw, rh] = size(map.root), down = map.dir === 'down', gap = down ? 20 : 14, sum = list => list.reduce((s, c) => s + spread.get(c), 0) + Math.max(0, list.length - 1) * gap;
  const measure = n => { kids(n).forEach(measure); spread.set(n, Math.max(size(n)[down ? 0 : 1], sum(kids(n)))); };
  measure(map.root);
  if (down) {
    const place = (n, cx, y) => {
      const [w, h] = size(n), list = kids(n); pos.set(n.id, { x: cx - w / 2, y, w, h, s: 0 });
      let x = cx - sum(list) / 2; if (document.dir !== 'rtl' && isRtl(map.root.t)) { x = cx + sum(list) / 2; for (const c of list) { place(c, x - spread.get(c) / 2, y + h + 56); x -= spread.get(c) + gap; } } else for (const c of list) { place(c, x + spread.get(c) / 2, y + h + 56); x += spread.get(c) + gap; }
    };
    place(map.root, 0, -rh / 2);
  } else {
    const stack = (list, x, cy, s) => { let y = cy - sum(list) / 2; for (const c of list) { place(c, x, y + spread.get(c) / 2, s); y += spread.get(c) + gap; } };
    const place = (n, x, cy, s) => { const [w, h] = size(n); pos.set(n.id, { x: s > 0 ? x : x - w, y: cy - h / 2, w, h, s }); stack(kids(n), s > 0 ? x + w + 52 : x - w - 52, cy, s); };
    pos.set(map.root.id, { x: -rw / 2, y: -rh / 2, w: rw, h: rh, s: 1 });
    for (const s of [1, -1]) stack(kids(map.root).filter(c => sideOf(c) === s), s * (rw / 2 + 64), 0, s);
  }
  let paths = '';
  world.querySelectorAll('.f, .rl').forEach(e => e.remove());
  walk(map.root, n => {
    const a = pos.get(n.id); if (!a) return;
    els.get(n.id).style.transform = `translate(${a.x}px, ${a.y}px)`;
    if (!n.c) n.ch.forEach(c => paths += `<path d="${branch(a, pos.get(c.id), n === map.root)}"/>`);
    if (n === map.root || !n.ch.length) return;
    const b = document.createElement('button'); let inside = -1; if (n.c) walk(n, () => inside++);
    b.className = 'f'; b.textContent = n.c ? inside : '–'; b.setAttribute('aria-label', n.c ? 'Open branch' : 'Close branch');
    b.style.left = (a.s ? (a.s > 0 ? a.x + a.w + 3 : a.x - 29) : a.x + a.w / 2 - 13) + 'px'; b.style.top = (a.s ? a.y + a.h / 2 - 13 : a.y + a.h + 3) + 'px';
    b.onclick = () => fold(n); world.append(b);
  });
  map.rel.forEach((r, i) => {
    const a = pos.get(r.a), b = pos.get(r.b); if (!a || !b) return;
    const [p, q, c] = joinLine(a, b), angle = Math.atan2(q[1] - c[1], q[0] - c[0]), tip = s => `${q[0] - 12 * Math.cos(angle + s)} ${q[1] - 12 * Math.sin(angle + s)}`;
    paths += `<path class="rel" d="M${p} Q${c} ${q}"/><path class="tip" d="M${q} L${tip(.45)} L${tip(-.45)}Z"/>`;
    if (!r.t && !canEdit()) return;
    const l = document.createElement('button'); l.className = 'rl'; l.dir = 'auto'; l.textContent = r.t || '…'; l.setAttribute('aria-label', 'Connection: ' + (r.t || 'no label'));
    l.style.left = (p[0] + 2 * c[0] + q[0]) / 4 + 'px'; l.style.top = (p[1] + 2 * c[1] + q[1]) / 4 + 'px'; l.onclick = () => canEdit() && relation(i); world.append(l);
  });
  $('links').innerHTML = paths;
}
function branch(a, b, root) {
  let x1, y1, x2, y2;
  if (!b.s) { x1 = a.x + a.w / 2; y1 = a.y + a.h; x2 = b.x + b.w / 2; y2 = b.y; const m = (y1 + y2) / 2; return map.line === 'straight' ? `M${x1} ${y1}L${x2} ${y2}` : map.line === 'elbow' ? `M${x1} ${y1}V${m}H${x2}V${y2}` : `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`; }
  x1 = b.s > 0 ? a.x + a.w : a.x; y1 = a.y + a.h / 2; x2 = b.s > 0 ? b.x : b.x + b.w; y2 = b.y + b.h / 2;
  const m = (x1 + x2) / 2, from = root ? a.x + a.w / 2 : x1;
  return map.line === 'straight' ? `M${from} ${y1}L${x2} ${y2}` : map.line === 'elbow' ? `M${from} ${y1}H${m}V${y2}H${x2}` : `M${from} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`;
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
const bounds = () => {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9; const add = (x, y) => { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); };
  for (const p of pos.values()) { add(p.x, p.y); add(p.x + p.w, p.y + p.h); }
  for (const r of map.rel) { const x = pos.get(r.a), y = pos.get(r.b); if (x && y) { const [p, q, m] = joinLine(x, y); add((p[0] + 2 * m[0] + q[0]) / 4, (p[1] + 2 * m[1] + q[1]) / 4); } }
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
  sel = i; els.forEach((e, k) => e.classList.toggle('sel', k === i)); dock();
}
function edit(i, fresh) {
  if (!canEdit()) return;
  const { n } = find(i);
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
function add(nodes) { change(() => { const { n, d } = cur(); delete n.c; nodes.forEach(x => { if (d) delete x.side; else x.side = lighter(); n.ch.push(x); }); sel = nodes[0].id; }); reveal(sel); }
const guard = f => () => canEdit() ? f() : say('You are viewing this map. Make your own copy to change it.');
const child = guard(() => { stop(); add([node('')]); edit(sel, 1); });
const beside = guard(() => { stop(); const { n, p } = cur(); if (!p) return child(); change(() => { const x = node('', n.k === 'amal' ? 'amal' : 'topic', [], n.side ? { side: n.side } : {}); p.ch.splice(p.ch.indexOf(n) + 1, 0, x); sel = x.id; }); edit(sel, 1); });
const remove = guard(() => { stop(); const { n, p } = cur(); if (!p) return say('The main topic stays. Use My maps to delete the whole map.'); change(() => { const i = p.ch.indexOf(n); p.ch.splice(i, 1); sel = (p.ch[i] || p.ch[i - 1] || p).id; }); say('Deleted. Undo brings it back.'); });
function move(by) { stop(); const { n, p } = cur(); if (!p) return; const a = p.ch, i = a.indexOf(n); let j = i + by; if (p === map.root && map.dir === 'both') while (a[j] && sideOf(a[j]) !== sideOf(n)) j += by; if (a[j]) change(() => { [a[i], a[j]] = [a[j], a[i]]; }); }
function fold(n) { const f = () => n.c ? delete n.c : n.c = 1; if (canEdit()) change(f); else { f(); show(); } }
const foldAll = close => { const f = () => walk(map.root, (n, p, d) => { if (d && n.ch.length && close) n.c = 1; else delete n.c; }); canEdit() ? change(f) : (f(), show()); fit(); };
const copy = () => { stop(); Store.write('mm:clip', cur().n); say('Copied. Paste it here or in another map.'); };
const cut = () => { if (!cur().p) return say('The main topic cannot be cut.'); copy(); remove(); };
const paste = () => { stop(); const c = Store.read('mm:clip', null); if (!c) return say('Copy a branch first.'); add([freshIds(cleanMap({ root: c }).root)]); };
const duplicate = () => { stop(); const { n, p } = cur(); if (!p) return say('Use My maps to copy the whole map.'); change(() => { const x = freshIds(n); p.ch.splice(p.ch.indexOf(n) + 1, 0, x); sel = x.id; }); };
const join = () => { stop(); joining = sel; view.classList.add('join'); $('banner').innerHTML = 'Tap the branch to connect to<button>Cancel</button>'; $('banner').hidden = false; $('banner').lastChild.onclick = joinEnd; };
function joinEnd() { joining = null; view.classList.remove('join'); $('banner').hidden = true; }

const viewKey = () => MM.views[pref.view] ? pref.view : 'general', branches = () => pref.lenses?.[viewKey()] || MM.views[viewKey()].branches;
function askView(then) {
  if (MM.views[pref.view]) return then();
  open(`<h2>Whose perspective?</h2><p>This sets the branches and the kitab suggestions. You can change it later in the menu.</p><div class="list">${Object.entries(MM.views).map(([k, v]) => `<button data-v="${k}"><b>${v.name}</b><small>${v.about}</small></button>`).join('')}</div>${row('Cancel')}`);
  each('[data-v]', b => { pref.view = b.dataset.v; savePref(); dlg.close(); then(); });
}
const deeni = () => { stop(); askView(() => add(linesToNodes(branches()))); };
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

const DOCK = [['child', 'subdirectory_arrow_right', 'Branch', child], ['beside', 'playlist_add', 'Beside', beside], ['edit', 'edit', 'Edit', () => edit(sel)], ['style', 'palette', 'Style', () => style()], ['info', 'description', 'Details', () => details()], ['ayah', 'auto_stories', 'Ayah', () => ayah()], ['deeni', 'mosque', 'Deeni view', deeni], ['join', 'conversion_path', 'Connect', join], ['del', 'delete', 'Delete', remove], ['more', 'more_horiz', 'More', () => more()]];
$('dock').innerHTML = DOCK.map(d => `<button id="d-${d[0]}">${icon(d[1])}${d[2]}</button>`).join('');
DOCK.forEach(d => { const b = $('d-' + d[0]); b.onpointerdown = e => { if (e.pointerType === 'mouse') e.preventDefault(); }; b.onclick = d[3]; });
const dock = () => { const g = cur(); for (const i of ['beside', 'del']) $('d-' + i).disabled = !g.p; $('d-edit').disabled = !!g.n.lock; };

/* ---------- pointer and keys ---------- */
{
  const held = new Map(); let m = null, last = 0, lastId = '';
  view.addEventListener('pointerdown', e => {
    if (e.target.closest('button, a') || e.target.isContentEditable) return;
    held.set(e.pointerId, e); const n = e.target.closest('.n');
    if (held.size === 2) { if (m?.on && m.id) layout(); m = null; return; }
    if (!n) stop();
    m = { x: e.clientX, y: e.clientY, vx, vy, id: n?.dataset.id }; try { view.setPointerCapture(e.pointerId); } catch {}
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
    if (m.id && m.id !== map.root.id && !editing && canEdit() && !joining) {
      const el = els.get(m.id), p = pos.get(m.id); el.classList.add('drag'); el.style.transform = `translate(${p.x + dx / vz}px, ${p.y + dy / vz}px)`;
      const X = (e.clientX - r.left - vx) / vz, Y = (e.clientY - r.top - vy) / vz, own = new Set(); walk(find(m.id).n, n => own.add(n.id)); m.to = null;
      for (const [i, q] of pos) if (!own.has(i) && X > q.x && X < q.x + q.w && Y > q.y && Y < q.y + q.h) m.to = i;
      els.forEach((x, i) => x.classList.toggle('drop', i === m.to));
    } else { view.classList.add('pan'); vx = m.vx + dx; vy = m.vy + dy; camera(); }
  });
  const end = e => {
    held.delete(e.pointerId); view.classList.remove('pan'); const q = m; m = null; if (!q) return;
    if (e.type === 'pointercancel') { if (q.on) show(); return; }
    if (q.on) {
      if (q.id && q.to) change(() => { const { n, p } = find(q.id), t = find(q.to); p.ch.splice(p.ch.indexOf(n), 1); delete n.side; if (!t.d) n.side = lighter(); delete t.n.c; t.n.ch.push(n); sel = n.id; });
      else if (q.id) { els.get(q.id)?.classList.remove('drag'); layout(); }
      return;
    }
    if (!q.id) return;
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
  if (dlg.open || /INPUT|TEXTAREA/.test(e.target.tagName) || !canEdit()) return;
  const pic = [...e.clipboardData.items].find(i => i.type.startsWith('image/'));
  if (pic) { e.preventDefault(); stop(); return picture(pic.getAsFile()); }
  if (!editing) return; e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
});
addEventListener('keydown', e => {
  if (!$('show').hidden) return slideKey(e);
  if (dlg.open) return; const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), go = f => { e.preventDefault(); f(); };
  if (e.target.isContentEditable) { if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey) go(stop); else if (e.key === 'Tab') go(child); else if (e.key === 'Escape') { e.target.textContent = edit.was; stop(); } return; }
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (c) { const f = { z: () => e.shiftKey ? step(redo, undo) : step(undo, redo), y: () => step(redo, undo), f: search, c: copy, x: cut, v: null, d: duplicate, p: pdf }[k]; if (k === 'v' && Store.read('mm:clip', null)) return go(guard(paste)); if (k === 'c' && String(getSelection())) return; if (f) go(['f', 'p', 'c'].includes(k) ? f : guard(f)); return; }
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
dlg.addEventListener('close', () => { if (!editing && $('show').hidden) view.focus({ preventScroll: true }); });
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
const tiles = list => { const t = `<div class="tiles">${list.map((x, i) => `<button data-i="${i}">${icon(x[0])}<span>${x[1]}</span></button>`).join('')}</div>`; return [t, () => each('.tiles [data-i]', b => { dlg.close(); list[b.dataset.i][2](); })]; };
const options = (list, now) => Object.entries(list).map(([k, v]) => `<option value="${k}"${k === now ? ' selected' : ''}>${Array.isArray(v) ? v[0] : v.name || v}</option>`).join('');

function details() {
  const { n } = cur(), off = n.lock ? 'disabled' : ''; let k = n.k;
  open(`<h2>Details</h2><div class="kinds">${Object.entries(MM.kinds).map(([i, v]) => `<button data-k="${i}" aria-pressed="${i === k}" ${off}><b lang="ar">${v[1]}</b>${v[0]}</button>`).join('')}</div>
  <label for="f-src">Source</label><input type="text" id="f-src" list="f-books" dir="auto" ${off} value="${esc(n.src)}" placeholder="Kitab and page, who said it, or surah and ayah"><datalist id="f-books">${MM.views[viewKey()].books.map(b => `<option value="${esc(b)}">`).join('')}</datalist>
  <label class="c"><input type="checkbox" id="f-ok" ${n.ok ? 'checked' : ''}>I have checked this against the source</label>
  <label for="f-note">Note</label><textarea id="f-note" dir="auto" placeholder="Explanation, translation or reminder">${esc(n.note)}</textarea>
  <label for="f-url">Web link</label><input type="url" id="f-url" value="${esc(n.url)}" placeholder="https://">${row('Cancel', '<button class="p" id="f-go">Save</button>')}`);
  each('[data-k]', b => { k = b.dataset.k; pressed('[data-k]', b); });
  $('f-go').onclick = () => {
    let url = $('f-url').value.trim(); if (url && !/^[a-z]+:/i.test(url)) url = 'https://' + url; if (url && !/^https?:\/\/\S+$/i.test(url)) return say('Give a web link that starts with https://');
    const v = { src: $('f-src').value.trim(), note: $('f-note').value.trim(), ok: $('f-ok').checked ? 1 : 0, url }; dlg.close();
    change(() => { n.k = k; if (k !== 'amal') delete n.done; for (const i in v) v[i] ? n[i] = v[i] : delete n[i]; });
  };
}
const reading = n => { open(`<h2>Note</h2><p dir="auto" style="white-space:pre-wrap">${esc(n.note)}</p>${n.src ? `<p dir="auto"><b>Source:</b> ${esc(srcShow(n.src))}</p>` : ''}${row()}`); };
function style() {
  const { n } = cur(), set = (key, v) => { change(() => v ? n[key] = v : delete n[key]); style(); };
  open(`<h2>Style</h2><label>Colour</label><div class="pick"><button data-c="" aria-pressed="${!n.col}">Theme colour</button>${Object.entries(MM.colors).map(([k, c]) => `<button class="sw" data-c="${k}" aria-label="${k}" aria-pressed="${n.col === k}" style="background:${c[0]}!important;border-color:${c[1]}!important;color:${c[2]}!important">ع</button>`).join('')}</div>
  <label>Icons, up to five</label><div class="pick">${MM.icons.map(i => `<button data-ic="${i}" aria-label="${i.replace(/_/g, ' ')}" aria-pressed="${!!n.ic?.includes(i)}">${icon(i)}</button>`).join('')}</div>
  <label>Text size</label><div class="pick">${Object.entries(MM.sizes).map(([k, v]) => `<button data-sz="${k}" aria-pressed="${(n.sz || '') === k}">${v}</button>`).join('')}</div>
  <label>Shape</label><div class="pick">${Object.entries(MM.shapes).map(([k, v]) => `<button data-sh="${k}" aria-pressed="${(n.sh || '') === k}">${v}</button>`).join('')}</div>
  ${row('Done', '<button id="s-pic">' + (n.img ? 'Change picture' : 'Add a picture') + '</button>' + (n.img ? '<button id="s-nopic">Remove picture</button>' : '') + '<button id="s-all">Use this style on its branches</button>')}`);
  each('[data-c]', b => set('col', b.dataset.c)); each('[data-sz]', b => set('sz', b.dataset.sz)); each('[data-sh]', b => set('sh', b.dataset.sh));
  each('[data-ic]', b => { const i = b.dataset.ic, now = n.ic || [], next = now.includes(i) ? now.filter(x => x !== i) : [...now, i].slice(-5); set('ic', next.length ? next : 0); });
  $('s-pic').onclick = () => { dlg.close(); $('pic').click(); }; if ($('s-nopic')) $('s-nopic').onclick = () => set('img', 0);
  $('s-all').onclick = () => { change(() => walk(n, x => { for (const k of ['col', 'sz', 'sh']) n[k] ? x[k] = n[k] : delete x[k]; })); dlg.close(); };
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
function relation(i) {
  const r = map.rel[i]; if (!r) return;
  open(`<h2>Connection</h2><label for="r-t">Words on the line, if any</label><input type="text" id="r-t" dir="auto" maxlength="80" value="${esc(r.t)}" placeholder="For example: leads to">${row('Cancel', '<button class="p" id="r-go">Save</button><button id="r-turn">Turn around</button><button id="r-del">Remove connection</button>')}`);
  $('r-go').onclick = () => { const t = $('r-t').value.trim(); dlg.close(); if (t !== r.t) change(() => r.t = t); };
  $('r-t').onkeydown = e => { if (e.key === 'Enter') $('r-go').click(); };
  $('r-turn').onclick = () => { dlg.close(); change(() => { [r.a, r.b] = [r.b, r.a]; }); }; $('r-del').onclick = () => { dlg.close(); change(() => map.rel.splice(i, 1)); };
}
function more() {
  const { p, n } = cur(), [html, wire] = tiles([['translate', 'Write in Lisan al-Dawat', toLisan], ['image', 'Picture', () => $('pic').click()], ['content_copy', 'Copy', copy], ['content_cut', 'Cut', cut], ['content_paste', 'Paste', paste], ['control_point_duplicate', 'Duplicate', duplicate], ['arrow_upward', 'Move up', () => move(-1)], ['arrow_downward', 'Move down', () => move(1)], ...(p && n.ch.length ? [['unfold_less', n.c ? 'Open branch' : 'Close branch', () => fold(n)]] : [])]);
  open(`<h2>More for this branch</h2>${html}${row()}`); wire();
}

let quran = null;
const arDigits = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const bare = s => String(s || '').toLowerCase().replace(/[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed]/g, '').replace(/[ٱأإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/\s+/g, ' ');
async function ayah() {
  open(`<h2>Insert an ayah</h2><p>Choose the surah and ayah, or search a few Arabic words. The text goes in exactly and cannot be edited by mistake.</p>
  <label for="q-s">Surah</label><select id="q-s"><option>Loading</option></select><label for="q-a">Ayah, or a range such as 1-5</label><input type="text" id="q-a" autocomplete="off">${row('Cancel', '<button class="p" id="q-go" disabled>Show ayah</button>')}
  <label for="q-t">Search words</label><input type="search" id="q-t" dir="rtl" lang="ar"><div class="res" id="q-r"></div><p><small>Quran text: <a href="https://tanzil.net" target="_blank" rel="noopener">Tanzil Project</a>, Simple 1.1, unchanged.</small></p>`);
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
function mapsDialog() {
  open(`<h2>New map</h2><div class="tiles">${MM.templates.map((t, i) => `<button data-t="${i}" title="${t[1]}"><span><b>${t[0]}</b><br><small>${t[1]}</small></span></button>`).join('')}</div><h2>My maps</h2><div class="list" id="m-l"></div>${row('Close', '<button id="m-dev">Open my maps on another device</button>')}`);
  const draw = () => {
    const box = $('m-l'); if (!box) return; const ids = Object.keys(Store.index).sort((a, b) => Store.index[b].at - Store.index[a].at);
    box.innerHTML = ids.map(i => { const e = Store.index[i]; return `<div><button class="o" data-o="${esc(i)}"><b dir="auto">${esc(e.title)}</b><small>${i === id ? 'Open now. ' : ''}${e.role === 'viewer' ? 'Shared with you, view only. ' : e.role === 'editor' ? 'Shared with you, can edit. ' : e.shared ? 'Shared by link. ' : ''}${when(e.at)}${e.dirty ? ', not sent yet' : ''}</small></button><button data-c="${esc(i)}" aria-label="Copy map" title="Copy map">${icon('content_copy')}</button><button data-d="${esc(i)}" aria-label="${e.role === 'owner' ? 'Delete map' : 'Remove from list'}" title="${e.role === 'owner' ? 'Delete map' : 'Remove from list'}">${icon('delete')}</button></div>`; }).join('') || '<p>Maps you make or change are kept here.</p>';
    each('#m-l [data-o]', b => { dlg.close(); openMap(b.dataset.o); });
    each('#m-l [data-c]', async b => { try { const d = (await Store.open(b.dataset.c)).data; d.title = `${d.title} (copy)`; dlg.close(); begin(d); } catch (e) { say(e.message); } });
    each('#m-l [data-d]', async b => { const i = b.dataset.d; if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = Store.index[i].role === 'owner' ? 'Delete for good?' : 'Remove?'; return; } try { await Store.remove(i); } catch (e) { return say(e.message); } if (i === id) await openLast(); draw(); });
  };
  draw(); Store.list().then(draw, () => {});
  each('[data-t]', b => { const [name, , root, lines] = MM.templates[b.dataset.t], go = () => begin({ title: root === 'My topic' ? 'Untitled map' : name, root: node(root, 'topic', linesToNodes(lines ?? branches())), font: map.font, theme: map.theme }); dlg.close(); lines === null ? askView(go) : go(); });
  $('m-dev').onclick = device;
}
const linkBox = (i, url, label) => `<label for="${i}">${label}</label><div class="link"><input type="text" id="${i}" readonly value="${esc(url)}"><button data-copy="${i}">Copy</button></div>`;
const wireCopy = () => each('[data-copy]', b => { const f = $(b.dataset.copy); f.select(); navigator.clipboard.writeText(f.value).then(() => say('Copied.'), () => { document.execCommand('copy'); say('Copied.'); }); });
function device() { open(`<h2>Open my maps on another device</h2><p>Open this link on your phone or computer and all your maps will be there. Keep it as a bookmark too, because clearing this browser would lose your way back to them.</p>${linkBox('l-me', `${location.origin}${location.pathname}#me=${Store.keys()[0]}`, 'Your private link')}<p><b>Do not send it to anyone.</b> Whoever has it can open, change and delete all your maps.</p>${row()}`); wireCopy(); }
async function share() {
  stop();
  if (role !== 'owner') { open(`<h2>Share</h2>${linkBox('l-v', location.origin + location.pathname + '?m=' + id, 'Link to this map')}<p>Only the owner can change who may open or edit it.</p>${row()}`); return wireCopy(); }
  if (!id) save();
  open('<h2>Share</h2><p>Saving your map first…</p>'); await Store.flush();
  if (Store.isLocal(id)) { if (dlg.open) open(`<h2>Share</h2><p>The map is not saved to the site yet. Check your internet connection and try again.</p>${row()}`); return; }
  const e = Store.index[id];
  if (e.sharedKey === undefined) try { await Store.open(id); } catch {}
  const draw = () => {
    const x = Store.index[id], base = `${location.origin}${location.pathname}?m=${id}`;
    open(`<h2>Share</h2><label class="c"><input type="checkbox" id="h-v" ${x.shared ? 'checked' : ''}><span><b>Anyone with the link can view</b><br>They cannot change it. They always see your latest version.</span></label>
    ${x.shared ? linkBox('l-v', base, 'View link') + (navigator.share ? '<div class="row"><button id="h-s">Send by WhatsApp, email or another app</button></div>' : '') : ''}
    <label class="c"><input type="checkbox" id="h-e" ${x.sharedKey ? 'checked' : ''}><span><b>Anyone with a second link can edit</b><br>For people you are working with. Turning it off stops that link.</span></label>
    ${x.sharedKey ? linkBox('l-e', `${base}#e=${x.sharedKey}`, 'Edit link') : ''}
    ${x.shared ? linkBox('l-i', `<iframe src="${base}&embed=1" width="100%" height="480" style="border:0" title="Mind map"></iframe>`, 'Show it inside a web page') : ''}${row('Done')}`);
    wireCopy(); if ($('h-s')) $('h-s').onclick = () => navigator.share({ title: map.title, url: base }).catch(() => {});
    const set = async (b, json) => { b.disabled = true; try { await Store.share(id, json); } catch (err) { say(err.message); } draw(); };
    $('h-v').onchange = ev => set(ev.target, { shared: ev.target.checked }); $('h-e').onchange = ev => set(ev.target, { editing: ev.target.checked });
  };
  if (dlg.open) draw();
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
  open(`<h2>How this map looks</h2><label for="o-t">Colours</label><select id="o-t">${options(MM.themes, map.theme)}</select><label for="o-d">Branches grow</label><select id="o-d">${options(MM.layouts, map.dir)}</select><label for="o-l">Lines</label><select id="o-l">${options(MM.lines, map.line)}</select><label for="o-f">Arabic lettering</label><select id="o-f">${options(MM.fonts, map.font)}</select>${row('Done')}`);
  for (const [i, k] of [['o-t', 'theme'], ['o-d', 'dir'], ['o-l', 'line'], ['o-f', 'font']]) $(i).onchange = e => { change(() => map[k] = e.target.value); document.fonts.ready.then(() => { layout(); fit(); }); };
}
function deeniSettings() {
  open(`<h2>Deeni view</h2><label for="v-v">Perspective</label><select id="v-v">${options(MM.views, viewKey())}</select><label for="v-b">Branches it adds, one per line</label><p>Start a line with ${Object.values(MM.kinds).map(k => k[0]).join(', ')} and a colon to set its type.</p><textarea id="v-b" dir="auto" style="min-height:200px">${esc(branches())}</textarea>${row('Close', '<button class="p" id="v-go">Save branches</button><button id="v-r">Put back the original</button>')}`);
  $('v-v').onchange = e => { pref.view = e.target.value; savePref(); $('v-b').value = branches(); };
  const set = v => { pref.lenses = { ...pref.lenses, [viewKey()]: v }; savePref(); say('Saved in this browser.'); }; $('v-go').onclick = () => set($('v-b').value.trim()); $('v-r').onclick = () => { set(''); $('v-b').value = branches(); };
}
const KEYS = [['Tab', 'Add a branch'], ['Enter', 'Add one beside it'], ['F2 or typing', 'Edit the words'], ['Shift + Enter', 'New line while editing'], ['Delete', 'Delete the branch'], ['Arrows', 'Move around the map'], ['Alt + Up or Down', 'Move the branch up or down'], ['Space', 'Close or open the branch'], ['Ctrl + Z, Ctrl + Y', 'Undo, redo'], ['Ctrl + C, X, V, D', 'Copy, cut, paste, duplicate'], ['Ctrl + F', 'Find']];
const help = () => { open(`<h2>Help</h2><p>Tap a branch to select it, tap twice to edit it. Drag it onto another branch to move it there. Drag the empty space to move the map, and pinch or scroll to zoom.</p><p>Your maps are saved to this site as you work. There is no login: this browser holds the key to them. To reach them from elsewhere, use <button id="k-dev" style="color:var(--pri);text-decoration:underline;padding:0;min-height:0">your private link</button>.</p><h2>Keyboard</h2><div class="list">${KEYS.map(k => `<div style="justify-content:space-between"><span>${k[1]}</span><kbd>${k[0]}</kbd></div>`).join('')}</div>${row()}`); $('k-dev').onclick = device; };
function menu() {
  const [html, wire] = tiles([['slideshow', 'Present', present], ['format_list_bulleted', 'Outline', outlineView], ['search', 'Find', search], ...(canEdit() ? [['tune', 'Colours and layout', settings], ['mosque', 'Deeni view settings', deeniSettings], ['history', 'Earlier versions', historyView]] : []), ['unfold_less', 'Close all branches', () => foldAll(1)], ['unfold_more', 'Open all branches', () => foldAll(0)], ['upload_file', 'Import', importView], ['download', 'Download or print', exportView], ['folder_open', 'My maps', mapsDialog], ['help', 'Help and shortcuts', help]]);
  open(`<h2>Menu</h2>${html}<p style="margin-top:16px"><a href="/">All Lisan al-Dawat tools</a></p>${row()}`); wire();
}

/* ---------- files ---------- */
async function bring(input, name) { try { const m = await Files.parse(input, name); dlg.close(); begin(m); say('Imported as a new map.'); } catch { say('That could not be read as a mind map.'); } }
function importView() {
  open(`<h2>Import</h2><p>WiseMapping, FreeMind or Freeplane (.mm), XMind, OPML, an indented list, or a backup from here. It opens as a new map.</p>${row('Close', '<button class="p" id="i-f">Choose a file</button>')}<label for="i-t">Or paste a list</label><textarea id="i-t" dir="auto" placeholder="Topic&#10;  First point&#10;    Detail&#10;  Second point"></textarea><div class="row"><button id="i-go">Make a map from this list</button></div>`);
  $('i-f').onclick = () => $('file').click(); $('i-go').onclick = () => $('i-t').value.trim() ? bring($('i-t').value, 'Imported map') : $('i-t').focus();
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
  $('links').querySelectorAll('path').forEach(p => { const s = getComputedStyle(p), q = new Path2D(p.getAttribute('d')); g.setLineDash(p.classList.contains('rel') ? [7, 5] : []); if (s.fill !== 'none') { g.fillStyle = s.fill; g.fill(q); } if (s.stroke !== 'none') { g.strokeStyle = s.stroke; g.lineWidth = parseFloat(s.strokeWidth); g.stroke(q); } });
  /* Words are placed line by line where the page itself put them, which keeps Arabic joining and wrapping right. */
  const words = (x, box, p) => {
    const s = getComputedStyle(x), T = x.firstChild; if (!T?.data) return; g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; g.fillStyle = s.color; const lines = [];
    for (const w of T.data.matchAll(/\S+/g)) { const r = document.createRange(); r.setStart(T, w.index); r.setEnd(T, w.index + w[0].length); const q = [...r.getClientRects()]; if (!q.length) continue; const y = (q[0].top + q[0].height / 2 - box.top) / vz, lo = Math.min(...q.map(o => o.left)), hi = Math.max(...q.map(o => o.right)), L = lines.at(-1); if (L && Math.abs(L.y - y) < 4) { L.t += ' ' + w[0]; L.lo = Math.min(L.lo, lo); L.hi = Math.max(L.hi, hi); } else lines.push({ y, t: w[0], lo, hi }); }
    for (const L of lines) { const r = isRtl(L.t); g.direction = r ? 'rtl' : 'ltr'; g.textAlign = r ? 'right' : 'left'; const f = g.measureText('x'); g.fillText(L.t, p.x + ((r ? L.hi : L.lo) - box.left) / vz, p.y + L.y + (f.fontBoundingBoxAscent - f.fontBoundingBoxDescent) / 2); if (s.textDecorationLine === 'line-through') g.fillRect(p.x + (L.lo - box.left) / vz, p.y + L.y, (L.hi - L.lo) / vz, 1); }
  };
  walk(map.root, n => {
    const p = pos.get(n.id); if (!p) return; const e = els.get(n.id), s = getComputedStyle(e), box = e.getBoundingClientRect(), bw = parseFloat(s.borderBottomWidth), R = Math.min(parseFloat(s.borderTopLeftRadius) || 0, p.h / 2, p.w / 2);
    g.setLineDash([]); g.fillStyle = s.backgroundColor; g.beginPath(); g.roundRect(p.x, p.y, p.w, p.h, R); g.fill(); g.strokeStyle = s.borderBottomColor; g.setLineDash(s.borderBottomStyle === 'dashed' ? [5, 4] : []);
    if (s.borderTopWidth === '0px') { g.lineWidth = bw; g.beginPath(); g.moveTo(p.x, p.y + p.h - bw / 2); g.lineTo(p.x + p.w, p.y + p.h - bw / 2); g.stroke(); }
    else for (const o of n.k === 'ayah' ? [.7, 3.3] : [bw / 2]) { g.lineWidth = n.k === 'ayah' ? 1.3 : bw; g.beginPath(); g.roundRect(p.x + o, p.y + o, p.w - 2 * o, p.h - 2 * o, Math.max(0, R - o)); g.stroke(); }
    g.setLineDash([]);
    if (n.k === 'amal') { const x = e.dir === 'rtl' ? p.x + p.w - 29 : p.x + 13; g.lineWidth = 2; g.strokeStyle = g.fillStyle = css.getPropertyValue('--acc'); g.strokeRect(x, p.y + 12, 15, 15); if (n.done) g.fillRect(x, p.y + 12, 15, 15); }
    const at = x => { const r = x.getBoundingClientRect(); return [p.x + (r.left - box.left) / vz, p.y + (r.top - box.top) / vz, r.width / vz, r.height / vz]; };
    e.querySelectorAll('.m .ms').forEach(x => { const [X, Y, w] = at(x); g.font = `${w}px "Material Symbols Outlined"`; g.fillStyle = getComputedStyle(x).color; g.direction = 'ltr'; g.textAlign = 'left'; const f = g.measureText(x.textContent); g.fillText(x.textContent, X, Y + w / 2 + (f.fontBoundingBoxAscent - f.fontBoundingBoxDescent) / 2); });
    const pic = e.querySelector('.p'); if (n.img && pic.complete) g.drawImage(pic, ...at(pic)); words(e.querySelector('.t'), box, p); if (!e.querySelector('.s').hidden) words(e.querySelector('.s'), box, p);
  });
  g.setLineDash([]); world.querySelectorAll('.rl').forEach(l => { if (l.textContent === '…') return; const s = getComputedStyle(l); g.font = `${s.fontSize} ${s.fontFamily}`; g.direction = isRtl(l.textContent) ? 'rtl' : 'ltr'; g.textAlign = 'center'; const x = parseFloat(l.style.left), y = parseFloat(l.style.top), w = l.offsetWidth, h = l.offsetHeight; g.fillStyle = s.backgroundColor; g.strokeStyle = s.borderColor; g.lineWidth = 1.5; g.beginPath(); g.roundRect(x - w / 2, y - h / 2, w, h, 13); g.fill(); g.stroke(); g.fillStyle = s.color; g.fillText(l.textContent, x, y + 4, w - 12); });
  return new Promise(r => cv.toBlob(r, 'image/png'));
}

/* ---------- presenting: one slide per branch that has something under it ---------- */
let slides = [], at = 0;
function present() {
  slides = []; (function f(n, path) { if (n === map.root || n.ch.length || n.note || n.img) slides.push({ n, path }); n.ch.forEach(c => f(c, [...path, n])); })(map.root, []); at = 0; $('show').hidden = false; $('show').style.setProperty('--ar', MM.fonts[map.font][1]); document.documentElement.requestFullscreen?.().catch(() => {}); slide();
}
function slide() {
  const { n, path } = slides[at], line = c => `<li dir="auto" class="${c.k === 'ayah' ? 'q' : ''}">${esc(c.t)}${c.src ? `<small dir="auto">${esc(srcShow(c.src))}</small>` : ''}</li>`, long = n.k === 'ayah' || n.t.length > 160;
  $('show').innerHTML = `<div class="in"><div><div class="path" dir="auto">${path.map(p => esc(p.t.split('\n')[0].slice(0, 60))).join(' / ')}</div>${long ? `<ul>${line(n)}</ul>` : `<h1 dir="auto">${esc(n.t)}</h1>`}${n.img ? `<img alt="" src="${n.img}">` : ''}${n.src && !long ? `<small dir="auto">${esc(srcShow(n.src))}</small>` : ''}${n.note ? `<p dir="auto" style="white-space:pre-wrap;font-size:20px">${esc(n.note)}</p>` : ''}<ul>${n.ch.map(line).join('')}</ul></div></div><nav><button id="p-b" ${at ? '' : 'disabled'}>Back</button><span>${at + 1} of ${slides.length}</span><button id="p-x">Finish</button><button id="p-n" ${at < slides.length - 1 ? '' : 'disabled'}>Next</button></nav>`;
  $('p-b').onclick = () => turn(-1); $('p-n').onclick = () => turn(1); $('p-x').onclick = presentEnd;
}
const turn = by => { if (slides[at + by]) { at += by; slide(); } };
const presentEnd = () => { $('show').hidden = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
const slideKey = e => { if (e.key === 'Escape') presentEnd(); else if (/^(ArrowRight|ArrowDown|PageDown| )$/.test(e.key)) { e.preventDefault(); turn(1); } else if (/^(ArrowLeft|ArrowUp|PageUp)$/.test(e.key)) { e.preventDefault(); turn(-1); } };

/* ---------- buttons, saving, start ---------- */
$('b-maps').onclick = mapsDialog; $('b-find').onclick = search; $('b-share').onclick = share; $('b-menu').onclick = menu;
$('b-undo').onclick = () => step(undo, redo); $('b-redo').onclick = () => step(redo, undo);
$('z-in').onclick = () => zoom(1.25); $('z-out').onclick = () => zoom(.8); $('z-fit').onclick = () => fit(true);
$('title').onchange = e => change(() => map.title = e.target.value.trim() || 'Untitled map');
$('need').onclick = () => { const m = []; walk(map.root, n => { if (MM.needSource.includes(n.k) && !n.src) m.push(n.id); }); goTo(m[(m.indexOf(sel) + 1) % m.length]); details(); $('f-src').focus(); };
$('b-copy').onclick = () => { const m = JSON.parse(JSON.stringify(map)); m.title = `${m.title} (copy)`.slice(0, 120); if (embed) return window.open(location.pathname + '?m=' + id, '_blank', 'noopener'); begin(m); say('This copy is yours. Change it as you like.'); };

Store.on.state = () => { if (map) state(); };
Store.on.moved = (was, now) => { if (id === was) { id = now; Store.write('mm:last', id); address(); state(); } };
Store.on.problem = say;
Store.on.conflict = i => {
  if (i !== id) return Store.settle(i, 'both').catch(() => {});
  open(`<h2>This map was changed somewhere else</h2><p>It was saved from another device or by someone else while you were working. What should happen to your changes?</p><div class="list"><button data-h="both"><b>Keep both</b><small>Your version becomes a separate map, and this one shows the other changes.</small></button><button data-h="mine"><b>Use mine</b><small>Replaces the other changes. They stay under Earlier versions if ten minutes have passed since the last one was kept.</small></button><button data-h="theirs"><b>Use the other version</b><small>Your last changes are dropped.</small></button></div>`);
  each('[data-h]', async b => { dlg.close(); try { await Store.settle(i, b.dataset.h); if (b.dataset.h !== 'mine') use(Store.body(i), i, Store.index[i].role); } catch (e) { say(e.message); } });
};
/* Coming back to the tab picks up changes made on another device. */
let looked = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { stop(); Store.flush(); return; }
  if (!id || Store.isLocal(id) || Store.index[id]?.dirty || Date.now() - looked < 5000) return; looked = Date.now(); const was = id, rev = Store.index[id]?.rev;
  try { const got = await Store.open(id); if (was === id && !editing && !Store.index[id].dirty && got.rev !== rev) { const keep = [vx, vy, vz], s = sel; use(got.data, id, got.role); sel = find(s) ? s : map.root.id; [vx, vy, vz] = keep; camera(); show(); } } catch {}
});
async function openLast() {
  const ids = Object.keys(Store.index).sort((a, b) => Store.index[b].at - Store.index[a].at), last = Store.read('mm:last', '');
  for (const i of [last, ...ids]) if (Store.index[i] && await openMap(i)) return; use(sample(), null, 'owner');
}
const sample = () => ({ title: 'Sample: العلم', root: node('العلم\nKnowledge', 'topic', [
  node('What the Quran says', 'topic', [node('وَقُل رَّبِّ زِدْنِي عِلْمًا', 'ayah', [], { src: 'طه 20:114', lock: 1 })], { side: 1 }),
  node('Questions for my teacher', 'question', [], { side: 1, ic: ['help'] }),
  node('What is narrated', 'topic', [node('Write a narration about knowledge here', 'hadith')], { side: -1 }),
  node('Adab of seeking it', 'topic', [node('Begin with niyyat'), node('Respect the teacher'), node('Write down what you hear')], { side: -1 }),
  node('What I will do', 'amal', [node('Read for ten minutes after Fajr', 'amal', [], { done: 1 }), node('Teach one thing to someone at home', 'amal')], { side: -1, col: 'gold' })]) });
const ask = new URLSearchParams(location.search), hash = location.hash.slice(1), embed = ask.has('embed');
new ResizeObserver(() => { const w = view.clientWidth; if (map && !editing && w !== view.seen) { view.seen = w; fit(); } }).observe(view);
(async () => {
  const wanted = /^[\w-]{10,40}$/.test(ask.get('m') || '') ? ask.get('m') : '', edit = /^e=[\w-]{20,64}$/.test(hash) ? hash.slice(2) : '', me = /^me=[\w-]{32,128}$/.test(hash) ? hash.slice(3) : '';
  // Secret parts leave the address bar at once, so copying the address never gives them away.
  if (hash) history.replaceState(null, '', location.pathname + location.search);
  document.body.classList.toggle('embed', embed);
  use(sample(), null, 'owner');
  if (wanted) { if (!await openMap(wanted, edit)) $('state').textContent = 'That map could not be opened'; } else await openLast();
  if (me && me !== Store.keys()[0]) {
    open(`<h2>Bring your maps to this device?</h2><p>Only continue if this is your own private link. Maps you make here will be saved with it. Maps already in this browser stay.</p>${row('Not now', '<button class="p" id="me-go">Bring my maps</button>')}`);
    $('me-go').onclick = async () => { Store.addKey(me); try { await Store.list(); } catch (e) { say(e.message); } mapsDialog(); };
  }
  Store.flush(); document.fonts.ready.then(() => { layout(); fit(); });
})();
})();
