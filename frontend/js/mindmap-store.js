/* Saving for the Mind Map tool. Every change is kept in this browser first,
   then sent to the site. There is no login: a random key made in this browser
   (see backend/mindmap.py) is what makes a map yours. */
const Store = (() => {
  const API = '/api/mindmap';
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  // id -> {title, at, rev, role, ek (edit key), ok (owner key), dirty, shared}. Bodies sit apart, so listing is cheap.
  const index = read('mm:index', {});
  const memory = {};
  let chain = Promise.resolve(), timer = 0, retry = 0;
  const on = { state() {}, moved() {}, conflict() {}, problem() {} };

  const saveIndex = () => write('mm:index', index);
  const body = id => memory[id] || read('mm:d:' + id, null);
  const setBody = (id, data) => { memory[id] = data; return write('mm:d:' + id, data); };
  const forget = id => { delete index[id]; delete memory[id]; try { localStorage.removeItem('mm:d:' + id); } catch {} saveIndex(); };

  const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  const keys = () => { let k = read('mm:keys', []); if (!k.length) { k = [newKey()]; write('mm:keys', k); } return k; };
  const addKey = k => write('mm:keys', [k, ...read('mm:keys', []).filter(x => x !== k)]);

  async function call(method, path, { owner, edit, json } = {}) {
    const headers = {};
    if (owner) headers['X-Map-Owner'] = owner;
    if (edit) headers['X-Map-Edit'] = edit;
    if (json) headers['Content-Type'] = 'application/json';
    let res;
    try { res = await fetch(API + path, { method, headers, body: json && JSON.stringify(json), cache: 'no-store' }); }
    catch { throw Object.assign(new Error('No internet connection.'), { status: 0 }); }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(typeof out.detail === 'string' ? out.detail : 'The site could not do that. Please try again.'), { status: res.status });
    return out;
  }
  const auth = id => ({ owner: index[id]?.ok, edit: index[id]?.ek });
  const isLocal = id => id.startsWith('local-');

  async function push(id) {
    const e = index[id];
    if (!e?.dirty) return;
    const data = body(id), stamp = e.at;
    if (!data) return forget(id);
    const settle = (key, rev) => { const x = index[key]; x.rev = rev; if (x.at === stamp) x.dirty = 0; saveIndex(); };
    try {
      if (isLocal(id)) {
        const owner = keys()[0], made = await call('POST', '', { owner, json: { title: data.title, data } });
        index[made.id] = { ...index[id], role: 'owner', ok: owner };
        setBody(made.id, body(id));
        forget(id);
        settle(made.id, made.rev);
        on.moved(id, made.id);
        if (index[made.id].dirty) queue(made.id);
      } else {
        const done = await call('PUT', '/' + id, { ...auth(id), json: { title: data.title, data, rev: e.rev } });
        settle(id, done.rev);
      }
      retry = 0;
    } catch (err) {
      if (err.status === 409 && !isLocal(id)) on.conflict(id);
      else if (err.status === 404 && !isLocal(id)) {
        // Deleted elsewhere, or the edit link was switched off: keep the person's work as a new map of their own.
        const copy = 'local-' + uid();
        index[copy] = { title: e.title, at: e.at, dirty: 1, role: 'owner' };
        setBody(copy, data); forget(id); on.moved(id, copy);
        on.problem('The saved map is no longer there, so your work is being kept as a new map.');
        queue(copy);
      } else {
        if (err.status && err.status !== 503) on.problem(err.message);
        if (!err.status || err.status >= 500 || err.status === 429) setTimeout(flush, Math.min(300000, 15000 * 2 ** retry++));
      }
    }
    on.state();
  }
  const queue = id => { chain = chain.then(() => push(id)); return chain; };
  const flush = () => { for (const id in index) if (index[id].dirty) queue(id); return chain; };
  addEventListener('online', flush);

  return {
    on, index, read, write, body, isLocal, flush, keys, addKey,
    save(id, map) {
      id ||= 'local-' + uid();
      const e = index[id] ||= { role: 'owner' };
      Object.assign(e, { title: map.title, at: Date.now(), dirty: 1 });
      const kept = setBody(id, JSON.parse(JSON.stringify(map)));
      saveIndex(); on.state();
      clearTimeout(timer); timer = setTimeout(flush, kept ? 900 : 100);
      return id;
    },
    status(id) { const e = index[id]; return !e ? 'none' : e.dirty ? 'waiting' : 'saved'; },
    /* Newest copy of a map. A map with unsent changes is never overwritten. */
    async open(id, edit) {
      if (isLocal(id)) return { data: body(id), role: 'owner' };
      if (edit) index[id] = { ...index[id], ek: edit };
      const e = index[id];
      if (e?.dirty && body(id)) { queue(id); return { data: body(id), role: e.role }; }
      const tries = e?.ok ? [e.ok] : keys();
      try {
        let got, used;
        for (const [i, owner] of tries.entries()) {
          try { got = await call('GET', '/' + id, { owner, edit: e?.ek }); used = owner; }
          catch (err) { if (err.status !== 404 || (i === tries.length - 1 && !got)) throw err; continue; }
          if (got.role === 'owner') break;
        }
        if (index[id]?.dirty) return { data: body(id), role: index[id].role };
        index[id] = { ...index[id], title: got.title, at: got.updated_at * 1000, rev: got.rev, role: got.role, shared: got.shared, sharedKey: got.edit_key, ...(got.role === 'owner' ? { ok: used } : {}) };
        setBody(id, got.data); saveIndex();
        return got;
      } catch (err) {
        if (!err.status && body(id)) return { data: body(id), role: e?.role || 'viewer', offline: true };
        if (edit) forget(id);
        throw err;
      }
    },
    /* Refreshes the list of the person's own maps from the site. */
    async list() {
      const found = new Set();
      for (const owner of keys()) {
        const { maps } = await call('GET', '/mine', { owner });
        for (const m of maps) {
          found.add(m.id);
          const e = index[m.id] ||= {};
          e.ok = owner; e.role = 'owner'; e.shared = m.shared; e.editing = m.editing;
          if (!e.dirty) { e.title = m.title; e.at = m.updated_at * 1000; }
        }
      }
      for (const id in index) if (index[id].role === 'owner' && !isLocal(id) && !index[id].dirty && !found.has(id)) forget(id);
      saveIndex();
    },
    async remove(id) {
      await chain;
      if (!isLocal(id) && index[id]?.role === 'owner') await call('DELETE', '/' + id, auth(id)).catch(e => { if (e.status !== 404) throw e; });
      forget(id);
    },
    async share(id, json) {
      const r = await call('POST', `/${id}/share`, { ...auth(id), json });
      Object.assign(index[id], { shared: r.shared, sharedKey: r.edit_key }); saveIndex();
      return r;
    },
    versions: id => call('GET', `/${id}/versions`, auth(id)),
    version: (id, rev) => call('GET', `/${id}/versions/${rev}`, auth(id)),
    /* After a clash: 'mine' overwrites, 'theirs' drops local changes, 'both' keeps mine as a new map. */
    async settle(id, how) {
      const mine = body(id), latest = await call('GET', '/' + id, auth(id));
      if (how === 'mine') { index[id].rev = latest.rev; saveIndex(); await queue(id); return; }
      Object.assign(index[id], { dirty: 0, rev: latest.rev, title: latest.title, at: latest.updated_at * 1000 });
      setBody(id, latest.data); saveIndex();
      if (how === 'both') { mine.title = (mine.title + ' (my copy)').slice(0, 120); this.save(null, mine); }
    },
  };
})();
