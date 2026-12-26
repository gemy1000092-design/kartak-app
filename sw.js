/* ==========================================================================
   sw.js — Service Worker لتشغيل التطبيق أوفلاين على الآيفون
   ==========================================================================
   بيخزّن ملفات التطبيق الأساسية على الموبايل أول ما تفتحه،
   وبعدين بيفتح بسرعة البرق حتى لو مفيش إنترنت!
   ========================================================================== */

const CACHE_NAME = 'kartak-pwa-v1';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/apple-touch-icon.png',
  './js/app.js',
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

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // نخزّن ملفات التطبيق المحلية بنظام Cache-First
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((res) => {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
            return res;
          })
      )
    );
  }
});
