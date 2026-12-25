/* BizDesk app install button and "new version" notice */
let UPD = false, INST = null;
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform == 'MacIntel' && navigator.maxTouchPoints > 1);

/* Chrome / Edge / Samsung Internet tell us when the app can be installed as a real app */
addEventListener('beforeinstallprompt', e => { e.preventDefault(); INST = e; try { softRender(); } catch (x) { /* not ready */ } });
addEventListener('appinstalled', () => { INST = null; try { softRender(); } catch (x) { /* not ready */ } });

const installBtn = () => isStandalone() ? '' : INST ? '<button class="btn s" onclick="doInstall()">Install app</button>' : isIOS() ? '<button class="btn s" onclick="installHelp()">Install app</button>' : '';
const installIcon = () => isStandalone() ? '' : (INST || isIOS()) ? `<button class="btn g s thm" onclick="${INST ? 'doInstall()' : 'installHelp()'}" aria-label="Install app" title="Install app"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg></button>` : '';
const installLink = () => isStandalone() ? '' : (INST || isIOS()) ? `<a onclick="${INST ? 'doInstall()' : 'installHelp()'}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg><span>Install app</span></a>` : '';
async function doInstall() {
  if (!INST) return installHelp();
  INST.prompt();
  try { await INST.userChoice; } catch (e) { /* ignore */ }
  INST = null;
  try { softRender(); } catch (e) { /* ignore */ }
}
function installHelp() {
  modal(`<h3>Install BizDesk as an app</h3>
<p><b>Android tablet or phone (Chrome or Edge):</b> open the browser menu (⋮) and tap <b>Install app</b>. If you only see <i>Add to Home screen</i>, choose <b>Install</b> in the box that appears. Choosing <i>Create shortcut</i> only adds a link, not an app.</p>
<p><b>iPhone or iPad (Safari):</b> tap Share, then <b>Add to Home Screen</b>. It opens like an app.</p>
<p><b>Windows or Mac (Chrome or Edge):</b> click the install icon at the right of the address bar, or the browser menu > <b>Install BizDesk</b>.</p>
<p class="note">The site must be opened from its web address (https). Opening the file from a folder cannot be installed.</p>
<button class="btn g" onclick="modal()">Close</button>`);
}
async function checkUpdate() {
  try { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update(); } catch (e) { /* offline */ }
  modal(`<h3>${UPD ? 'A new version is ready' : 'You are up to date'}</h3><p>${UPD ? 'Refresh to start using it.' : 'If you just published a change, wait a minute and check again.'}</p>${UPD ? '<button class="btn" onclick="location.reload()">Refresh now</button> ' : ''}<button class="btn g" onclick="modal()">Close</button>`);
}

/* A new version was installed in the background: tell the user (not on the very first install) */
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) { UPD = true; try { softRender(); bellUpdate(); } catch (e) { /* not ready */ } }
  });
  addEventListener('load', () => navigator.serviceWorker.getRegistration().then(r => { if (r) setInterval(() => r.update().catch(() => {}), 3600000); }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) navigator.serviceWorker.getRegistration().then(r => r && r.update().catch(() => {})); });
}
