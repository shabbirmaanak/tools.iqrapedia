/* Saving for the Mind Map tool. Every change is kept in this browser first.
   Signed in, it is then sent to the person's account (backend/mindmap.py), so
   it is there on their other devices. Without an account, a map someone makes
   stays in this browser and is never sent. */
const Store = (() => {
  const API = '/api/mindmap';
  const get = (box, k, d) => { try { return JSON.parse(box.getItem(k)) ?? d; } catch { return d; } };
  const put = (box, k, v) => { try { box.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const drop = (box, k) => { try { box.removeItem(k); } catch {} };
  const L = (() => { try { return localStorage; } catch { return null; } })(), S = (() => { try { return sessionStorage; } catch { return null; } })();
  // {id, email, name, shared}. On a shared computer everything goes in sessionStorage, which goes when the tab closes.
  const who = get(S, 'mm:who', null) || get(L, 'mm:who', null), box = who?.shared ? S : L, P = who ? `mm:${who.id}:` : 'mm:';
  const read = (k, d) => get(box, k, d), write = (k, v) => put(box, k, v);
  // id -> {title, at, rev, role, ek (edit key), dirty, shared}. Bodies sit apart, so listing is cheap.
  const index = read(P + 'index', {});
  const memory = {}, full = new Set();
  let timer = 0, retry = 0, chain = Promise.resolve(), deleted = [];
  const on = { state() {}, moved() {}, conflict() {}, problem() {}, changed() {}, signedOut() {} };

  /* Other tabs write the same list, so only the entries that changed here are put into it. */
  const keep = (...ids) => { const now = read(P + 'index', {}); for (const i of ids) index[i] ? now[i] = index[i] : delete now[i]; return write(P + 'index', now); };
  const catchUp = () => { const now = read(P + 'index', null); if (!now) return; for (const i in index) if (!now[i] && !full.has(i)) { delete index[i]; delete memory[i]; } for (const i in now) { if (now[i].at !== index[i]?.at) delete memory[i]; index[i] = now[i]; } };
  addEventListener('storage', e => {
    if (e.key === 'mm:who' && !who?.shared) return location.reload();
    if (e.key === P + 'index') { const was = Object.fromEntries(Object.entries(index).map(([i, x]) => [i, x.at])); catchUp(); for (const i in index) if (was[i] && was[i] !== index[i].at) on.changed(i); on.state(); }
  });
  const body = id => memory[id] || read(P + 'd:' + id, null);
  const setBody = (id, data) => { memory[id] = data; const ok = write(P + 'd:' + id, data); ok ? full.delete(id) : full.add(id); return ok; };
  const forget = id => { delete index[id]; delete memory[id]; full.delete(id); drop(box, P + 'd:' + id); keep(id); };

  async function call(method, path, { edit, json } = {}) {
    const headers = {};
    if (who) headers['X-Map-User'] = who.id;
    if (edit) headers['X-Map-Edit'] = edit;
    if (json) headers['Content-Type'] = 'application/json';
    let res;
    try { res = await fetch(API + path, { method, headers, body: json && JSON.stringify(json), cache: 'no-store' }); }
    catch { throw Object.assign(new Error('No internet connection.'), { status: 0 }); }
    const out = await res.json().catch(() => ({}));
    if (res.status === 401 && who && !path.startsWith('/account')) on.signedOut();
    if (!res.ok) throw Object.assign(new Error(typeof out.detail === 'string' ? out.detail : 'The site could not do that. Please try again.'), { status: res.status });
    return out;
  }
  const auth = id => ({ edit: index[id]?.ek });
  const isLocal = id => id.startsWith('local-'), stays = id => !who && isLocal(id);

  async function send(id) {
    catchUp();
    const e = index[id];
    if (!e?.dirty || stays(id)) return;
    const data = body(id), stamp = e.at;
    if (!data) return forget(id);
    const settle = (key, rev) => { const x = index[key]; x.rev = rev; if (x.at === stamp) x.dirty = 0; keep(key); };
    try {
      if (isLocal(id)) {
        const made = await call('POST', '', { json: { title: data.title, data } });
        index[made.id] = { ...index[id], role: 'owner' };
        setBody(made.id, body(id)); settle(made.id, made.rev);
        forget(id);
        on.moved(id, made.id);
        if (index[made.id].dirty) queue(made.id);
      } else {
        const done = await call('PUT', '/' + id, { ...auth(id), json: { title: data.title, data, rev: e.rev } });
        settle(id, done.rev);
      }
      retry = 0;
    } catch (err) {
      if (err.status === 409 && !isLocal(id)) {
        // The site may already have this very save, when only its answer was lost on a weak connection.
        const now = await call('GET', '/' + id, auth(id)).catch(() => null);
        if (now && JSON.stringify(now.data) === JSON.stringify(data)) { settle(id, now.rev); if (index[id].dirty) queue(id); } else on.conflict(id);
      }
      else if (err.status === 404 && !isLocal(id)) {
        // Deleted elsewhere, or the edit link was switched off: keep the person's work as a new map of their own.
        const copy = 'local-' + uid();
        index[copy] = { title: e.title, at: e.at, dirty: 1, role: 'owner' };
        setBody(copy, data); keep(copy); forget(id); on.moved(id, copy);
        on.problem('The saved map is no longer there, so your work is being kept as a new map.');
        queue(copy);
      } else {
        if (err.status && ![401, 503].includes(err.status)) on.problem(err.message);
        if (!err.status || err.status >= 500 || err.status === 429) setTimeout(flush, Math.min(300000, 15000 * 2 ** retry++));
      }
    }
    on.state();
  }
  // One tab sends at a time, so a new map is not sent twice.
  const push = id => navigator.locks ? navigator.locks.request('mm-send', () => send(id)) : send(id);
  const queue = id => { chain = chain.then(() => push(id)).catch(() => {}); return chain; };
  const flush = () => { for (const id in index) if (index[id].dirty && !stays(id)) queue(id); return chain; };
  addEventListener('online', flush);

  /* Maps made here without an account, seen from a signed-in page. */
  const guest = {
    list() { const all = get(L, 'mm:index', {}); return Object.keys(all).filter(i => isLocal(i)).map(i => ({ id: i, title: all[i].title, at: all[i].at })).sort((a, b) => b.at - a.at); },
    /* Sends each map to the account, and removes it here only once it has arrived. */
    async move(ids) {
      const went = {};
      for (const i of ids) {
        const data = get(L, 'mm:d:' + i, null); if (!data) continue;
        const made = await call('POST', '', { json: { title: data.title, data } });
        index[made.id] = { title: data.title, at: made.updated_at * 1000, rev: made.rev, role: 'owner', dirty: 0 }; setBody(made.id, data); keep(made.id);
        const all = get(L, 'mm:index', {}); delete all[i]; put(L, 'mm:index', all); drop(L, 'mm:d:' + i); went[i] = made.id;
      }
      return went;
    },
  };

  /* Takes this person's maps out of this browser. `unsent` leaves the ones the account does not have yet, for their next sign-in. */
  function clear(unsent) {
    for (const i in index) if (!(unsent && index[i].dirty)) forget(i);
    if (!Object.keys(read(P + 'index', {})).length) drop(box, P + 'index');
    for (const k of ['mm:clip', 'mm:last', P + 'left']) drop(box, k);
    drop(S, 'mm:who'); drop(L, 'mm:who');
  }

  return {
    on, index, who, guest, read, write, body, isLocal, stays, flush, call, clear,
    get deleted() { return deleted; },
    get left() { return read(P + 'left', []); }, set left(ids) { write(P + 'left', ids); },
    /* True when the page has to start again as this person. */
    become(user) { if (JSON.stringify(user) === JSON.stringify(who)) return false; const b = user.shared ? S : L; if (user.shared) drop(L, 'mm:who'); else drop(S, 'mm:who'); return put(b, 'mm:who', user); },
    unsent: () => Object.keys(index).filter(i => index[i].dirty && !stays(i)),
    save(id, map) {
      id ||= 'local-' + uid();
      const e = index[id] ||= { role: 'owner' };
      Object.assign(e, { title: map.title, at: Math.max(Date.now(), (e.at || 0) + 1), dirty: 1 });
      const kept = setBody(id, JSON.parse(JSON.stringify(map)));
      if (!keep(id)) full.add(id);
      on.state();
      clearTimeout(timer); timer = setTimeout(flush, kept ? 900 : 100);
      return id;
    },
    status(id) { const e = index[id]; return !e ? 'none' : stays(id) ? full.has(id) ? 'full' : 'here' : e.dirty ? 'waiting' : 'saved'; },
    /* Newest copy of a map. A map with unsent changes is never overwritten. */
    async open(id, edit) {
      if (isLocal(id)) { const data = body(id); if (!data) throw new Error('That map is not in this browser. A map made without signing in stays on the device it was made on.'); return { data, role: 'owner' }; }
      if (edit) index[id] = { ...index[id], ek: edit };
      const e = index[id];
      if (e?.dirty && body(id)) { queue(id); return { data: body(id), role: e.role }; }
      try {
        const got = await call('GET', '/' + id, auth(id));
        if (index[id]?.dirty) return { data: body(id), role: index[id].role };
        index[id] = { ...index[id], title: got.title, at: got.updated_at * 1000, rev: got.rev, role: got.role, shared: got.shared, sharedKey: got.edit_key };
        setBody(id, got.data); keep(id);
        return got;
      } catch (err) {
        if (!err.status && body(id)) return { data: body(id), role: e?.role || 'viewer', offline: true };
        if (edit) forget(id);
        throw err;
      }
    },
    /* Refreshes the list of the person's own maps from their account. */
    async list() {
      if (!who) return;
      const got = await call('GET', '/mine'), found = new Set(got.maps.map(m => m.id));
      deleted = got.deleted;
      for (const m of got.maps) {
        const e = index[m.id] ||= {};
        e.role = 'owner'; e.shared = m.shared; e.editing = m.editing;
        if (!e.dirty) { if (e.rev !== m.rev) { delete memory[m.id]; drop(box, P + 'd:' + m.id); } e.title = m.title; e.at = m.updated_at * 1000; }
      }
      keep(...found);
      for (const id in index) if (index[id].role === 'owner' && !isLocal(id) && !index[id].dirty && !found.has(id)) forget(id);
    },
    async remove(id) {
      await chain;
      if (!isLocal(id) && index[id]?.role === 'owner') await call('DELETE', '/' + id).catch(e => { if (e.status !== 404) throw e; });
      forget(id);
    },
    restore: id => call('POST', `/${id}/restore`),
    async share(id, json) {
      const r = await call('POST', `/${id}/share`, { json });
      Object.assign(index[id], { shared: r.shared, sharedKey: r.edit_key }); keep(id);
      return r;
    },
    versions: id => call('GET', `/${id}/versions`, auth(id)),
    version: (id, rev) => call('GET', `/${id}/versions/${rev}`, auth(id)),
    /* After a clash: 'mine' overwrites, 'theirs' drops local changes, 'both' keeps mine as a new map. */
    async settle(id, how) {
      const mine = body(id), latest = await call('GET', '/' + id, auth(id));
      if (how === 'mine') { index[id].rev = latest.rev; keep(id); await queue(id); return; }
      Object.assign(index[id], { dirty: 0, rev: latest.rev, title: latest.title, at: latest.updated_at * 1000 });
      setBody(id, latest.data); keep(id);
      if (how === 'both') { mine.title = (mine.title + ' (my copy)').slice(0, 120); this.save(null, mine); }
    },
  };
})();
