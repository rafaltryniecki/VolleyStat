// Service worker: pozwala uruchomić aplikację bez internetu (ważne w hali bez zasięgu).
//  * pliki aplikacji: najpierw sieć (zawsze świeża wersja), a gdy sieci brak lub jest zbyt wolna (>4 s), kopia z pamięci,
//  * biblioteka z CDN (wersja przypięta): najpierw pamięć,
//  * zapytania do Supabase nigdy nie są przechwytywane (dane i logowanie idą prosto do sieci).
const CACHE = 'volleystat-v1';
const CORE = ['./', 'index.html', 'style.css', 'app.js', 'api.js', 'game.js', 'config.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('supabase.co')) return;

  if (url.origin === location.origin) {
    e.respondWith(
      withTimeout(fetch(req), 4000)
        .then((res) => {
          const copy = res.clone();
          if (res.ok) caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html')))
    );
  } else if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            const copy = res.clone();
            if (res.ok) caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          })
      )
    );
  }
});
