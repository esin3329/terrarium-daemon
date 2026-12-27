import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { Script } from 'node:vm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app.js';
import { TerrariumDb } from '../src/server/db.js';

const asset = (file: string) => readFileSync('public/' + file, 'utf8');

const screenshots = [
  { src: './screenshots/wide-observe.jpg', sizes: '1920x1080', type: 'image/jpeg', form_factor: 'wide', label: '유리 온실 속 3D 테라리움과 생태계 상태' },
  { src: './screenshots/wide-battle.jpg', sizes: '1920x1080', type: 'image/jpeg', form_factor: 'wide', label: '두 테라리움이 마주 보는 전투 리플레이' },
  { src: './screenshots/narrow-observe.jpg', sizes: '1080x1920', type: 'image/jpeg', form_factor: 'narrow', label: '모바일 관찰 화면' },
  { src: './screenshots/narrow-editor.jpg', sizes: '1080x1920', type: 'image/jpeg', form_factor: 'narrow', label: '모바일 전투 배치 화면' },
];

const creatures = ['producer', 'predator', 'guardian'].flatMap(role =>
  [1, 2, 3].map(tier => '/assets/creatures/' + role + '_t' + tier + '.png'));

const effects = ['/assets/fx/slash.webp', '/assets/fx/reflect.webp'];
const lights = ['day', 'dusk', 'night'];
const backgrounds = [
  ...['moss-cave', 'amber-marsh', 'titan-grove'].flatMap(biome => [...lights, 'flowers'].map(kind => biome + '-' + kind)),
  ...lights.map(light => 'arena-' + light),
].map(name => '/assets/bg/' + name + '.webp');
const sounds = ['place', 'upgrade', 'attack', 'reflect', 'win', 'loss', 'claim']
  .map(name => '/assets/sfx/' + name + '.wav');

// The precache list the service worker must publish, in order.
const precacheShell = [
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

// Loaded lazily on demand, so these stay out of the install-time precache.
const roles = ['producer', 'predator', 'guardian', 'decomposer'];
const models = roles.flatMap(role => [1, 2, 3].map(tier => './assets/models/' + role + '-' + tier + '.glb'));
const deferredAssets = [
  ...models, './assets/models/scenery.glb',
  ...backgrounds.slice(1).map(path => '.' + path), ...effects.map(path => '.' + path),
  ...creatures.map(path => '.' + path),
  './icons/icon-512.png', './icons/icon-maskable-512.png',
  './og-image.jpg', ...screenshots.map(({ src }) => src),
  './forest3d/scene.js', './forest3d/island.js', './forest3d/creature.js', './vendor/three.js',
];

function jpegDimensions(jpeg: Buffer) {
  let offset = 2; // Skip SOI, then follow segment lengths up to the first frame.
  while (jpeg[offset] === 0xff) {
    while (jpeg[offset] === 0xff) offset++;
    const marker = jpeg[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    const length = jpeg.readUInt16BE(offset);
    if (length < 2 || offset + length > jpeg.length) throw new Error('Invalid JPEG segment');
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8) throw new Error('Invalid JPEG frame');
      return [jpeg.readUInt16BE(offset + 5), jpeg.readUInt16BE(offset + 3)];
    }
    offset += length;
  }
  throw new Error('Missing JPEG frame');
}

