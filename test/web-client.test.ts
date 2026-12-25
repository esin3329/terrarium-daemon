import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app.js';
import { TerrariumDb } from '../src/server/db.js';

const asset = (file: string) => readFileSync('public/' + file, 'utf8');

const screenshots = [
  {
    src: './screenshots/desktop-wide.png', sizes: '1280x720', type: 'image/png',
    form_factor: 'wide', label: '테라리움 배치 보드와 비동기 전투 리플레이',
  },
  {
    src: './screenshots/mobile-narrow.png', sizes: '540x960', type: 'image/png',
    form_factor: 'narrow', label: '모바일 테라리움 편집 화면',
  },
];

const creatures = ['producer', 'predator', 'guardian'].flatMap(role =>
  [1, 2, 3].map(tier => '/assets/creatures/' + role + '_t' + tier + '.png'));

const effects = {
  '/assets/fx/fx_slash.png': 256,
  '/assets/fx/fx_reflect.png': 256,
  '/assets/fx/fx_spore.png': 128,
};
const backgrounds = ['/assets/bg/bg_moss_cave.jpg', '/assets/bg/bg_battle_arena.jpg'];
const sounds = ['place', 'upgrade', 'attack', 'reflect', 'win', 'loss', 'claim']
  .map(name => '/assets/sfx/' + name + '.wav');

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

  it.each(screenshots)('ships $src as a $sizes PNG', ({ src, sizes }) => {
    const png = readFileSync('public/' + src);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.toString('ascii', 12, 16)).toBe('IHDR');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)].join('x')).toBe(sizes);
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

  it.each(Object.entries(effects))('ships an RGBA PNG at %s with side length %i', (path, size) => {
    const png = readFileSync('public' + path);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    expect(png[25]).toBe(6); // IHDR color type for RGBA
  });

  it.each(creatures)('ships a 256x256 PNG at %s', path => {
    const png = readFileSync('public' + path);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([256, 256]);
  });

  it.each(backgrounds)('ships a 1280x720 JPEG at %s', path => {
    const jpeg = readFileSync('public' + path);
    expect(jpeg.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    expect(jpegDimensions(jpeg)).toEqual([1280, 720]);
  });

  it.each(sounds)('ships a WAV at %s', path => {
    const wav = readFileSync('public' + path);
    expect(wav.length).toBeGreaterThan(1024);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.subarray(8, 12).toString()).toBe('WAVE');
  });

  it('precaches both creature styles, backgrounds, VFX and sound effects during installation', async () => {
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
    const paths = [...creatures, ...Object.keys(effects), ...backgrounds, ...sounds, '/sfx.js', '/pixel-creatures.js'].map(path => '.' + path);
    paths.push('./habitat.js', './assets/bg/habitat.webp', './climate.js', './forest3d.js', './assets/bg/moonlit.webp');
    paths.push('./battle-stage.js', './assets/bg/sun-gate.webp');
    for (const name of ['producer', 'guardian', 'predator', 'decomposer']) {
      paths.push('./assets/creatures/' + name + '.webp');
      for (const tier of [2, 3]) {
        const file = './assets/creatures/' + name + '-' + tier + '.webp';
        expect(readFileSync('public/' + file).toString('ascii', 8, 12)).toBe('WEBP');
        paths.push(file);
      }
    }
    expect(addAll).toHaveBeenCalledWith(expect.arrayContaining(paths));
  });

  it('keeps scripts and styles external under the static host CSP', () => {
    const html = asset('index.html');
    expect(html).not.toMatch(/<style\b|\s(?:on[\w-]+|style)\s*=/i);
    expect(html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi))
      .toEqual(['<script type="module" src="app.js"></script>']);
    expect(asset('app.js')).not.toMatch(/\.style\s*\.|\.innerHTML\b/);
    expect(asset('pixel-creatures.js')).not.toMatch(/\.style\s*\.|\.innerHTML\b/);
    expect(asset('sfx.js')).not.toMatch(/\.style\s*\.|\.innerHTML\b/);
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

  it('serves the shell and shared engine with browser MIME types and confines paths', async () => {
    const db = new TerrariumDb(':memory:');
    try {
      const app = createApp({ db, staticDir: 'public', sharedDir: 'dist/shared' });
      for (const [path, type] of Object.entries({
        '/': 'text/html', '/app.js': 'text/javascript', '/style.css': 'text/css',
        '/manifest.webmanifest': 'application/manifest+json', '/sw.js': 'text/javascript',
        '/shared/battle.js': 'text/javascript', '/shared/units.js': 'text/javascript',
        '/shared/report.js': 'text/javascript',
        '/habitat.js': 'text/javascript', '/assets/bg/habitat.webp': 'image/webp',
        '/forest3d.js': 'text/javascript', '/forest3d/scene.js': 'text/javascript', '/vendor/three.js': 'text/javascript',
        '/climate.js': 'text/javascript', '/assets/bg/moonlit.webp': 'image/webp',
        '/battle-stage.js': 'text/javascript', '/assets/bg/sun-gate.webp': 'image/webp',
        '/assets/creatures/decomposer.webp': 'image/webp',
        '/sfx.js': 'text/javascript', '/pixel-creatures.js': 'text/javascript', '/assets/sfx/place.wav': 'audio/wav',
      })) {
        const response = await app.request(path);
        expect(response.status, path).toBe(200);
        expect(response.headers.get('content-type')?.split(';')[0]).toBe(type);
        expect((await response.text()).length).toBeGreaterThan(0);
      }
      const screenshotPaths = screenshots.map(({ src }) => src.slice(1));
      for (const path of [...creatures, ...Object.keys(effects), ...screenshotPaths]) {
        const response = await app.request(path);
        expect(response.status, path).toBe(200);
        expect(response.headers.get('content-type')?.split(';')[0]).toBe('image/png');
      }
      for (const path of [...backgrounds, '/og-image.jpg']) {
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
