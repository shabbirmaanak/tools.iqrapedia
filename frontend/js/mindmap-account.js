/* Signing in and out, devices, moving maps into an account, and leaving. Signing
   in is optional. The page starts again after each change of person, so nothing
   of one person's is left in memory for the next. */
const Account = (() => {
  // The editor supplies its dialog, message and file helpers.
  const ui = { open() {}, row: () => '', each() {}, say() {}, share() {}, home() {}, download() {} };
  const { who } = Store, api = (method, path, json) => Store.call(method, '/account' + path, { json });
  let ways = null, asking = null;
  const after = v => { try { v ? sessionStorage.setItem('mm:after', JSON.stringify(v)) : sessionStorage.removeItem('mm:after'); } catch {} };
  const wanted = () => { try { return JSON.parse(sessionStorage.getItem('mm:after')); } catch { return null; } };
  const restart = () => location.reload();
  const maps = n => n === 1 ? '1 map' : `${n} maps`;

  /* Asks the site who is signed in here, and starts again if that is not who this page is showing. */
  function check() {
    return asking ||= (async () => {
      try {
        ways = await api('GET', '');
        if (ways.user) { if (Store.become(ways.user)) { restart(); return false; } }
        else if (who) {
          const n = Store.unsent().length; Store.clear(true);
          after({ say: n && !who.shared ? `You were signed out. ${maps(n)} not sent yet will be sent when you sign in again.` : 'You were signed out. Sign in again to see your maps.' }); restart(); return false;
        }
      } catch {} finally { asking = null; }
      return true;
    })();
  }

  let failed = '';
  const trouble = m => { failed = m; const e = $('a-err'); if (e) { e.textContent = m; e.hidden = !m; } };
  const enter = async (path, json, then) => { trouble(''); try { const { user } = await api('POST', path, { ...json, shared: $('a-sh').checked }); after({ ...then, fresh: 1 }); Store.become(user); restart(); return true; } catch (e) { trouble(e.message); return false; } };
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });

  async function signIn(why, then = {}) {
    if (!ways) { ui.open('<h2>Sign in</h2><p>One moment…</p>'); try { ways = await api('GET', ''); } catch (e) { ui.open(`<h2>Sign in</h2><p>${esc(e.message)}</p>${ui.row()}`); return; } }
    if (!ways.google && !ways.email) { ui.open(`<h2>Sign in</h2><p>Signing in is not ready on this site yet. Your maps stay in this browser, and you can download them from the menu.</p>${ui.row()}`); return; }
    ui.open(`<h2>Sign in</h2><p>${why || 'Your maps will be there on your phone and your computer. Other people cannot open them unless you share them.'}</p>
      <label class="c"><input type="checkbox" id="a-sh"><span><b>This is a shared computer</b><br>Your maps are taken off it when you close the browser.</span></label>
      ${ways.google ? '<div id="a-g"></div>' : ''}${ways.google && ways.email ? '<p class="or">or</p>' : ''}
      ${ways.email ? '<form id="a-f"><label for="a-e">Your email address</label><input type="email" id="a-e" autocomplete="email" required maxlength="200"><div class="row"><button class="p">Send me a code</button></div></form>' : ''}
      <p id="a-err" role="alert" hidden></p>${ui.row('Not now')}`);
    if (ways.google) try {
      if (!window.google?.accounts) await script('https://accounts.google.com/gsi/client');
      if (!$('a-g')) return;
      google.accounts.id.initialize({ client_id: ways.google, callback: r => enter('/google', { credential: r.credential }, then) });
      google.accounts.id.renderButton($('a-g'), { theme: 'outline', size: 'large', text: 'signin_with', width: Math.min(320, $('a-g').clientWidth) });
    } catch { if ($('a-g')) $('a-g').innerHTML = '<p>The Google button could not load. Check your internet connection.</p>'; }
    if ($('a-f')) $('a-f').onsubmit = async e => {
      e.preventDefault(); const email = $('a-e').value.trim(), b = $('a-f').querySelector('button'); trouble(''); b.disabled = true;
      try { await api('POST', '/code', { email }); codeStep(email, then); } catch (x) { trouble(x.message); b.disabled = false; }
    };
  }
  function codeStep(email, then) {
    $('a-f').innerHTML = `<label for="a-c">Type the 6 digits we sent to <b dir="ltr">${esc(email)}</b></label><input type="text" id="a-c" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required><p><small>It can take a minute. Look in the spam folder too.</small></p><div class="row"><button class="p">Sign in</button><button type="button" id="a-back">Use another address</button></div>`;
    $('a-c').focus(); $('a-back').onclick = () => signIn('', then);
    $('a-f').onsubmit = async e => { e.preventDefault(); const b = $('a-f').querySelector('.p'); b.disabled = true; if (!await enter('/verify', { email, code: $('a-c').value }, then) && $('a-c')) { b.disabled = false; $('a-c').select(); } };
  }

  /* Maps made here before signing in. On a shared computer they may be someone else's, so none are ticked. */
  function offer(done) {
    const list = Store.guest.list(); if (!list.length) return done({});
    ui.open(`<h2>Move these maps into your account?</h2><p>They were made in this browser without signing in${who.shared ? ', maybe by someone else. Tick only your own' : ''}.</p><div class="list" id="a-pick">${list.map(m => `<label class="c"><input type="checkbox" value="${esc(m.id)}"${who.shared ? '' : ' checked'}><span dir="auto">${esc(m.title)}</span></label>`).join('')}</div><p id="a-err" role="alert" hidden></p><div class="row"><button class="p" id="a-mv">Move them</button><button id="a-no">Leave them here</button></div>`);
    const leave = went => { Store.left = Store.guest.list().map(m => m.id); $('dlg').close(); done(went); };
    $('a-no').onclick = () => leave({});
    $('a-mv').onclick = async () => {
      const ids = [...document.querySelectorAll('#a-pick input:checked')].map(x => x.value); if (!ids.length) return leave({}); $('a-mv').disabled = true; trouble('');
      try { const went = await Store.guest.move(ids); ui.say(`${maps(Object.keys(went).length)} moved into your account.`); leave(went); }
      catch (e) { offer(done); trouble(`${e.message} Maps not moved yet are still here.`); }
    };
  }

  /* Once the page is up: say what happened, offer to move maps, then go on with what the person was doing. */
  function begin() {
    const next = wanted(); after(null); if (next?.say) ui.say(next.say);
    if (!who) return;
    const go = went => { const i = went[next?.share] || next?.share; if (i && !Store.isLocal(i)) ui.share(i); else if (Object.keys(went).length) ui.home(); };
    const known = Store.left; Store.guest.list().some(m => !known.includes(m.id)) ? offer(go) : go({});
  }

  async function signOut() {
    ui.open('<h2>Sign out</h2><p>Sending your last changes…</p>'); await Store.flush();
    const left = Store.unsent();
    const leave = async () => { try { await api('POST', '/sign-out'); } catch (e) { ui.open(`<h2>Sign out</h2><p>${esc(e.message)} You are still signed in.</p>${ui.row()}`); return; } Store.clear(); after({ say: 'You are signed out. Your maps are no longer on this device.' }); location.replace(location.pathname); };
    if (!left.length) return leave();
    ui.open(`<h2>Some changes are not sent yet</h2><p>If you sign out now, the latest changes to ${maps(left.length)} will be lost: <span dir="auto">${left.map(i => esc(Store.index[i].title)).join(', ')}</span>.</p><div class="row"><button class="p" id="a-try">Try sending again</button><button id="a-dl">Download them</button><button id="a-go">Sign out and lose them</button></div>${ui.row('Stay signed in')}`);
    $('a-try').onclick = signOut; $('a-go').onclick = leave; $('a-dl').onclick = () => ui.download('my-unsent-maps.json', JSON.stringify({ maps: left.map(i => Store.body(i)) }), 'application/json');
  }

  async function panel() {
    if (!who) return signIn();
    const extra = Store.guest.list().length, day = t => new Date(t * 1000).toLocaleDateString([], { dateStyle: 'medium' });
    ui.open(`<h2>My account</h2><p>${who.name ? `<b dir="auto">${esc(who.name)}</b><br>` : ''}<span dir="ltr">${esc(who.email)}</span></p><div class="row"><button class="p" id="a-out">Sign out</button><button id="a-all">Download all my maps</button>${extra ? `<button id="a-in">Move ${maps(extra)} from this browser</button>` : ''}</div>
      <h2>Where you are signed in</h2><div class="list" id="a-dev"><p>Loading…</p></div>
      <h2>Delete my account</h2><p>This removes your account and all your maps at once. They cannot be brought back, and links you shared stop working.</p><p id="a-err" role="alert" hidden></p><div class="row"><button id="a-del">Delete my account and maps</button></div>${ui.row()}`);
    $('a-out').onclick = signOut; if (extra) $('a-in').onclick = () => offer(() => ui.home());
    $('a-all').onclick = async () => { trouble(''); try { await Store.flush(); ui.download('my-maps.json', JSON.stringify(await api('GET', '/download')), 'application/json'); } catch (e) { ui.say(e.message); } };
    $('a-del').onclick = async e => { const b = e.target; if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Yes, delete everything for good'; b.classList.add('bad'); return; } b.disabled = true; try { await api('DELETE', ''); Store.clear(); after({ say: 'Your account and maps are deleted.' }); location.replace(location.pathname); } catch (x) { trouble(x.message); b.disabled = false; } };
    const list = async () => {
      let d; try { d = (await api('GET', '/devices')).devices; } catch (e) { if ($('a-dev')) $('a-dev').innerHTML = `<p>${esc(e.message)}</p>`; return; } if (!$('a-dev')) return;
      $('a-dev').innerHTML = d.map(x => `<div><span class="o"><b>${esc(x.device)}</b><small>${x.here ? 'This one' : `Last used ${day(x.seen)}`}, signed in ${day(x.since)}${x.shared ? ', shared computer' : ''}</small></span>${x.here ? '' : `<button data-dev="${esc(x.id)}">Sign out</button>`}</div>`).join('') + (d.length > 2 ? '<button data-dev="others">Sign out everywhere else</button>' : '');
      ui.each('[data-dev]', async b => { b.disabled = true; try { await api('DELETE', '/devices/' + b.dataset.dev); } catch (e) { ui.say(e.message); } list(); });
    };
    list();
  }
  Store.on.signedOut = check;
  return { ui, who, check, begin, signIn, panel };
})();
