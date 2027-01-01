/* Learning from a map: flashcards and a quiz, made from what the map says.
   Nothing is invented: every question and answer is text from the map. */
const Learn = (() => {
  const shuffle = l => { l = [...l]; for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };
  const show = n => ({ t: n.t, src: n.src, k: n.k, img: Draw.picture(n) });
  // Ayat and narrations are never offered as a wrong answer to something.
  const quotable = n => !MM.needSource.includes(n.k) && !n.lock;
  const hasRight = n => n.k === 'question' && n.ch.some(c => c.right);
  const nextOf = (map, n) => map.rel.filter(r => r.a === n.id).map(r => ({ r, n: map.root.ch.find(x => x.id === r.b) })).filter(x => x.n?.t);

  function cards(map) {
    const list = [];
    if (map.type === 'flow') {
      for (const n of map.root.ch) { const next = nextOf(map, n); if (n.t && next.length) list.push({ hint: 'What comes next?', front: show(n), back: next.map(x => ({ ...show(x.n), t: (x.r.t ? x.r.t + ': ' : '') + x.n.t })), note: n.note }); }
      return list;
    }
    walk(map.root, (n, p) => {
      const back = (hasRight(n) ? n.ch.filter(c => c.right) : n.ch).filter(c => c.t || Draw.picture(c));
      if (n.t && (back.length || n.note)) list.push({ hint: p ? p.t.split('\n')[0] : '', front: show(n), back: back.map(show), note: n.note });
    });
    return list;
  }

  /* Questions the person wrote win. Without any, they are made from how the map is arranged. */
  function quiz(map) {
    const own = [], made = [];
    walk(map.root, n => { if (hasRight(n) && n.ch.length > 1) own.push({ ask: n.t, options: shuffle(n.ch.filter(c => c.t).map(c => ({ t: c.t, right: !!c.right }))), why: n.note }); });
    if (own.length) return shuffle(own);
    const add = (ask, right, wrong) => { const seen = new Set([right]), others = shuffle(wrong).filter(t => t && !seen.has(t) && seen.add(t)).slice(0, 3); if (others.length) made.push({ ask, options: shuffle([{ t: right, right: true }, ...others.map(t => ({ t }))]) }); };
    if (map.type === 'flow') {
      for (const n of map.root.ch) { const next = nextOf(map, n), after = next.map(x => x.n.t); if (!n.t) continue; next.filter(x => quotable(x.n)).forEach(x => add(`What comes after “${n.t}”${x.r.t ? ` if ${x.r.t}` : ''}?`, x.n.t, map.root.ch.filter(m => m !== n && quotable(m) && !after.includes(m.t)).map(m => m.t))); }
    } else {
      const all = []; walk(map.root, (n, p) => { if (p && quotable(n) && n.t && n.k !== 'question') all.push({ n, p }); });
      walk(map.root, p => { const mine = p.ch.filter(c => quotable(c) && c.t && c.k !== 'question'); if (!p.t || !mine.length) return; const inside = new Set(); walk(p, n => inside.add(n.t)); const c = mine[Math.floor(Math.random() * mine.length)]; add(`Which of these is part of “${p.t.split('\n')[0]}”?`, c.t, all.filter(x => !inside.has(x.n.t)).map(x => x.n.t)); });
    }
    return shuffle(made).slice(0, 20);
  }

  const words = c => `<li dir="auto" class="${c.k === 'ayah' ? 'q' : ''}">${c.img ? `<img alt="" src="${c.img}">` : ''}${esc(c.t)}${c.src ? `<small dir="auto">${esc(c.src)}</small>` : ''}</li>`;
  const frame = (main, nav) => { $('show').innerHTML = `<div class="in"><div>${main}</div></div><nav>${nav}<button data-end>Finish</button></nav>`; };
  const on = (q, f) => $('show').querySelectorAll(q).forEach(b => b.onclick = () => f(b));

  function runCards(map, end) {
    const all = cards(map); let deck = shuffle(all), known = 0, open = false;
    const draw = () => {
      const c = deck[0];
      if (!c) { frame(`<h1>All ${all.length} cards done</h1><p class="big">Do them again tomorrow to keep them in memory.</p>`, '<button data-again>Start again</button>'); on('[data-again]', () => { deck = shuffle(all); known = 0; draw(); }); on('[data-end]', end); return; }
      const long = c.front.k === 'ayah' || c.front.t.length > 160;
      frame(`<div class="path" dir="auto">${esc(c.hint)}</div>${long ? `<ul>${words(c.front)}</ul>` : `<h1 dir="auto">${esc(c.front.t)}</h1>`}${c.front.img ? `<img alt="" src="${c.front.img}">` : ''}${open ? `<ul class="answer">${c.back.map(words).join('')}</ul>${c.note ? `<p class="big" dir="auto">${esc(c.note)}</p>` : ''}` : ''}`,
        `<span>${known} of ${all.length} known</span>${open ? '<button data-no>Again later</button><button class="hot" data-yes>I knew it</button>' : '<button class="hot" data-flip>Show answer</button>'}`);
      on('[data-flip]', () => { open = true; draw(); }); on('[data-yes]', () => { known++; deck.shift(); open = false; draw(); }); on('[data-no]', () => { deck.push(deck.shift()); open = false; draw(); }); on('[data-end]', end);
      $('show').querySelector('.hot').focus();
    };
    draw();
  }

  function runQuiz(map, end) {
    let list = quiz(map), at = 0, score = 0;
    const draw = () => {
      const q = list[at];
      if (!q) { frame(`<h1>${score} of ${list.length} right</h1>`, '<button data-again>Try again</button>'); on('[data-again]', () => { list = quiz(map); at = score = 0; draw(); }); on('[data-end]', end); return; }
      const many = q.options.filter(o => o.right).length > 1;
      frame(`<div class="path">Question ${at + 1} of ${list.length}</div><h1 dir="auto">${esc(q.ask)}</h1>${many ? '<p class="big">More than one is right. Choose any one.</p>' : ''}<div class="options">${q.options.map((o, i) => `<button data-o="${i}" dir="auto">${esc(o.t)}</button>`).join('')}</div><p class="big" id="q-say" role="status"></p>`, `<span id="q-n">${score} right</span><button class="hot" data-next hidden>Next</button>`);
      on('[data-o]', b => {
        const good = q.options[b.dataset.o].right; if (good) score++;
        $('show').querySelectorAll('[data-o]').forEach(x => { x.disabled = true; if (q.options[x.dataset.o].right) x.classList.add('yes'); }); if (!good) b.classList.add('no');
        $('q-n').textContent = `${score} right`; $('q-say').textContent = (good ? 'Right.' : 'Not this one. The right answer is marked.') + (q.why ? ' ' + q.why : ''); const n = $('show').querySelector('[data-next]'); n.hidden = false; n.focus();
      });
      on('[data-next]', () => { at++; draw(); }); on('[data-end]', end);
    };
    draw();
  }
  return { cards, quiz, runCards, runQuiz };
})();
