/* ==========================================================================
   sw.js — Service Worker لتطبيق Gemy (تحديث تلقائي + أوفلاين)
   ========================================================================== */

const CACHE_NAME = 'gemy-pwa-v2';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=2',
  './manifest.json?v=2',
  './assets/icon-192.png?v=2',
  './assets/icon-512.png?v=2',
  './assets/apple-touch-icon.png?v=2',
  './assets/gemy-logo-full.png?v=2',
  './js/app.js?v=2',
  './js/auth.js',
  './js/storage.js',
  './js/calculator.js',
  './js/moneyManager.js',
  './js/advisor.js',
  './js/icsExport.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-First: يسحب آخر تحديث لما يكون فيه إنترنت، ويفتح من الكاش لما تكون أوفلاين
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return res;
        })
        .catch(() => caches.match(event.request))
    );
  }
});
