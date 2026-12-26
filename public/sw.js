const CACHE = 'terrarium-daemon-v36';
// Only the app shell plus the default (tier-1) visual set is precached. Heavy and
// situational assets (night/sun-gate backgrounds, tier-2/3 sprites, opt-in pixel
// illustration styles, slash/reflect VFX, large icons, screenshots) stay on disk
// and are cached on demand by the networkFirst handler below.
const SHELL = [
  './', './index.html', './style.css', './app.js',
  './api.js', './goals.js', './replay.js', './habitat.js',
  './forest3d.js',
  './battle-stage.js', './climate.js', './pixel-creatures.js', './sfx.js',
  './manifest.webmanifest', './favicon.svg',
  './icons/icon-192.png', './icons/apple-touch-icon.png',
  './shared/battle.js', './shared/units.js', './shared/report.js', './shared/biomes.js',
  './assets/bg/habitat.webp',
  './assets/creatures/producer.webp', './assets/creatures/predator.webp',
  './assets/creatures/guardian.webp', './assets/creatures/decomposer.webp',
  './assets/fx/fx_spore.png',
  './assets/sfx/place.wav', './assets/sfx/upgrade.wav', './assets/sfx/attack.wav',
  './assets/sfx/reflect.wav', './assets/sfx/win.wav', './assets/sfx/loss.wav',
  './assets/sfx/claim.wav',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('terrarium-daemon-') && key !== CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.headers.has('range') || url.origin !== self.location.origin ||
      url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/health') {
    return;
  }
  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  let response;
  try {
    response = await fetch(request);
  } catch {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
    return Response.error();
  }

  if (response.ok && response.status !== 206 && response.type === 'basic') {
    try {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
    } catch {
      // Storage limits must not prevent an online response.
    }
  }
  return response;
}
