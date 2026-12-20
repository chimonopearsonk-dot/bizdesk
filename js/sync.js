/* BizDesk data layer
   - Local-first: everything is saved on the device (IndexedDB) so the shop keeps working offline.
   - Sync: changes are pushed to Supabase and other devices' changes are pulled, every few seconds when online.
   - No change tracking in the app code is needed: save() compares each record with the last synced copy. */
const CFG = window.BIZDESK_CONFIG || {};
const IS_LOCAL = !CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY;
let sb = null, PROF = null, SIGS = {}, CUR = {}, DEV = { code: '', n: {} }, AS = 'loading', MEM = [], NEEDR = false;
const SY = { busy: false, last: 0, err: '', fails: {}, pending: 0 };
const online = () => navigator.onLine !== false;

/* ---------- IndexedDB key/value ---------- */
const IDB = {
  db: null,
  open() {
    return new Promise((ok, no) => {
      const r = indexedDB.open('bizdesk', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this.db = r.result; ok(); };
      r.onerror = () => no(r.error);
    });
  },
  get(k) {
    return new Promise(ok => {
      try { const q = this.db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(undefined); }
      catch (e) { ok(undefined); }
    });
  },
  setMany(o) {
    return new Promise(ok => {
      try {
        const t = this.db.transaction('kv', 'readwrite'), s = t.objectStore('kv');
        for (const k in o) s.put(o[k], k);
        t.oncomplete = () => ok(true); t.onerror = () => ok(false);
      } catch (e) { ok(false); }
    });
  }
};
let pT = 0, pT2 = 0, syT = 0;
function persistSoon() { clearTimeout(pT); pT = setTimeout(persist, 400); }
function persist() { clearTimeout(pT); return IDB.db ? IDB.setMany({ S, SIGS, CUR, DEV, PROF }) : Promise.resolve(); }
addEventListener('pagehide', persist);
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); else syncSoon(300); });

