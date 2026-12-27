const CACHE = 'terrarium-daemon-v39';
// The app shell, the flat scene's default background, every portrait and the sounds are precached.
// Heavy or situational files (3D modules, models, other backgrounds, the hand-drawn set, battle
// effects, large icons, screenshots) are cached on demand by the networkFirst handler below.
const SHELL = [
  './', './index.html', './style.css', './flat.css', './app.js', './assets.js',
  './api.js', './goals.js', './replay.js', './habitat.js',
  './forest3d.js',
  './battle-stage.js', './climate.js', './pixel-creatures.js', './sfx.js',
  './manifest.webmanifest', './favicon.svg',
  './icons/icon-192.png', './icons/apple-touch-icon.png',
  './shared/battle.js', './shared/units.js', './shared/report.js', './shared/biomes.js',
  './assets/bg/moss-cave-day.webp',
  './assets/portraits/producer-1.webp', './assets/portraits/producer-2.webp', './assets/portraits/producer-3.webp',
  './assets/portraits/predator-1.webp', './assets/portraits/predator-2.webp', './assets/portraits/predator-3.webp',
  './assets/portraits/guardian-1.webp', './assets/portraits/guardian-2.webp', './assets/portraits/guardian-3.webp',
  './assets/portraits/decomposer-1.webp', './assets/portraits/decomposer-2.webp', './assets/portraits/decomposer-3.webp',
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
