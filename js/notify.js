/* BizDesk alerts: a bell with things worth checking.
   Everything is worked out from the data already on the device (which syncs between devices),
   so it works offline and needs no extra server. Which alerts you see is set in Settings > Alerts. */

const BELL_SVG = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';

/* what can be switched on or off: key, label, kind (e = something that happened, a = something to check) */
const AL_TYPES = [
  ['cash', 'A shift was closed (flag cash short or over)', 'e'],
  ['ret', 'A return or refund was made', 'e'],
  ['apr', 'A manager approved a big discount', 'e'],
  ['cnt', 'A stock count found a difference', 'e'],
  ['adj', 'Stock was changed by hand', 'e'],
  ['stf', 'Staff were added, changed or switched off', 'e'],
  ['low', 'Low, empty or negative stock', 'a'],
  ['od', 'Overdue customer payments and credit limits', 'a'],
  ['sup', 'Unpaid supplier balances', 'a'],
  ['bud', 'Budget limits', 'a'],
  ['bc', 'Items sold below cost', 'a'],
  ['slow', 'Slow-moving stock', 'a'],
  ['quiet', 'A branch with no sales for hours', 'a'],
  ['sync', 'This device is not syncing', 'a'],
  ['bak', 'Backup reminder', 'a'],
  ['dr', 'Yesterday’s report is ready', 'a'],
  ['upd', 'A new version of the app is available', 'a']
];
/* adjustable limits (the owner can change these in Settings) */
const AL_DEF = { short: 1, loss: 1, bud: 80, slow: 60, sup: 14, quiet: 6, bak: 7, sync: 2 };
const AL_LAB = { short: 'Flag cash short by at least', loss: 'Flag stock-count loss of at least', bud: 'Warn when a budget is this % used', slow: 'Slow-moving after (days without a sale)', sup: 'Supplier balance unpaid after (days)', quiet: 'Branch quiet after (hours without a sale)', bak: 'Remind about backups after (days)', sync: 'Device not syncing after (hours)' };

