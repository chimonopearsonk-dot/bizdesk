/* BizDesk service worker: lets the app open and work without internet.
   Change VERSION whenever you deploy a new version so devices pick it up. */
const VERSION = 'bizdesk-v5';
const FILES = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'css/app.css', 'css/notify.css',
  'js/sync.js', 'js/auth.js', 'js/pwa.js', 'js/notify.js', 'js/app.js',
  'vendor/supabase.js', 'vendor/xlsx.full.min.js', 'vendor/jspdf.umd.min.js', 'vendor/jspdf.plugin.autotable.min.js',
  'icons/icon.svg', 'icons/icon-192.png','icons/icon-512.png', 'icons/icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSION).map(x => caches.delete(x)))).then(() => self.clients.claim()));
});
/* Open instantly from the saved copy, and refresh the copy in the background.
   Requests to Supabase (another website) are never touched. */
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(hit => {
    const net = fetch(r).then(res => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(r, copy)); } return res; })
      .catch(() => hit || (r.mode === 'navigate' ? caches.match('index.html') : undefined));
    return hit || net;
  }));
});
