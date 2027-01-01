/* Fixed lists for the Mind Map tool: kinds of branch, perspectives,
   templates, icons, colours. Edit wording here. */
const MM = {
  kinds: {
    topic: ['Topic', 'موضوع'], question: ['Question', 'سؤال'], amal: ['Task', 'عمل'], term: ['Word meaning', 'معنى'],
    ayah: ['Ayah', 'آية'], hadith: ['Hadith', 'حديث'], qawl: ['Saying', 'قول'], dua: ['Dua', 'دعاء'],
  },
  // These show "source needed" until a source is written.
  needSource: ['ayah', 'hadith', 'qawl', 'dua'],

  // What "Deeni view" adds, and the kitab names offered in the Source box.
  views: {
    fatemi: {
      name: 'Fatemi, Dawoodi Bohra', about: 'Quran, Aimmat Tahereen and Duat Mutlaqeen',
      branches: 'Topic: What the Quran says\nTopic: What Rasulullah and the Aimmat Tahereen have said\nTopic: What the Duat Mutlaqeen have taught\nWord meaning: Meaning of the word\nTopic: Adab\nTask: What I will do\nQuestion: What should I ask my teacher?',
      books: ["Da'a'im al-Islam, al-Qadi al-Nu'man", "al-Majalis wa al-Musayarat, al-Qadi al-Nu'man", 'Nahj al-Balagha'],
    },
    general: {
      name: 'General Islamic', about: 'Quran, hadith and scholars',
      branches: 'Topic: What the Quran says\nTopic: What is narrated in hadith\nTopic: What scholars have explained\nWord meaning: Meaning of the word\nTopic: Adab\nTask: What I will do\nQuestion: What should I ask my teacher?',
      books: ['Sahih al-Bukhari', 'Sahih Muslim', 'Sunan Abi Dawud', 'Jami al-Tirmidhi', 'Sunan al-Nasai', 'Sunan Ibn Majah', 'Muwatta Malik', 'al-Kafi'],
    },
  },

  // How each kind of workflow box starts out. The person can restyle any of them.
  steps: { start: { sh: 'pill', col: 'dark' }, step: {}, decision: { sh: 'diamond', col: 'gold' } },

  icons: ['star', 'flag', 'favorite', 'check_circle', 'warning', 'help', 'lightbulb', 'priority_high', 'mosque', 'menu_book', 'auto_stories', 'school', 'person', 'groups', 'home', 'location_on', 'calendar_month', 'schedule', 'edit_note', 'call', 'payments', 'looks_one', 'looks_two', 'looks_3', 'looks_4', 'looks_5'],
  // [background, border, text]
  colors: { red: ['#fde3e1', '#c0392b', '#4a120c'], orange: ['#ffe8d1', '#d2700f', '#4a2700'], gold: ['#fff2cc', '#c9971a', '#3f2e00'], green: ['#dff3e3', '#2e8b4a', '#0d3519'], teal: ['#d9f1ef', '#13766e', '#08312e'], blue: ['#dfeafb', '#1d4d90', '#0d274c'], purple: ['#ebe2f8', '#6b46a8', '#2b1850'], pink: ['#fbe0ec', '#bb3b77', '#48102b'], dark: ['#1d4d90', '#003672', '#ffffff'], black: ['#2b2f36', '#111418', '#ffffff'] },
  sizes: { s: 'Small', '': 'Normal', l: 'Large', x: 'Extra large' },
  shapes: { '': 'Rounded', pill: 'Pill', box: 'Square', diamond: 'Decision', slant: 'Input', round: 'Circle', page: 'Document', store: 'Storage', zone: 'Area', none: 'No box' },
  themes: { sapphire: 'Sapphire', colorful: 'Colourful branches', jade: 'Jade', maroon: 'Maroon', aqeeq: 'Aqeeq', paper: 'Black and white', night: 'Night' },
  layouts: { both: 'Both sides', right: 'To the right', left: 'To the left, for right-to-left reading', down: 'Downwards, like a family tree or org chart', timeline: 'Timeline' },
  flowDirs: { down: 'Downwards', right: 'To the right', left: 'To the left, for right-to-left reading' },
  lines: { curve: 'Curved', straight: 'Straight', elbow: 'Square corners' },
  fonts: { naskh: ['Naskh (Amiri)', 'Amiri'], lulu: ['Kanz al-Lulu', "'Kanz al Lulu'"], marjaan: ['Kanz al-Marjaan', "'Kanz al Marjaan'"], fatemi: ['Al-Fatemi', "'Al Fatemi'"], nastaliq: ['Nastaliq', "'Noto Nastaliq Urdu'"] },
};

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const uid = () => Math.random().toString(36).slice(2, 10);
const node = (t, k = 'topic', ch = [], more = {}) => ({ id: uid(), t, k, ch, ...more });
const walk = (n, f, parent = null, depth = 0) => { f(n, parent, depth); n.ch.forEach(c => walk(c, f, n, depth + 1)); };
const isRtl = t => /[\u0591-\u08ff\ufb1d-\ufefc]/.test((String(t).match(/\p{L}/u) || [''])[0]);