const alCfg = () => { const a = (S.set && S.set.al) || {}; return { off: a.off || {}, th: { ...AL_DEF, ...(a.th || {}) }, email: !!a.email }; };
const nLoad = () => { try { const o = JSON.parse(localStorage.getItem('bizdesk-notif') || '{}'); return { rd: o.rd || {}, sn: o.sn || {} }; } catch (e) { return { rd: {}, sn: {} }; } };
const nSave = o => {
  const cut = Date.now() - 60 * 864e5;
  for (const k in o.rd) if (o.rd[k] < cut) delete o.rd[k];
  for (const k in o.sn) if (o.sn[k] < Date.now()) delete o.sn[k];
  try { localStorage.setItem('bizdesk-notif', JSON.stringify(o)); } catch (e) { /* ignore */ }
};
const lsGet = k => { try { return +localStorage.getItem(k) || 0; } catch (e) { return 0; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
const ago = ts => {
  const s = (Date.now() - ts) / 1000;
  if (!ts) return '';
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
};
const ymdOf = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

/* ---------- work out the list ---------- */
function alerts() {
  if (typeof S === 'undefined' || !user) return [];
  const D = 864e5, c = alCfg(), T = c.th, now = Date.now(), A = [], adm = user.role != 'cashier', mine = adm ? '' : user.b;
  const add = (k, id, sev, kind, title, text, ts, go, x) => { if (!c.off[k]) A.push({ k, id, sev, kind, title, text, ts: ts || 0, go, ...(x || {}) }); };
  const recent = ts => now - (ts || 0) < 14 * D;

  if (adm) {
    /* ----- things that happened ----- */
    S.cx.filter(x => recent(x.d)).forEach(x => {
      const df = x.df || 0;
      add('cash', 'cx:' + x.id, df <= -T.short ? 'bad' : df > 0 ? 'warn' : 'info', 'e', `${B(x.b)}: shift closed by ${x.by}`,
        `Expected ${m(x.exp)}, counted ${m(x.cnt)}. ${df == 0 ? 'Balanced.' : df < 0 ? 'Short by ' + m(-df) + '.' : 'Over by ' + m(df) + '.'}`, x.d, 'cashup');
    });
    S.rt.filter(x => recent(x.d)).forEach(x =>
      add('ret', 'rt:' + x.id, 'warn', 'e', `Return on ${x.no}`, `${x.q} × ${P(x.p).name} · value ${m(x.amt)}, cash back ${m(x.ref)} · ${B(x.b)}`, x.d, 'sales'));
    S.au.filter(x => x.a == 'Discount approved' && recent(x.d)).forEach(x =>
      add('apr', 'au:' + x.id, 'warn', 'e', 'Big discount approved', `${x.t} · cashier sale`, x.d, 'sales'));
    S.cl.filter(x => recent(x.d) && (x.loss > 0 || x.gain > 0)).forEach(x =>
      add('cnt', 'cl:' + x.id, x.loss >= T.loss ? 'bad' : 'info', 'e', `Stock count ${x.no} at ${B(x.b)}`, `Shortage ${m(x.loss)}, surplus ${m(x.gain)} · counted by ${x.by}`, x.d, 'count'));
    S.mv.filter(x => x.t == 'Manual adjustment' && recent(x.d)).forEach(x =>
      add('adj', 'mv:' + x.id, 'warn', 'e', 'Stock changed by hand', `${P(x.p).name} at ${B(x.b)}: ${x.q > 0 ? '+' : ''}${x.q} · by ${x.by || 'someone'}`, x.d, 'moves'));
    S.au.filter(x => /^Staff (added|switched off|edited)$/.test(x.a) && recent(x.d)).forEach(x =>
      add('stf', 'au:' + x.id, 'info', 'e', x.a, `${x.t} · by ${x.u}`, x.d, 'settings'));
  }

  /* ----- things to check now ----- */
  const lows = [];
  S.p.forEach(p => {
    const bs = (mine ? [mine] : S.br.map(b => b.id)).filter(b => p.st && p.st[b] !== undefined && p.st[b] <= p.min);
    if (!bs.length) return;
    const q = Math.min(...bs.map(b => p.st[b]));
    lows.push({ p, bs, lv: q < 0 ? 2 : q == 0 ? 1 : 0 });
  });
  lows.sort((a, b) => b.lv - a.lv);
  lows.slice(0, 8).forEach(x => add('low', 'low:' + x.p.id + ':' + x.lv, x.lv ? 'bad' : 'warn', 'a',
    `${x.p.name}: ${x.lv == 2 ? 'negative stock' : x.lv == 1 ? 'out of stock' : 'low stock'}`,
    x.bs.map(b => `${B(b)} ${x.p.st[b]}`).join(', ') + ` (alert at ${x.p.min})`, 0, 'inv'));
  if (lows.length > 8) add('low', 'low:more:' + lows.length, 'warn', 'a', `${lows.length - 8} more products are low`, 'Open Inventory to see them all.', 0, 'inv');

  if (adm) {
    const od = overdue();
    od.slice(0, 6).forEach(x => add('od', 'od:' + x[0], x[2] >= 2 * S.set.cd ? 'bad' : 'warn', 'a', `${x[0]}: payment overdue`, `${m(x[1])} unpaid for up to ${x[2]} days`, 0, 'cust'));
    if (od.length > 6) add('od', 'od:more:' + od.length, 'warn', 'a', `${od.length - 6} more customers are overdue`, 'Open Customers to see them all.', 0, 'cust');
    S.dir.c.filter(x => x.limit > 0).forEach(x => {
      const owed = sum(S.s.filter(s => s.cu == x.name), s => s.tot - s.paid), r = owed / x.limit;
      if (r >= 0.9) add('od', 'cl:' + x.name + ':' + (r >= 1 ? 'over' : 'near'), r >= 1 ? 'bad' : 'warn', 'a', `${x.name}: ${r >= 1 ? 'over' : 'close to'} credit limit`, `Owes ${m(owed)} of ${m(x.limit)}`, 0, 'cust');
    });

    const sup = {};
    S.pu.forEach(x => { if (x.tot > x.paid && now - x.d > T.sup * D) { const e = sup[x.su] || (sup[x.su] = { a: 0, d: 0 }); e.a += x.tot - x.paid; e.d = Math.max(e.d, Math.floor((now - x.d) / D)); } });
    Object.keys(sup).forEach(k => add('sup', 'sup:' + k, 'warn', 'a', `${k}: supplier balance unpaid`, `${m(sup[k].a)} unpaid, oldest ${sup[k].d} days`, 0, 'supp'));

    const mo = new Date(), ym = mo.getFullYear() * 100 + mo.getMonth(), inM = t => { const d = new Date(t); return d.getFullYear() * 100 + d.getMonth() == ym; };
    Object.keys(S.bud).forEach(cat => {
      const b = S.bud[cat];
      if (!(b > 0)) return;
      const sp = cat == 'Stock purchases' ? sum(S.pu.filter(x => inM(x.d)), x => x.tot) : sum(S.ex.filter(x => inM(x.d) && x.cat == cat), x => x.amt), pc = sp / b * 100;
      if (pc >= 100) add('bud', `bud:${cat}:100:${ym}`, 'bad', 'a', `${cat}: over budget`, `Spent ${m(sp)} of ${m(b)} this month.`, 0, 'budget');
      else if (pc >= T.bud) add('bud', `bud:${cat}:${T.bud}:${ym}`, 'warn', 'a', `${cat}: ${Math.round(pc)}% of budget used`, `Spent ${m(sp)} of ${m(b)} this month.`, 0, 'budget');
    });

    let n = 0;
    S.s.filter(s => now - s.d < 7 * D).forEach(s => {
      const f = s.sub ? (s.sub - (s.disc || 0)) / s.sub : 1;
      s.it.forEach(i => {
        const cost = P(i.p).cost, eff = i.pr * f;
        if (cost > 0 && eff < cost * 0.999 && n < 8) {
          n++;
          add('bc', 'bc:' + s.id + ':' + i.p, 'warn', 'a', `${s.no}: ${P(i.p).name} sold below cost`, `Sold at ${m(eff)} each, cost ${m(cost)} · ${B(s.b)} · ${s.by}`, s.d, 'sales');
        }
      });
    });

    const last = {}, first = {};
    S.s.forEach(s => s.it.forEach(i => { if (!last[i.p] || s.d > last[i.p]) last[i.p] = s.d; }));
    S.mv.forEach(x => { if (!first[x.p] || x.d < first[x.p]) first[x.p] = x.d; });
    const slow = S.p.filter(p => { const q = Object.values(p.st || {}).reduce((a, b) => a + b, 0); return q > 0 && now - (last[p.id] || first[p.id] || now) > T.slow * D; });
    if (slow.length) {
      const val = sum(slow, p => Object.values(p.st).reduce((a, b) => a + b, 0) * p.cost);
      add('slow', 'slow:' + Math.floor(now / (7 * D)), 'info', 'a', `${slow.length} products have not sold in ${T.slow} days`, `About ${m(val)} is tied up. For example: ${slow.slice(0, 3).map(p => p.name).join(', ')}.`, 0, 'inv');
    }

    const hr = new Date().getHours(), h0 = 8, h1 = 19;
    if (hr >= h0 && hr < h1) S.br.forEach(b => {
      const ss = S.s.filter(s => s.b == b.id), days = new Set(ss.filter(s => now - s.d < 7 * D).map(s => ymdOf(s.d)));
      if (days.size < 2) return;
      const lastT = Math.max(...ss.map(s => s.d)), t0 = new Date(); t0.setHours(h0, 0, 0, 0);
      const gap = (now - Math.max(lastT, t0.getTime())) / 3600e3;
      if (gap > T.quiet) add('quiet', `quiet:${b.id}:${ymdOf(now)}`, 'warn', 'a', `${b.name}: no sales for ${Math.floor(gap)} hours`, `Last sale ${ago(lastT)}. The till may be offline, or it may just be quiet.`, 0, 'sales');
    });

    const ys = new Date(); ys.setHours(0, 0, 0, 0); const tEnd = ys.getTime(), tStart = tEnd - D;
    const yd = S.s.filter(s => s.d >= tStart && s.d < tEnd);
    if (yd.length) add('dr', 'dr:' + ymdOf(tStart), 'info', 'a', 'Yesterday’s report is ready', `${yd.length} sales, ${m(sum(yd, s => s.tot))}`, tEnd, 'reports', { pre: () => { DR = ymdOf(tStart); } });

    if (user.role == 'owner') {
      const base = lsGet('bizdesk-lastbackup') || lsGet('bizdesk-installed') || (lsSet('bizdesk-installed', now), now);
      if (now - base > T.bak * D) add('bak', 'bak:' + Math.floor(now / D / T.bak), 'warn', 'a', 'Time for a backup', `No backup downloaded for ${Math.floor((now - base) / D)} days. Settings > Download backup.`, 0, 'settings');
    }
  }

  if (sb && !IS_LOCAL) {
    if (SY.last && !SY.err) lsSet('bizdesk-lastsync', SY.last);
    const ls = lsGet('bizdesk-lastsync');
    if (SY.pending > 0 && ls && now - ls > T.sync * 3600e3) add('sync', 'sync:p', 'bad', 'a', 'This device is not syncing', `${SY.pending} change(s) are not saved to the server yet (last sync ${ago(ls)}). Check the internet connection.`, 0, '');
  }
  if (typeof UPD !== 'undefined' && UPD) add('upd', 'upd', 'info', 'a', 'A new version is available', 'Refresh to get the latest improvements.', 0, '', { act: () => location.reload(), label: 'Refresh now' });

  const nl = nLoad(), rank = { bad: 0, warn: 1, info: 2 };
  return A.filter(a => !(nl.sn[a.id] > now)).sort((a, b) => rank[a.sev] - rank[b.sev] || b.ts - a.ts);
}

/* ---------- the bell ---------- */
const bellBtn = () => `<button class="btn g s thm bell" onclick="openAlerts()" aria-label="Alerts" title="Alerts">${BELL_SVG}<b class="nb nbw" hidden></b></button>`;
const bellLink = () => `<a onclick="openAlerts()">${BELL_SVG}<span>Alerts</span><b class="nb nbw" hidden></b></a>`;
function bellUpdate() {
  let n = 0;
  try { const nl = nLoad(); n = alerts().filter(a => !nl.rd[a.id]).length; } catch (e) { /* data not ready */ }
  document.querySelectorAll('.nbw').forEach(e => { e.textContent = n > 9 ? '9+' : n; e.hidden = !n; });
  try { if (navigator.setAppBadge) { n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } } catch (e) { /* not supported */ }
}
function openAlerts() {
  const nl = nLoad(), L = alerts(), now = Date.now();
  window._al = L;
  const row = (a, i) => `<div class="al ${a.sev} ${nl.rd[a.id] ? 'read' : ''}"><span class="dot"></span><div style="flex:1;min-width:0"><b>${esc(a.title)}</b><div class="mut">${esc(a.text)}</div>${a.ts ? `<small class="mut">${ago(a.ts)}</small>` : ''}</div><div class="row" style="flex:none">${(a.go && user.role != 'cashier') || a.act ? `<button class="btn g s" onclick="alGo(${i})">${a.label || 'Open'}</button>` : ''}<button class="btn g s" aria-label="Hide" onclick="alHide(${i})">✕</button></div></div>`;
  const att = L.map((a, i) => [a, i]).filter(x => x[0].kind == 'a'), ev = L.map((a, i) => [a, i]).filter(x => x[0].kind == 'e');
  modal(`<h3>Alerts</h3><div class="alp">${att.length ? '<h4 style="margin:6px 0 0">Needs attention</h4>' + att.map(x => row(...x)).join('') : ''}${ev.length ? '<h4 style="margin:14px 0 0">Recent activity</h4>' + ev.map(x => row(...x)).join('') : ''}${L.length ? '' : '<p class="mut">Nothing needs your attention right now 👍</p>'}</div><div class="row" style="flex-wrap:wrap"><button class="btn g" onclick="modal()">Close</button>${user.role == 'owner' ? '<button class="btn g" onclick="modal();view=\'settings\';render()">Alert settings</button>' : ''}</div>`);
  L.forEach(a => { nl.rd[a.id] = now; });
  nSave(nl); bellUpdate();
}
function alGo(i) {
  const a = window._al[i];
  if (!a) return;
  if (a.act) { a.act(); return; }
  if (a.pre) a.pre();
  if (a.go) { modal(); view = a.go; render(); }
}
function alHide(i) {
  const a = window._al[i], nl = nLoad();
  if (!a) return;
  nl.sn[a.id] = Date.now() + (a.kind == 'e' ? 365 : 1) * 864e5;
  nSave(nl);
  openAlerts();
}
setInterval(() => { try { bellUpdate(); } catch (e) { /* ignore */ } }, 60000);

/* ---------- Settings: choose which alerts you want ---------- */
function alertSettingsCard() {
  const c = alCfg();
  const box = (k, l) => `<label class="row" style="color:var(--ink);font-size:.95rem"><input type="checkbox" style="width:auto" data-alk="${k}" ${c.off[k] ? '' : 'checked'}> ${l}</label>`;
  return `<div class="card" style="display:grid;gap:8px"><h3>Alerts</h3><p class="mut">Choose what shows in the bell.</p>
<b>Things that happened</b>${AL_TYPES.filter(t => t[2] == 'e').map(t => box(t[0], t[1])).join('')}
<b>Things to check</b>${AL_TYPES.filter(t => t[2] == 'a').map(t => box(t[0], t[1])).join('')}
<b>Limits</b>${Object.keys(AL_DEF).map(k => `<label>${AL_LAB[k]}<input type="number" min="1" id="alt_${k}" value="${c.th[k]}"></label>`).join('')}
<b>Daily email</b><label class="row" style="color:var(--ink)"><input type="checkbox" style="width:auto" id="al_email" ${c.email ? 'checked' : ''}> Email me a summary every evening</label>
<p class="note">The email goes to the address under “Daily report recipient” (or the owner’s sign-in email). It needs the online set-up described in the README (Daily email).</p>
<button class="btn" onclick="saveAlerts()">Save alert settings</button></div>
<div class="card" style="display:grid;gap:8px"><h3>App on this device</h3><p class="mut">${typeof isStandalone == 'function' && isStandalone() ? 'Installed as an app on this device.' : 'Install BizDesk like a normal app: it gets its own icon and opens without the browser bar.'}</p>${typeof installBtn == 'function' ? installBtn() : ''}<button class="btn g" onclick="installHelp()">How to install</button><button class="btn g" onclick="checkUpdate()">Check for a new version</button></div>`;
}
function saveAlerts() {
  const off = {}, th = {};
  document.querySelectorAll('[data-alk]').forEach(e => { if (!e.checked) off[e.dataset.alk] = 1; });
  Object.keys(AL_DEF).forEach(k => { const v = +$('#alt_' + k).value; if (v > 0) th[k] = v; });
  S.set.al = { off, th, email: $('#al_email').checked };
  audit('Alert settings changed', '');
  save(); render();
  setTimeout(() => modal('<h3>Saved</h3><button class="btn g" onclick="modal()">Close</button>'));
}
