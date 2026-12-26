// Offline support: cache the app shell; book lookups always go to the network.
const CACHE = 'bookshelf-v35';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'isbn.js', 'lookup.js', 'scanner.js', 'sync.js', 'firebase-config.js', 'lib/firebase.js',
  'lib/zxing.min.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'art/wall.svg', 'art/grain.svg', 'art/grain-v.svg', 'art/pothos.svg', 'art/candles.svg', 
  'art/decor-crystal.svg', 'art/decor-candle.svg', 'art/decor-potion.svg', 'art/decor-skull.svg', 'art/decor-hourglass.svg', 'art/decor-rose.svg',
  'art/decor-crown.svg', 'art/decor-orb.svg', 'art/decor-dagger.svg', 'art/decor-chalice.svg', 'art/decor-raven.svg', 'art/decor-scrolls.svg', 'art/decor-tomes.svg', 'art/floor-tomes.svg', 'art/floor-lantern.svg', 'art/floor-chest.svg', 'art/rug.svg', 'art/loft.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first so updates arrive; fall back to the cache when offline.
  e.respondWith(
    fetch(e.request)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