/* "Kind: text" lines, as used by templates and the Deeni view. Indenting makes a sub-branch, "* " marks a right answer. */
const kindNamed = name => name.trim().toLowerCase() === 'amal' ? 'amal' : Object.keys(MM.kinds).find(i => MM.kinds[i][0].toLowerCase() === name.trim().toLowerCase());
const linesToNodes = s => {
  const top = [], stack = [];
  for (const line of s.split('\n')) {
    if (!line.trim()) continue;
    const depth = line.match(/^\s*/)[0].length, right = /^\s*\* /.test(line), l = line.trim().replace(/^\* /, ''), m = l.match(/^([^:]+):\s*(.+)$/), k = m && kindNamed(m[1]);
    const n = k ? node(m[2], k) : node(l), ic = n.t.match(/\s*\{(\w+)\}$/); if (ic && MM.icons.includes(ic[1])) { n.t = n.t.slice(0, ic.index); n.ic = [ic[1]]; } if (right) n.right = 1;
    while (stack.length && stack.at(-1).depth >= depth) stack.pop();
    (stack.length ? stack.at(-1).n.ch : top).push(n); stack.push({ depth, n });
  }
  return top;
};
const stepsToFlow = (title, boxes, arrows) => {
  const ch = boxes.map(([k, t]) => node(t, 'topic', [], MM.steps[k]));
  return { type: 'flow', dir: 'down', line: 'elbow', title, root: node(title, 'topic', ch), rel: arrows.map(([a, b, t = '']) => ({ a: ch[a].id, b: ch[b].id, t })) };
};

/* Every map passes through here, whether from the server, a file or this
   browser, so the rest of the code can trust its shape. */
function cleanMap(m) {
  if (!m || typeof m !== 'object' || !m.root) throw new Error('not a map');
  const seen = new Set(), oneOf = (v, list, other) => Object.hasOwn(list, v) ? v : other;
  const clean = (n, depth) => {
    let id = String(n.id || uid()).slice(0, 40);
    if (seen.has(id)) id = uid();
    seen.add(id);
    const out = { id, t: String(n.t ?? '').slice(0, 20000), k: oneOf(n.k, MM.kinds, 'topic'), ch: [] };
    for (const [key, max] of [['src', 500], ['note', 20000]]) if (n[key]) out[key] = String(n[key]).slice(0, max);
    for (const key of ['ok', 'done', 'c', 'lock', 'right', 'b', 'i', 'u']) if (n[key]) out[key] = 1;
    if (Number.isFinite(n.x) && Number.isFinite(n.y)) { out.x = Math.max(-1e5, Math.min(1e5, n.x)); out.y = Math.max(-1e5, Math.min(1e5, n.y)); }
    if (n.sh === 'zone') { out.w = Math.max(120, Math.min(6000, +n.w || 360)); out.h = Math.max(80, Math.min(6000, +n.h || 260)); if (n.rd) out.rd = 1; }
    if (n.chart && Array.isArray(n.chart.rows)) { const rows = n.chart.rows.filter(x => Array.isArray(x) && Number.isFinite(x[1])).slice(0, 24).map(x => [String(x[0]).slice(0, 40), x[1]]); if (rows.length) out.chart = { type: oneOf(n.chart.type, { bar: 1, line: 1, pie: 1 }, 'bar'), rows }; }
    if (n.side) out.side = n.side < 0 ? -1 : 1;
    if (n.col && Object.hasOwn(MM.colors, n.col)) out.col = n.col;
    if (n.ff && Object.hasOwn(MM.fonts, n.ff)) out.ff = n.ff;
    if (/^#[0-9a-f]{6}$/i.test(n.tc || '')) out.tc = n.tc.toLowerCase();
    if (n.sz && Object.hasOwn(MM.sizes, n.sz)) out.sz = n.sz;
    if (n.sh && Object.hasOwn(MM.shapes, n.sh)) out.sh = n.sh;
    if (Array.isArray(n.ic)) { const ic = n.ic.filter(i => MM.icons.includes(i)).slice(0, 5); if (ic.length) out.ic = ic; }
    if (/^https?:\/\/[^\s]+$/i.test(n.url || '')) out.url = String(n.url).slice(0, 2000);
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(n.img || '')) out.img = n.img;
    if (depth < 200 && Array.isArray(n.ch)) out.ch = n.ch.filter(c => c && typeof c === 'object').map(c => clean(c, depth + 1));
    return out;
  };
  const root = clean(m.root, 0);
  delete root.c; delete root.side;
  const flow = m.type === 'flow', links = Array.isArray(m.rel) ? [...m.rel] : [];
  // Workflow boxes all sit side by side under the root. Anything nested is joined by an arrow instead.
  if (flow) { const all = []; const lift = n => { all.push(n); n.ch.forEach(c => { links.push({ a: n.id, b: c.id }); lift(c); }); n.ch = []; delete n.c; }; root.ch.forEach(lift); root.ch = all; }
  const kids = root.ch;
  if (kids.length && !kids.some(c => c.side)) kids.forEach((c, i) => c.side = i < kids.length / 2 ? 1 : -1);
  kids.forEach(c => c.side ||= 1);
  return {
    type: flow ? 'flow' : 'map', title: String(m.title || 'Untitled map').slice(0, 120), root,
    font: oneOf(m.font, MM.fonts, 'naskh'), dir: flow ? oneOf(m.dir, MM.flowDirs, 'down') : oneOf(m.dir, MM.layouts, 'both'),
    line: oneOf(m.line, MM.lines, 'curve'), theme: oneOf(m.theme, MM.themes, 'sapphire'),
    rel: links.filter(r => r && seen.has(r.a) && seen.has(r.b) && r.a !== r.b)
      .slice(0, 1000).map(r => ({ a: r.a, b: r.b, t: String(r.t || '').slice(0, 80) })),
  };
}
