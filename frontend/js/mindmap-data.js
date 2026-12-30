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

  /* Starting points, by tab. Mind map: [name, description, root text, branches as "Kind: text"], where null
     means the Deeni view branches and two spaces make a sub-branch. Workflow: [name, description, null, boxes, arrows],
     a box being [shape, text] and an arrow [from, to, label]. */
  templates: {
    'Mind maps': [
      ['Blank map', 'Start from one idea', 'My topic', ''],
      ['Project plan', 'Aim, people, tasks and dates', 'Project', 'Aim\nPeople\nTask: Things to do\nDates\nBudget\nRisks\nQuestion: Still to decide'],
      ['Meeting notes', 'Points, decisions and who does what', 'Meeting', 'Date and people\nPoints discussed\nDecisions\nTask: Who does what\nQuestion: For next time'],
      ['Organisation chart', 'Who leads what', 'Head', 'First team\n  Person\n  Person\nSecond team\n  Person\n  Person', 0, 'down'],
      ['Timeline', 'Events in order, left to right', 'Timeline', 'First date\n  What happened\nSecond date\n  What happened\nThird date\n  What happened', 0, 'timeline'],
      ['Plan an event', 'Programme, khidmat and tasks', 'Event', 'Date and place\nPeople\nProgramme\nTask: Things to do\nBudget\nQuestion: Still to decide'],
    ],
    Workflows: [
      ['Blank workflow', 'Start with one step', null, [['start', 'Start']], []],
      ['Approval', 'Ask, check, approve or send back', null, [['start', 'Request comes in'], ['step', 'Check the details'], ['decision', 'Approved?'], ['step', 'Do the work'], ['step', 'Ask for changes'], ['start', 'Finished']], [[0, 1], [1, 2], [2, 3, 'Yes'], [2, 4, 'No'], [4, 1], [3, 5]]],
      ['How to do something', 'Steps for a guide or training', null, [['start', 'Before you begin'], ['step', 'First step'], ['step', 'Second step'], ['decision', 'Did it work?'], ['start', 'Done'], ['step', 'What to try']], [[0, 1], [1, 2], [2, 3], [3, 4, 'Yes'], [3, 5, 'No'], [5, 2]]],
    ],
    Displays: [
      ['Notice board', 'Announcements that play on a screen', 'Notices', 'This week\n  First notice\n  Second notice\nComing up\n  Date and event\nReminders\n  Write a reminder'],
      ['Programme of the day', 'What happens and when', 'Today', 'Morning\n  Time and item\nAfternoon\n  Time and item\nEvening\n  Time and item'],
    ],
    Learning: [
      ['Quiz', 'Your own questions and answers', 'Quiz', 'Question: How many days are in a leap year?\n  365\n  * 366\n  367\nQuestion: Write your question here\n  * The right answer\n  A wrong answer\n  Another wrong answer'],
      ['Study notes', 'Turns into flashcards and a quiz', 'Subject', 'First part\n  Point to remember\n  Another point\nSecond part\n  Point to remember\n  Another point\nWord meaning: Words to learn\nQuestion: What should I ask?'],
      ['Lesson plan', 'Prepare a class', 'Lesson', 'Aim\nHow to begin\nExplain\nActivity\nQuestion: What should I ask the students?\nTask: Homework'],
      ['Word and its root', 'One Arabic word, its root and forms', 'Word', 'Root letters\nMeanings\nRelated words\nWhere it comes in the Quran\nUse in a sentence'],
    ],
    Deeni: [
      ['Topic with deeni view', 'Quran, narrations, meaning and adab around any subject', 'My topic', null],
      ['Surah study', 'Themes, key ayat, words and lessons', 'Surah name', 'When and why it was revealed\nMain themes\nKey ayat\nWord meaning: Words to learn\nLessons\nTask: What I will act on\nQuestion: What should I ask?'],
      ['Majlis or waaz notes', 'Capture a bayan, tidy it afterwards', 'Majlis title', 'Date and place\nMain subject\nAyat recited\nNarrations and sayings\nEvents and stories\nPoints to remember\nTask: What I will act on'],
      ['Person or event in tarikh', 'A life or an event, with sources', 'Name', 'Birth and family\nTeachers\nMain events\nWritings\nSayings\nLessons\nSources'],
    ],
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
    const n = k ? node(m[2], k) : node(l); if (right) n.right = 1;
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
    for (const key of ['ok', 'done', 'c', 'lock', 'right']) if (n[key]) out[key] = 1;
    if (Number.isFinite(n.x) && Number.isFinite(n.y)) { out.x = Math.max(-1e5, Math.min(1e5, n.x)); out.y = Math.max(-1e5, Math.min(1e5, n.y)); }
    if (n.sh === 'zone') { out.w = Math.max(120, Math.min(6000, +n.w || 360)); out.h = Math.max(80, Math.min(6000, +n.h || 260)); }
    if (n.side) out.side = n.side < 0 ? -1 : 1;
    if (n.col && Object.hasOwn(MM.colors, n.col)) out.col = n.col;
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
