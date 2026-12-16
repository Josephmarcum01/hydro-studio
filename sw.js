const CACHE = 'hydro-studio-elite-12-1-v107-upgraded';
const ASSETS = [
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './styles/theme.css',
  './styles/print.css',
  './js/app.js',
  './js/state/store.js',
  './js/state/journal-db.js',
  './js/engines/calculations.js',
  './js/engines/diagnostics.js',
  './js/ui/command-hub.js',
  './js/ui/daily-sheet.js',
  './js/ui/strains-ui.js',
  './js/reporting/exporters.js'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith('hydro-studio-elite-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
