/* BizDesk sign-in, business set-up and staff management (Supabase Auth) */
function route() { return location.hash == '#pos'; }
const aerr = m => { const e = $('#lerr'); if (e) e.textContent = m; };

/* ----- screens shown before anyone is signed in ----- */
function authUI(pos) {
  const nm = esc(S.set.name || 'BizDesk');
  const logo = S.set.logo ? `<img src="${S.set.logo}" width="44" height="44" style="border-radius:8px;object-fit:cover" alt="">` : '';
  const hd = t => `<div class="row">${logo}<div><h2>${nm}</h2><span class="mut">${t}</span></div></div>`;
  const wrap = h => `<div class="login"><div class="card">${h}</div></div>`;
  const other = `<a href="${pos ? '#' : '#pos'}" onclick="setTimeout(render)">${pos ? 'Owner / manager page' : 'Cashier POS page'}</a>`;
  const E = '<div id="lerr" class="bad"></div>';
  if (AS == 'loading') return wrap(hd('Loading…'));
  if (AS == 'offline') return wrap(hd('No internet') + '<p>Connect to the internet once to sign in on this device. After that it keeps working offline.</p><button class="btn" onclick="location.reload()">Try again</button>');
  if (AS == 'confirm') return wrap(hd('Check your email') + '<p>We sent you a link to confirm your email address. Open it, then sign in here.</p><button class="btn" onclick="AS=\'signin\';render()">Go to sign in</button>');
  if (AS == 'inactive') return wrap(hd('Account switched off') + '<p>The owner has switched this account off. Please ask the owner.</p><button class="btn g" onclick="logout()">Sign out</button>');
  if (AS == 'recover') return wrap(hd('Choose a new password') + `<label>New password<input id="ap" type="password" autocomplete="new-password"></label>${E}<button class="btn" onclick="doRecover()">Save password</button>`);
  if (AS == 'nomember' || AS == 'signup') {
    const nomem = AS == 'nomember';
    return wrap(hd(nomem ? 'Set up your business' : 'Create your business account') +
      `<label>Business name<input id="a_biz"></label><label>Your name<input id="a_own"></label>` +
      (nomem ? '' : `<label>Email<input id="ae" type="email" autocomplete="username"></label><label>Password (6 or more characters)<input id="ap" type="password" autocomplete="new-password"></label>`) +
      `${E}<button class="btn" onclick="${nomem ? 'doSetup()' : 'doSignup()'}">${nomem ? 'Create my business' : 'Create account'}</button>` +
      (nomem ? '<a onclick="logout()">Sign out</a>' : '<a onclick="AS=\'signin\';render()">I already have an account</a>'));
  }
  return wrap(hd(pos ? 'Cashier sign-in (POS)' : 'Sign in') +
    `<label>Email<input id="ae" type="email" autocomplete="username"></label><label>Password<input id="ap" type="password" autocomplete="current-password" onkeydown="event.key=='Enter'&&doLogin()"></label>${langSel()}<div>${themeBtn()}${installBtn()}</div>${E}<button class="btn" onclick="doLogin()">Sign in</button>` +
    `<a onclick="AS='signup';render()">Create a new business account</a><a onclick="forgot()">Forgot password?</a>${other}`);
}

/* ----- sign in / out ----- */
async function doLogin() {
  if (Date.now() < LK.t) return aerr('Too many wrong tries. Please wait one minute.');
  const email = $('#ae').value.trim(), password = $('#ap').value;
  if (!email || !password) return aerr('Enter your email and password.');
  aerr('Signing in…');
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) { if (++LK.n >= 5) { LK.t = Date.now() + 60000; LK.n = 0; } return aerr(/fetch|network/i.test(error.message) ? 'No internet connection.' : 'Wrong email or password.'); }
  LK.n = 0;
  await enter(data.user); render();
}
async function logout() {
  try { await persist(); if (sb) await sb.auth.signOut(); } catch (e) { /* ignore */ }
  user = null; PROF = null; cart = []; AS = IS_LOCAL ? 'ok' : 'signin';
  try { await IDB.setMany({ PROF: null }); } catch (e) { /* ignore */ }
  render();
}
async function loadProfile(u) {
  let m = null, err = null;
  try { const r = await sb.from('members').select('name,role,branch_id,business_id,active').eq('user_id', u.id).maybeSingle(); m = r.data; err = r.error; }
  catch (e) { err = e; }
  if (err) {
    if (isNet(err) && PROF && PROF.id == u.id) { user = toUser(PROF); return 'ok'; }   /* offline: use the saved profile */
    return isNet(err) ? 'offline' : 'nomember';
  }
  if (!m) return 'nomember';
  if (!m.active) return 'inactive';
  PROF = { id: u.id, biz: m.business_id, name: m.name, role: m.role, b: m.branch_id || '', email: u.email };
  if (S.biz != PROF.biz) { const keep = S.biz === '' && S.ready; if (!keep) { S = emptyState(); mig(); SIGS = {}; CUR = {}; } S.biz = PROF.biz; }
  user = toUser(PROF);
  persistSoon();
  return 'ok';
}
async function enter(u) {
  const r = await loadProfile(u);
  AS = r == 'ok' ? 'ok' : r;
  if (r != 'ok') { user = null; return; }
  if (user.role == 'cashier') { br = user.b; if (location.hash != '#pos') location.hash = '#pos'; }
  syncSoon(100); loadMem();
  if (!window._timers) { window._timers = 1; startTimers(); }
}

