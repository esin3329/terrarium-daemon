import { statSync } from 'node:fs';
import { copyFile, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const assets = join(root, '.wrangler-assets');
const publicDir = join(root, 'public');
const hasIndex = statSync(join(publicDir, 'index.html'), { throwIfNoEntry: false })?.isFile();
if (!hasIndex) {
  if (process.argv.includes('--require-public')) throw new Error('Missing public/index.html');
  console.warn('[cf-stage] public/index.html not found; staging shared modules only');
}

await rm(assets, { recursive: true, force: true });
if (hasIndex) await cp(publicDir, assets, { recursive: true });
await mkdir(join(assets, 'shared'), { recursive: true });
for (const file of ['battle.js', 'units.js', 'report.js', 'biomes.js']) {
  await copyFile(join(root, 'dist/shared', file), join(assets, 'shared', file));
}

await writeFile(join(assets, '_headers'), `/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
/sw.js
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: no-cache
`);
