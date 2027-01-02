/* The front page of the tool: start buttons, the person's own maps, and the template gallery. */
const Home = (() => {
  const on = { open() {}, make() {}, copy() {}, say() {}, branches: () => '' };
  let cat = 'All', query = '';
  const box = $('land'), icon = n => `<i class="ms" aria-hidden="true">${n}</i>`, pics = new Map();
  const picture = (map, big) => `<span class="pic th ${map.theme}${big ? ' big' : ''}">${Draw.thumb(map)}</span>`;
  const preview = t => { if (!pics.has(t.id)) pics.set(t.id, picture(Templates.make(t, on.branches()))); return pics.get(t.id); };
  const card = t => `<button class="card" data-tpl="${t.id}">${preview(t)}<b>${t.name}</b><small>${t.about}</small></button>`;
  const when = at => { const d = Math.floor((Date.now() - at) / 864e5); return Date.now() - at < 36e5 ? 'Just now' : d < 1 ? 'Today' : d < 2 ? 'Yesterday' : new Date(at).toLocaleDateString([], { dateStyle: 'medium' }); };

  function gallery() {
    $('g-cats').innerHTML = ['All', ...Templates.cats].map(c => `<button data-cat="${c}" aria-pressed="${c === cat && !query}">${c}</button>`).join('');
    const grid = l => `<div class="cards">${l.map(card).join('')}</div>`;
    if (query) { const l = Templates.find(query); $('g-list').innerHTML = l.length ? grid(l) : '<p>No template matches these words. Try another word, or start blank.</p>'; }
    else if (cat !== 'All') $('g-list').innerHTML = grid(Templates.list.filter(t => t.cat === cat));
    else $('g-list').innerHTML = `<h3>Popular</h3>${grid(Templates.list.filter(t => t.top).slice(0, 8))}` + Templates.cats.map(c => { const l = Templates.list.filter(t => t.cat === c), rest = l.filter(t => !t.top && !t.name.startsWith('Blank')); return `<div class="line"><h3>${c}</h3><button data-cat="${c}">See all ${l.length}</button></div>${grid(rest.slice(0, 4))}`; }).join('');
    box.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { cat = b.dataset.cat; query = $('g-q').value = ''; gallery(); if (!b.closest('#g-cats')) $('g-cats').scrollIntoView({ block: 'start' }); });
    box.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => on.make(Templates.get(b.dataset.tpl)));
  }

  function mine() {
    const ids = Object.keys(Store.index).sort((a, b) => Store.index[b].at - Store.index[a].at), hit = ids.filter(i => !query || Store.index[i].title.toLowerCase().includes(query.toLowerCase()));
    const bin = Store.deleted.length; $('mine').hidden = !ids.length && !bin; box.classList.toggle('back', !!ids.length); $('m-here').hidden = !ids.some(i => Store.stays(i)); $('m-bin').hidden = !bin; $('m-bin').textContent = `Deleted maps (${bin})`; if (!ids.length) { $('m-list').innerHTML = '<p>You have no maps now.</p>'; $('m-all').hidden = true; return; }
    const all = $('mine').dataset.all || query, tag = (e, i) => [e.role === 'viewer' ? 'View only' : e.role === 'editor' ? 'Shared with you' : e.shared ? 'Shared by link' : '', when(e.at), Store.stays(i) ? 'on this device only' : e.dirty ? 'not sent yet' : ''].filter(Boolean).join(', ');
    $('m-list').innerHTML = (all ? hit : hit.slice(0, 4)).map(i => { const e = Store.index[i]; let pic = ''; try { const b = Store.body(i); if (b) pic = picture(cleanMap(b)); } catch {} const own = e.role === 'owner'; return `<div class="card own"><button data-o="${esc(i)}">${pic || `<span class="pic">${icon('account_tree')}</span>`}<b dir="auto">${esc(e.title)}</b><small>${tag(e, i)}</small></button><span class="acts"><button data-c="${esc(i)}" title="Make a copy" aria-label="Make a copy">${icon('content_copy')}</button><button data-d="${esc(i)}" title="${own ? 'Delete' : 'Remove from my list'}" aria-label="${own ? 'Delete' : 'Remove from my list'}">${icon('delete')}</button></span></div>`; }).join('') || '<p>None of your maps match these words.</p>';
    $('m-all').hidden = !!all || ids.length <= 4; $('m-all').textContent = `See all ${ids.length}`; $('m-all').onclick = () => { $('mine').dataset.all = 1; mine(); };
    const each = (q, f) => $('m-list').querySelectorAll(q).forEach(b => b.onclick = () => f(b, b.dataset));
    each('[data-o]', (b, d) => on.open(d.o)); each('[data-c]', (b, d) => on.copy(d.c));
    each('[data-d]', async (b, d) => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = Store.stays(d.d) ? 'Delete for good?' : Store.index[d.d].role === 'owner' ? 'Delete?' : 'Remove?'; return; } b.disabled = true; try { await Store.remove(d.d); on.gone(d.d); Store.list().then(mine, () => {}); } catch (e) { on.say(e.message); } mine(); });
  }

  // Scrolled by hand: a # address would count as a Back step.
  box.querySelectorAll('a[href^="#"]').forEach(a => a.onclick = e => { e.preventDefault(); $(a.getAttribute('href').slice(1)).scrollIntoView(); });
  $('m-sign').onclick = () => Account.signIn();
  $('m-bin').onclick = () => {
    const { ui } = Account, day = t => new Date((t + 30 * 86400) * 1000).toLocaleDateString([], { dateStyle: 'medium' });
    ui.open(`<h2>Deleted maps</h2><p>You can bring a map back until the date beside it. Its share links stay off.</p><div class="list">${Store.deleted.map(m => `<div><span class="o"><b dir="auto">${esc(m.title)}</b><small>Kept until ${day(m.deleted_at)}</small></span><button data-back="${esc(m.id)}">Bring back</button></div>`).join('')}</div>${ui.row()}`);
    ui.each('[data-back]', async b => { b.disabled = true; try { await Store.restore(b.dataset.back); await Store.list(); $('dlg').close(); on.say('The map is back.'); } catch (e) { on.say(e.message); b.disabled = false; } mine(); });
  };
  let typing = 0;
  $('g-q').oninput = () => { clearTimeout(typing); typing = setTimeout(() => { query = $('g-q').value.trim(); gallery(); mine(); }, 120); };
  $('h-map').onclick = () => on.make(Templates.get('blank-mind-map')); $('h-flow').onclick = () => on.make(Templates.get('blank-workflow'));

  return {
    on,
    /* The pictures depend on the chosen perspective, so they are drawn again when it changes. */
    fresh() { pics.delete('topic-with-deeni-view'); },
    show(sample, top) { box.hidden = false; if (top) { query = $('g-q').value = ''; box.scrollTo({ top: 0, behavior: 'instant' }); } if (!$('h-pic').firstChild) $('h-pic').innerHTML = picture(cleanMap(sample), true); gallery(); mine(); Store.list().then(() => { if (!box.hidden && !box.querySelector('[data-sure]')) mine(); }, () => {}); },
    hide() { box.hidden = true; }, get open() { return !box.hidden; }, refresh: mine,
  };
})();