/* ----- creating a business ----- */
async function doSignup() {
  const nm = $('#a_biz').value.trim(), on = $('#a_own').value.trim(), email = $('#ae').value.trim(), password = $('#ap').value;
  if (!nm || !on || !email || password.length < 6) return aerr('Fill in every box. The password needs 6 or more characters.');
  aerr('Creating…');
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) return aerr(error.message);
  if (!data.session) { AS = 'confirm'; return render(); }
  await makeBiz(nm, on);
}
async function doSetup() {
  const nm = $('#a_biz').value.trim(), on = $('#a_own').value.trim();
  if (!nm || !on) return aerr('Fill in both boxes.');
  await makeBiz(nm, on);
}
async function makeBiz(nm, on) {
  const { data, error } = await sb.rpc('create_business', { p_name: nm, p_owner: on });
  if (error) return aerr(error.message);
  S = emptyState(); mig(); S.set.name = nm; S.biz = data; S.ready = true; SIGS = {}; CUR = {};
  const { data: d2 } = await sb.auth.getSession();
  await enter(d2.session.user); render();
}

/* ----- password reset ----- */
function forgot() {
  fm('Reset password', [{ k: 'e', l: 'Your email', t: 'email' }], r => {
    if (!r.e) return ferr('Enter your email.');
    return sb.auth.resetPasswordForEmail(r.e.trim(), { redirectTo: location.origin + location.pathname }).then(x => {
      if (x.error) return x.error.message;
      setTimeout(() => modal('<h3>Check your email</h3><p>We sent you a link to choose a new password.</p><button class="btn g" onclick="modal()">Close</button>'));
      return '';
    });
  }, 'Send link');
}
async function doRecover() {
  const p = $('#ap').value;
  if (p.length < 6) return aerr('The password needs 6 or more characters.');
  const { error } = await sb.auth.updateUser({ password: p });
  if (error) return aerr(error.message);
  const { data } = await sb.auth.getSession();
  await enter(data.session.user); render();
}
function changePass() {
  if (!sb) return;
  fm('Change my password', [{ k: 'p', l: 'New password (6 or more characters)', t: 'password' }], r =>
    r.p.length < 6 ? ferr('Too short.') : sb.auth.updateUser({ password: r.p }).then(x => x.error ? x.error.message : ''));
}

/* ----- discount approval PIN (checked on the server, needs internet) ----- */
function setApin() {
  if (!sb) return;
  fm('My discount-approval PIN', [{ k: 'p', l: 'PIN (4 to 8 numbers)', t: 'password' }], r =>
    !/^\d{4,8}$/.test(r.p) ? ferr('PIN must be 4 to 8 numbers.') :
      sb.rpc('set_approval_pin', { p_pin: r.p }).then(x => {
        if (x.error) return x.error.message;
        setTimeout(() => modal('<h3>PIN saved</h3><p>A cashier can ask you to approve a big discount by typing this PIN. Approval needs an internet connection.</p><button class="btn g" onclick="modal()">Close</button>'));
        return '';
      }));
}
async function approve(pin) {
  if (!sb || !online()) return null;
  try { const { data, error } = await sb.rpc('check_approval', { p_pin: pin }); return error ? null : data; } catch (e) { return null; }
}

/* ----- staff ----- */
async function loadMem() {
  if (!sb || !PROF || PROF.role == 'cashier' || !online()) return;
  try {
    const { data } = await sb.from('members').select('user_id,name,role,branch_id,active,email').order('name');
    if (data) { MEM = data; if (view == 'settings' && $('#modal').hidden) render(); }
  } catch (e) { /* offline */ }
}
function noSync() { modal('<h3>Needs the online version</h3><p>Staff accounts and passwords are available once the app is connected to Supabase (see the setup guide).</p><button class="btn g" onclick="modal()">Close</button>'); }
function staffForm(id) {
  if (!sb) return noSync();
  const u = id ? MEM.find(x => x.user_id == id) : { name: '', role: 'cashier', branch_id: S.br[0].id }, ow = u.role == 'owner';
  fm(id ? 'Edit staff' : 'New staff', [
    { k: 'n', l: 'Name', v: u.name },
    ...(id ? [] : [{ k: 'e', l: 'Email (they sign in with this)', t: 'email' }, { k: 'pw', l: 'Password (6 or more characters)' }]),
    ...(ow ? [] : [{ k: 'role', l: 'Role', o: [['cashier', 'Cashier (POS only)'], ['manager', 'Manager (all pages except Settings)']], v: u.role }, { k: 'b', l: 'Branch', o: brOpts(), v: u.branch_id }])
  ], r => {
    const n = cleanN(r.n);
    if (!n) return ferr('Enter a name.');
    if (id) return sb.from('members').update(ow ? { name: n } : { name: n, role: r.role, branch_id: r.b }).eq('user_id', id).then(x => { if (x.error) return x.error.message; audit('Staff edited', n); save(); loadMem(); return ''; });
    if (!r.e || r.pw.length < 6) return ferr('Enter an email and a password of 6 or more characters.');
    return addStaff(r.e.trim(), r.pw, n, r.role, r.b);
  });
}
async function addStaff(email, password, name, role, branch) {
  const c2 = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'bz-staff-tmp' } });
  const { data, error } = await c2.auth.signUp({ email, password });
  if (error) return error.message;
  if (!data.user || (data.user.identities && !data.user.identities.length)) return 'That email is already registered.';
  const { error: e2 } = await sb.rpc('add_member', { p_user: data.user.id, p_name: name, p_role: role, p_branch: branch });
  if (e2) return e2.message;
  audit('Staff added', name + ' (' + role + ')'); save(); loadMem();
  return '';
}
function delStaff(id) {
  if (!sb) return noSync();
  const u = MEM.find(x => x.user_id == id);
  ask('Switch off ' + u.name + '? They will no longer be able to sign in.', () => {
    sb.from('members').update({ active: false }).eq('user_id', id).then(x => { if (!x.error) { audit('Staff switched off', u.name); save(); loadMem(); } });
  });
}