describe('web API helpers', () => {
  const modulePath = '../public/api.js';
  const token = 'a'.repeat(41) + '_-';

  it('round-trips backup codes with surrounding clipboard whitespace', async () => {
    const { formatBackupCode, parseBackupCode } = await import(modulePath);
    const code = formatBackupCode('guest', token);
    expect(code).toBe('td1:guest:' + token);
    expect(parseBackupCode(' ' + code + '\n')).toEqual({ userId: 'guest', token });
  });

  it('rejects malformed account IDs, versions and tokens', async () => {
    const { parseBackupCode } = await import(modulePath);
    for (const id of ['ab', 'a'.repeat(65), 'a b', 'a:b']) {
      expect(parseBackupCode('td1:' + id + ':' + token)).toBeNull();
    }
    for (const code of ['td2:abc:' + token, 'td1:abc:' + token.slice(1), 'td1:abc:' + token + 'a',
      'td1:abc:' + token.slice(1) + '+']) {
      expect(parseBackupCode(code)).toBeNull();
    }
  });

  it('loads rankings with a Bearer GET and no request body', async () => {
    const { fetchLeaderboard } = await import(modulePath);
    const fetch = vi.fn(async () => Response.json({ ok: true, entries: [] }));
    vi.stubGlobal('fetch', fetch);
    try {
      await fetchLeaderboard('wins', token);
      expect(fetch).toHaveBeenCalledWith('/api/v1/leaderboard?sort=wins&limit=20', expect.objectContaining({
        method: 'GET', headers: { Authorization: 'Bearer ' + token }, body: undefined,
      }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves Korean API errors', async () => {
    const { API_ERRORS } = await import(modulePath);
    expect(API_ERRORS.RAID_COOLDOWN).toBe('다음 침공까지 기다려 주세요.');
    expect(API_ERRORS.INVALID_BOARD).toBe('배치를 확인해 주세요.');
  });
});

describe('installable web client', () => {
  it('changes forest light, weather and growth at their boundaries and respects overrides', async () => {
    const modulePath = '../public/climate.js';
    const { forestClimate } = await import(modulePath);
    const at = (hour: number, minute = 0) => new Date(2026, 11, 21, hour, minute);
    expect([5, 6, 16, 17, 19, 20].map(h => forestClimate(at(h), 11).light))
      .toEqual(['night', 'day', 'day', 'dusk', 'dusk', 'night']);
    expect([11, 12, 19, 20].map(n => forestClimate(at(12), n).growth))
      .toEqual(['young', 'bloom', 'bloom', 'ancient']);
    expect(forestClimate(at(12, 14), 1).sky).not.toEqual(forestClimate(at(12, 15), 1).sky);
    expect(forestClimate(at(12), 20, 'night', 'mist')).toEqual({ light: 'night', sky: 'mist', growth: 'ancient' });
  });

  it('declares the desktop and mobile install screenshots', () => {
    expect(JSON.parse(asset('manifest.webmanifest')).screenshots).toEqual(screenshots);
  });

  it('ships a 1200x630 Open Graph JPEG under 300 KiB', () => {
    const jpeg = readFileSync('public/og-image.jpg');
    expect(jpeg.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    expect(jpegDimensions(jpeg)).toEqual([1200, 630]);
    expect(jpeg.length).toBeLessThan(300 * 1024);
  });

  it.each(screenshots)('ships $src as a $sizes JPEG', ({ src, sizes }) => {
    expect(jpegDimensions(readFileSync('public/' + src)).join('x')).toBe(sizes);
  });

  it('declares the deployed Open Graph and large Twitter card', () => {
    const html = asset('index.html');
    const image = 'https://terrarium-daemon.qlqlf2226.workers.dev/og-image.jpg';
    expect(html).toContain('<meta property="og:image:type" content="image/jpeg">');
    expect(html).toContain('<meta property="og:title" content="테라리움 데몬 · Terrarium Daemon">');
    expect(html).toContain('<meta property="og:description" content="작은 생태계에 유닛을 배치하고 다른 테라리움에 침공하세요.">');
    expect(html).toContain(`<meta property="og:image" content="${image}">`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain(`<meta name="twitter:image" content="${image}">`);
  });

  it('declares standalone, regular and maskable icons with matching PNG dimensions', () => {
    const manifest = JSON.parse(asset('manifest.webmanifest'));
    expect(manifest).toMatchObject({
      name: expect.any(String), short_name: expect.any(String), lang: 'ko',
      start_url: './', scope: './', display: 'standalone', theme_color: '#0f1c15',
      background_color: '#0b120e',
    });
    for (const [file, size] of Object.entries({
      'icon-192.png': 192, 'icon-512.png': 512, 'icon-maskable-512.png': 512, 'apple-touch-icon.png': 180,
    })) {
      const png = readFileSync('public/icons/' + file);
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
      if (file.startsWith('apple')) {
        expect(asset('index.html')).toContain('href="icons/apple-touch-icon.png"');
      } else {
        expect(manifest.icons).toContainEqual(expect.objectContaining({
          src: './icons/' + file, sizes: size + 'x' + size, type: 'image/png',
          ...(file.includes('maskable') ? { purpose: 'maskable' } : {}),
        }));
      }
    }
  });

  it.each([...effects, ...backgrounds])('ships a small WebP at %s', path => {
    const webp = readFileSync('public' + path);
    expect(webp.toString('ascii', 0, 4) + webp.toString('ascii', 8, 12)).toBe('RIFFWEBP');
    expect(webp.length).toBeLessThan(160 * 1024);
  });

  it('uses every flat background the stylesheet names, and ships each one', () => {
    const named = [...asset('flat.css').matchAll(/url\("(.+?)"\)/g)].map(([, path]) => '/' + path);
    expect([...new Set(named)].sort()).toEqual([...backgrounds].sort());
  });

  it.each(creatures)('ships a 256x256 PNG at %s', path => {
    const png = readFileSync('public' + path);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([256, 256]);
  });

  it.each(sounds)('ships a WAV at %s', path => {
    const wav = readFileSync('public' + path);
    expect(wav.length).toBeGreaterThan(1024);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.subarray(8, 12).toString()).toBe('WAVE');
    // Audible, never clipped, and silent at the end so it cannot click.
    const samples = Array.from({ length: (wav.length - 44) / 2 }, (_, i) => Math.abs(wav.readInt16LE(44 + i * 2)));
    const peak = samples.reduce((a, b) => Math.max(a, b)) / 32767;
    expect(peak).toBeGreaterThan(.2);
    expect(peak).toBeLessThan(.6);
    expect(samples.at(-1)! / 32767).toBeLessThan(.002);
  });

  it('precaches only the core shell and portraits during installation', async () => {
    const addAll = vi.fn();
    let install!: (event: { waitUntil: (promise: Promise<void>) => void }) => void;
    new Script(asset('sw.js')).runInNewContext({
      caches: { open: async () => ({ addAll }) },
      self: {
        addEventListener(name: string, handler: typeof install) {
          if (name === 'install') install = handler;
        },
      },
    });
    await new Promise<void>(resolve => install({ waitUntil: resolve }));

    expect(addAll).toHaveBeenCalledOnce();
    const entries = addAll.mock.calls[0][0] as string[];
    expect(entries).toEqual(precacheShell);
    expect(new Set(entries).size).toBe(entries.length);

    for (const path of deferredAssets) {
      expect(entries, path).not.toContain(path);
      // Deferred assets stay on disk for on-demand caching.
      expect(existsSync('public/' + path.slice(2)), path).toBe(true);
    }
  });

  it('caches a deferred heavy asset on demand into the current cache', async () => {
    const origin = 'https://example.test';
    const events: Record<string, (event: unknown) => void> = {};
    // Node's `new Response()` reports type 'default'; a real basic fetch reports 'basic'.
    const cacheable = { ok: true, status: 200, type: 'basic', clone() { return this; } };
    const put = vi.fn<(request: Request, response: Response) => Promise<void>>(async () => undefined);
    const open = vi.fn(async () => ({ put, match: vi.fn(async () => undefined), addAll: vi.fn() }));
    new Script(asset('sw.js')).runInNewContext({
      URL, fetch: vi.fn(async () => cacheable), caches: { open }, self: {
        location: { origin },
        addEventListener(name: string, handler: (event: unknown) => void) { events[name] = handler; },
      },
    });
    let served!: Promise<unknown>;
    events.fetch({
      request: new Request(origin + '/assets/bg/arena-day.webp'),
      respondWith: (promise: Promise<unknown>) => { served = promise; },
    });
    await expect(served).resolves.toBe(cacheable);
    expect(open).toHaveBeenCalledWith('terrarium-daemon-v39');
    expect(put).toHaveBeenCalledOnce();
    const [[cachedRequest, cachedResponse]] = put.mock.calls;
    expect(cachedResponse).toBe(cacheable);
    expect(cachedRequest.url).toBe(origin + '/assets/bg/arena-day.webp');
  });

  it('includes guest account backup and restore dialog controls', () => {
    const html = asset('index.html');
    for (const id of ['backup', 'account-dialog', 'backup-code', 'copy-backup', 'restore-code', 'restore-account', 'account-msg',
      'account-name', 'nickname', 'nickname-save', 'delete-account']) {
      expect(html, id).toContain(`id="${id}"`);
    }
  });

  it('exposes ranking controls and codex progress', () => {
    const html = asset('index.html');
    for (const id of ['ranking', 'rank-btn', 'rank-refresh', 'rank-power', 'rank-stability', 'rank-wins',
      'rank-rows', 'rank-me', 'codex-progress', 'codex-count', 'codex-bar']) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it('keeps scripts and styles external under the static host CSP', () => {
    expect(asset('admin.js')).not.toMatch(/\.style\s*\.|\.innerHTML\b/);
    expect(asset('admin.html')).not.toMatch(/<style\b|\s(?:on[\w-]+|style)\s*=/i);
    expect(asset('privacy.html')).not.toMatch(/<style\b|<script\b|\sstyle\s*=/i);
    const html = asset('index.html');
    expect(html).toContain('<select id="biome">');
    expect(html).not.toMatch(/<style\b|\s(?:on[\w-]+|style)\s*=/i);
    expect(html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi))
      .toEqual(['<script type="module" src="app.js"></script>']);
    for (const script of readdirSync('public').filter(file => file.endsWith('.js'))) {
      expect(asset(script), script).not.toMatch(/\.style\s*\.|\.innerHTML\b|\.onclick\s*=(?!=)|<style\b|\s(?:on[\w-]+|style)\s*=(?!=)/i);
    }
  });

  it('keeps the 3D forest self-hosted, lazy and matched to its vendored library', async () => {
    const modules = readdirSync('public/forest3d').map(file => asset('forest3d/' + file));
    const vendored = asset('vendor/three.js');
    const { version } = JSON.parse(readFileSync('node_modules/three/package.json', 'utf8'));
    expect(vendored.startsWith('/* three.js ' + version + ' ')).toBe(true);
    const library = await import('../public/vendor/three.js' as string);
    for (const source of modules) {
      for (const [, name] of source.matchAll(/\bTHREE\.(\w+)/g)) expect(library, name).toHaveProperty(name);
      for (const [, from] of source.matchAll(/^import .* from '([^']+)'/gm)) expect(from).toMatch(/^\.{1,2}\//);
      expect(source).not.toMatch(/\.innerHTML\b|\beval\(|new Function\b/);
    }
    // Only a dynamic import may reach the scene, so 2D players never download it.
    expect(asset('forest3d.js')).toContain("import('./forest3d/scene.js')");
    for (const file of ['app.js', 'habitat.js', 'forest3d.js']) {
      expect(asset(file)).not.toMatch(/^import .*(?:forest3d\/|vendor\/)/m);
    }
  });

  it('falls back to the 2D habitat when the 3D scene cannot start', async () => {
    const listeners: Record<string, () => void> = {};
    vi.stubGlobal('document', {
      hidden: false,
      getElementById: () => ({ clientWidth: 800, classList: { contains: () => false } }),
      addEventListener: (name: string, handler: () => void) => { listeners[name] = handler; },
    });
    vi.doMock('../public/forest3d/scene.js', () => ({ createForest: () => { throw new Error('no WebGL'); } }));
    try {
      const bridge = await import('../public/forest3d.js' as string);
      const failed = vi.fn();
      bridge.initForest3d({ failed });
      bridge.showForest({ units: [] }, 1);
      expect(failed).not.toHaveBeenCalled();
      bridge.setForest3d(true);
      await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
      // It stays in 2D instead of retrying on every panel change.
      listeners.panelchange();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(failed).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock('../public/forest3d/scene.js');
      vi.unstubAllGlobals();
    }
  });

  it('ships a rigged model with the clips the scene plays for every species and growth form', () => {
    for (const path of models) {
      const glb = readFileSync('public/' + path.slice(2));
      expect(glb.toString('ascii', 0, 4), path).toBe('glTF');
      const gltf = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
      const clips = gltf.animations.map((clip: { name: string }) => clip.name);
      const needed = path.includes('decomposer') ? ['idle', 'walk', 'eat', 'sleep', 'cheer']
        : ['idle', 'walk', 'attack', 'hit', 'faint', 'cheer'];
      expect(clips, path).toEqual(expect.arrayContaining(needed));
      expect(gltf.skins, path).toHaveLength(1);
      expect(glb.length, path).toBeLessThan(600 * 1024);
    }
  });

  it('bypasses API, health, cross-origin and non-GET requests before respondWith', () => {
    const origin = 'https://example.test';
    const events: Record<string, (event: unknown) => void> = {};
    const fetch = vi.fn(async () => new Response('shell'));
    new Script(asset('sw.js')).runInNewContext({
      URL, fetch, self: {
        location: { origin },
        addEventListener(name: string, handler: (event: unknown) => void) { events[name] = handler; },
      },
    });
    const respondWith = vi.fn();
    for (const [path, method] of [
      ['/api/v1/inbox/me', 'GET'], ['/health?check=1', 'GET'], ['/app.js', 'POST'],
      ['https://elsewhere.test/', 'GET'],
    ]) {
      events.fetch({ request: new Request(new URL(path, origin), { method }), respondWith });
    }
    expect(respondWith).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    events.fetch({ request: new Request(origin + '/app.js'), respondWith });
    expect(respondWith).toHaveBeenCalledOnce();
  });

  it('lets the browser handle byte range requests without serving a full cached response', () => {
    const origin = 'https://example.test';
    const events: Record<string, (event: unknown) => void> = {};
    const fetch = vi.fn();
    new Script(asset('sw.js')).runInNewContext({
      URL, fetch, self: {
        location: { origin },
        addEventListener(name: string, handler: (event: unknown) => void) { events[name] = handler; },
      },
    });
    const respondWith = vi.fn();
    events.fetch({
      request: new Request(origin + '/assets/sfx/place.wav', { headers: { Range: 'bytes=0-9' } }),
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('web static hosting', () => {
  // CI runs tests before the build. Exercise the real emitted ES modules on clean checkouts.
  beforeAll(() => {
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']);
  }, 30000);

  it('keeps the complete precache including compiled modules under 1.3 MiB', () => {
    const bytes = precacheShell.reduce((total, path) => {
      const root = path.startsWith('./shared/') ? 'dist/' : 'public/';
      return total + statSync(root + (path === './' ? 'index.html' : path.slice(2))).size;
    }, 0);
    expect(bytes).toBeLessThan(1.3 * 1024 * 1024);
  });

  it('serves the shell and shared engine with browser MIME types and confines paths', async () => {
    const db = new TerrariumDb(':memory:');
    try {
      const app = createApp({ db, staticDir: 'public', sharedDir: 'dist/shared' });
      for (const [path, type] of Object.entries({
        '/': 'text/html', '/app.js': 'text/javascript', '/style.css': 'text/css',
        '/privacy.html': 'text/html', '/admin.html': 'text/html', '/admin.js': 'text/javascript', '/api.js': 'text/javascript', '/goals.js': 'text/javascript', '/replay.js': 'text/javascript',
        '/manifest.webmanifest': 'application/manifest+json', '/sw.js': 'text/javascript',
        '/shared/battle.js': 'text/javascript', '/shared/units.js': 'text/javascript',
        '/shared/report.js': 'text/javascript', '/shared/biomes.js': 'text/javascript',
        '/habitat.js': 'text/javascript', '/assets/bg/moss-cave-day.webp': 'image/webp', '/assets/fx/slash.webp': 'image/webp',
        '/forest3d.js': 'text/javascript', '/forest3d/scene.js': 'text/javascript', '/vendor/three.js': 'text/javascript',
        '/climate.js': 'text/javascript', '/assets.js': 'text/javascript', '/flat.css': 'text/css',
        '/assets/models/producer-1.glb': 'model/gltf-binary', '/assets/portraits/producer-1.webp': 'image/webp', '/assets/bg/moss-cave-night.webp': 'image/webp',
        '/battle-stage.js': 'text/javascript', '/assets/bg/arena-day.webp': 'image/webp',
        '/sfx.js': 'text/javascript', '/pixel-creatures.js': 'text/javascript', '/assets/sfx/place.wav': 'audio/wav',
      })) {
        const response = await app.request(path);
        expect(response.status, path).toBe(200);
        expect(response.headers.get('content-type')?.split(';')[0]).toBe(type);
        expect((await response.text()).length).toBeGreaterThan(0);
      }
      for (const path of creatures) {
        const response = await app.request(path);
        expect(response.status, path).toBe(200);
        expect(response.headers.get('content-type')?.split(';')[0]).toBe('image/png');
      }
      for (const path of ['/og-image.jpg', ...screenshots.map(({ src }) => src.slice(1))]) {
        const response = await app.request(path);
        expect(response.status, path).toBe(200);
        expect(response.headers.get('content-type')?.split(';')[0]).toBe('image/jpeg');
      }
      // Encoded separators survive URL normalization and reach the server's path guard.
      for (const path of ['/../package.json', '/..%2Fpackage.json', '/shared/..%2Fserver/app.js']) {
        expect([403, 404]).toContain((await app.request(path)).status);
      }
    } finally {
      db.close();
    }
  });
});