/* ---------- hashing so we can tell what changed ---------- */
function stab(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stab).join(',') + ']';
  return '{' + Object.keys(v).filter(k => v[k] !== undefined && typeof v[k] !== 'function').sort().map(k => JSON.stringify(k) + ':' + stab(v[k])).join(',') + '}';
}
function h53(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/* ---------- which local lists map to which server tables ---------- */
const arrPut = (a, r) => { const i = a.findIndex(x => x.id == r.id); i < 0 ? a.push(r) : a[i] = r; };
const AC = (key, w, brf) => ({
  g: () => S[key], out: r => r, put: d => arrPut(S[key], d),
  rm: id => { S[key] = S[key].filter(x => x.id != id); }, br: brf || (() => null), w
});
/* w = who may write: o = owner, m = manager, c = cashier */
const SP = {
  config: { g: () => [{ id: 'set', v: S.set }, { id: 'cat', v: S.cat }, { id: 'bud', v: S.bud }, { id: 'br', v: S.br }], out: r => r.v, put: (d, id) => { S[id] = d; }, rm: () => {}, br: () => null, w: 'om' },
  products: { g: () => S.p, out: r => { const { st, ...d } = r; return d; }, put: d => { const o = S.p.find(x => x.id == d.id); d.st = o ? o.st : {}; arrPut(S.p, d); }, rm: id => { S.p = S.p.filter(x => x.id != id); }, br: () => null, w: 'om' },
  parties: { g: () => [...S.dir.c, ...S.dir.s], out: r => r, put: d => arrPut(d.kind == 's' ? S.dir.s : S.dir.c, d), rm: id => { S.dir.c = S.dir.c.filter(x => x.id != id); S.dir.s = S.dir.s.filter(x => x.id != id); }, br: () => null, w: 'omc' },
  sales: AC('s', 'omc', r => r.b),
  purchases: AC('pu', 'om', r => r.b),
  expenses: AC('ex', 'om', r => r.b),
  quotes: AC('q', 'om', r => r.b),
  sale_returns: AC('rt', 'om', r => r.b),
  stock_movements: AC('mv', 'omc', r => r.b),
  stock_counts: AC('cl', 'om', r => r.b),
  cashups: AC('cx', 'omc', r => r.b),
  audit_log: AC('au', 'omc')
};
const ALL = Object.keys(SP);
const RD = { owner: ALL, manager: ALL, cashier: ['config', 'products', 'parties', 'sales', 'stock_movements', 'cashups'] };
const canW = c => PROF && SP[c].w.includes(PROF.role[0]);
const TIMED = ['s', 'pu', 'ex', 'q', 'rt', 'mv', 'cl', 'cx', 'au'];

/* ---------- local helpers used by the app ---------- */
function save() { persistSoon(); clearTimeout(pT2); pT2 = setTimeout(pendingNow, 600); syncSoon(); }
function nno(p) {
  DEV.n[p] = (DEV.n[p] || 0) + 1; persistSoon();
  return p + '-' + DEV.code + '-' + String(DEV.n[p]).padStart(4, '0');
}
function rebuildStock() {
  const m = new Map();
  S.p.forEach(p => { p.st = {}; m.set(p.id, p); });
  S.mv.forEach(x => { const p = m.get(x.p); if (p) p.st[x.b] = (p.st[x.b] || 0) + x.q; });
}
function fixOrder() { TIMED.forEach(k => S[k].sort((a, b) => (b.d || 0) - (a.d || 0))); }

/* ---------- what is waiting to be sent ---------- */
function dirty() {
  const o = [];
  if (!PROF || !S.ready) return o;
  for (const c of ALL) {
    if (!canW(c)) continue;
    const sp = SP[c], sg = SIGS[c] || (SIGS[c] = {}), seen = new Set();
    for (const r of sp.g()) {
      seen.add(r.id);
      const d = sp.out(r), h = h53(stab(d));
      if (sg[r.id] !== h) o.push({ c, id: r.id, d, h, b: sp.br(r) });
    }
    for (const id in sg) if (!seen.has(id)) o.push({ c, id, del: 1 });
  }
  return o;
}
function pendingNow() { SY.pending = dirty().length; badge(); }

const isNet = e => !e || (!e.code && !e.status) || /fetch|network|load failed|timeout|JWT expired/i.test(e.message || '') || e.code == 'PGRST301';

async function pushRows(c, L) {
  const rows = L.map(x => ({ id: x.id, business_id: PROF.biz, branch_id: x.b ?? null, data: x.del ? {} : x.d, deleted: !!x.del }));
  const { error } = await sb.from(c).upsert(rows, { onConflict: 'business_id,id', ignoreDuplicates: PROF.role == 'cashier' });
  if (!error) { L.forEach(x => { if (x.del) delete SIGS[c][x.id]; else SIGS[c][x.id] = x.h; }); return L.length; }
  if (isNet(error)) throw error;
  if (L.length > 1) { let n = 0; for (const x of L) n += await pushRows(c, [x]); return n; }
  const k = c + ':' + L[0].id; SY.fails[k] = (SY.fails[k] || 0) + 1; SY.err = error.message;
  return 0;
}
async function push() {
  const ds = dirty().filter(x => (SY.fails[x.c + ':' + x.id] || 0) < 3), by = {};
  let n = 0;
  ds.forEach(x => (by[x.c] || (by[x.c] = [])).push(x));
  for (const c in by) for (let i = 0; i < by[c].length; i += 100) n += await pushRows(c, by[c].slice(i, i + 100));
  return n;
}

/* ---------- what others changed ---------- */
function applyRow(c, sp, sg, loc, row) {
  const id = row.id, cur = loc.get(id);
  if (cur && S.ready) { if (sg[id] !== h53(stab(sp.out(cur)))) return 0; }   /* an unsent local edit wins */
  if (row.deleted) { if (cur) { sp.rm(id); loc.delete(id); } delete sg[id]; return cur ? 1 : 0; }
  const d = row.data, h = h53(stab(d));
  if (sg[id] === h) return 0;
  if (c != 'config') d.id = id;
  sp.put(d, id); loc.set(id, { id, ...(c == 'config' ? { v: d } : d) }); sg[id] = h;
  return 1;
}
async function pull() {
  let ch = 0;
  for (const c of RD[PROF.role] || RD.cashier) {
    const sp = SP[c], sg = SIGS[c] || (SIGS[c] = {});
    const since = CUR[c] ? new Date(Date.parse(CUR[c]) - 10000).toISOString() : '1970-01-01T00:00:00Z';
    let last = 0, mx = CUR[c] || '', loc = null;
    for (;;) {
      const { data, error } = await sb.from(c).select('id,data,deleted,updated_at,seq').gte('updated_at', since).gt('seq', last).order('seq', { ascending: true }).limit(1000);
      if (error) throw error;
      if (!data.length) break;
      if (!loc) loc = new Map(sp.g().map(r => [r.id, r]));
      for (const row of data) {
        last = Math.max(last, row.seq);
        if (!mx || Date.parse(row.updated_at) > Date.parse(mx)) mx = row.updated_at;
        ch += applyRow(c, sp, sg, loc, row);
      }
      if (data.length < 1000) break;
    }
    CUR[c] = mx;
  }
  if (ch) { rebuildStock(); fixOrder(); }
  return ch;
}

/* ---------- the sync loop ---------- */
function syncSoon(ms = 1500) { clearTimeout(syT); syT = setTimeout(() => syncNow(), ms); }
async function syncNow(manual) {
  if (!sb || !PROF || SY.busy) return;
  if (!online()) { badge(); return; }
  SY.busy = true; badge();
  let ch = 0, firstTime = !S.ready;
  try {
    if (manual) SY.fails = {};
    ch = await pull();
    S.ready = true;
    await push();
    SY.last = Date.now(); SY.err = '';
  } catch (e) { SY.err = isNet(e) ? 'offline' : (e.message || 'error'); }
  SY.busy = false; SY.pending = dirty().length;
  persistSoon(); badge();
  if (ch || firstTime || manual) softRender();
}
function softRender() {
  const a = document.activeElement, t = a && a.tagName;
  if (/INPUT|SELECT|TEXTAREA/.test(t || '') || !$('#modal').hidden) { NEEDR = true; return; }
  NEEDR = false; render();
}
function startTimers() {
  setInterval(() => { if (PROF && online()) syncNow(); }, 15000);
  setInterval(() => { if (NEEDR) softRender(); }, 3000);
  addEventListener('online', () => syncSoon(300));
  addEventListener('offline', badge);
}

/* ---------- little status badge ---------- */
function badgeHTML() {
  if (!sb) return '<span class="sb">Local mode</span>';
  const p = SY.pending, bad = Object.keys(SY.fails).filter(k => SY.fails[k] >= 3).length;
  if (SY.busy) return '<span class="sb">⟳ Syncing…</span>';
  if (!online() || SY.err == 'offline') return `<span class="sb off">● Offline${p ? ' · ' + p + ' waiting' : ''}</span>`;
  if (bad) return `<span class="sb off">● ${bad} not saved</span>`;
  if (p) return `<span class="sb off">● ${p} waiting to sync</span>`;
  return '<span class="sb ok2">● Synced</span>';
}
function badge() { document.querySelectorAll('.sbw').forEach(e => { e.innerHTML = badgeHTML(); }); }

/* ---------- start-up ---------- */
function emptyState() {
  return {
    set: { name: 'My Business', type: 'Hardware', logo: '', cur: 'MK', cap: 0 },
    br: [{ id: 'b1', name: 'Main Branch' }],
    cat: ['General', 'Building materials', 'Plumbing', 'Electrical', 'Paint', 'Tools', 'Fasteners'],
    bud: { Rent: 0, Salaries: 0, Transport: 0, Utilities: 0, 'Stock purchases': 0, Other: 0 },
    p: [], s: [], pu: [], ex: [], dir: { c: [], s: [] }, mv: [], rt: [], q: [], cl: [], cx: [], au: [], cnt: {}, ready: false, biz: ''
  };
}
const toUser = p => ({ id: p.id, name: p.name, role: p.role, b: p.b || '' });
async function boot() {
  S = emptyState(); mig();
  try {
    await IDB.open();
    const o = {};
    for (const k of ['S', 'SIGS', 'CUR', 'DEV', 'PROF']) o[k] = await IDB.get(k);
    if (o.S) { S = o.S; mig(); }
    SIGS = o.SIGS || {}; CUR = o.CUR || {}; DEV = o.DEV || DEV; PROF = o.PROF || null;
  } catch (e) { /* private mode etc.: carry on without saving */ }
  if (!DEV.code) { DEV.code = Array.from({ length: 3 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random() * 32 | 0]).join(''); persistSoon(); }
  rebuildStock();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (IS_LOCAL) { PROF = { id: 'local', biz: 'local', name: 'Owner', role: 'owner', b: '' }; user = toUser(PROF); S.ready = true; AS = 'ok'; render(); return; }
  sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  sb.auth.onAuthStateChange(ev => { if (ev == 'PASSWORD_RECOVERY') { AS = 'recover'; user = null; render(); } });
  let ses = null;
  try { const r = await sb.auth.getSession(); ses = r.data && r.data.session; } catch (e) { /* offline */ }
  if (ses) await enter(ses.user);
  else if (PROF && PROF.id != 'local' && !online()) { user = toUser(PROF); AS = 'ok'; }
  else { PROF = null; AS = 'signin'; }
  render(); startTimers();
  if (user) { syncSoon(200); loadMem(); }
}
