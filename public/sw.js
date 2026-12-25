const CACHE = 'terrarium-daemon-v29';
const SHELL = [
  './battle-stage.js', './assets/bg/sun-gate.webp',
  './forest3d.js', './climate.js', './assets/bg/moonlit.webp',
  ...['producer', 'predator', 'guardian', 'decomposer'].flatMap(role =>
    [2, 3].map(tier => './assets/creatures/' + role + '-' + tier + '.webp')),
  './habitat.js', './assets/bg/habitat.webp',
  './assets/creatures/producer.webp', './assets/creatures/predator.webp',
  './assets/creatures/guardian.webp', './assets/creatures/decomposer.webp',
  './shared/report.js',
  './assets/fx/fx_slash.png', './assets/fx/fx_reflect.png', './assets/fx/fx_spore.png',
  './sfx.js', './assets/sfx/place.wav', './assets/sfx/upgrade.wav',
  './assets/sfx/attack.wav', './assets/sfx/reflect.wav', './assets/sfx/win.wav',
  './assets/sfx/loss.wav', './assets/sfx/claim.wav',
  './', './index.html', './style.css', './app.js', './pixel-creatures.js', './manifest.webmanifest', './favicon.svg',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png', './shared/battle.js', './shared/units.js',
  './assets/bg/bg_moss_cave.jpg', './assets/bg/bg_battle_arena.jpg',
  './assets/creatures/producer_t1.png',
  './assets/creatures/producer_t2.png',
  './assets/creatures/producer_t3.png',
  './assets/creatures/predator_t1.png',
  './assets/creatures/predator_t2.png',
  './assets/creatures/predator_t3.png',
  './assets/creatures/guardian_t1.png',
  './assets/creatures/guardian_t2.png',
  './assets/creatures/guardian_t3.png',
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
