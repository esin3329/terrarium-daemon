// npm run models [name...]: writes public/assets/models/*.glb. The game only knows these files,
// so any glTF with the same clip names can replace one of them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as creatures from './creatures.mjs';
import { glb } from './sculpt.mjs';

const out = resolve(import.meta.dirname, '../../public/assets/models');
const only = process.argv.slice(2);
mkdirSync(out, { recursive: true });
function write(name, items) {
  const { data, triangles } = glb(items);
  writeFileSync(join(out, name + '.glb'), data);
  console.log(name.padEnd(16), String(triangles).padStart(6), 'triangles', String(Math.round(data.length / 1024)).padStart(5), 'KiB');
}
for (const [key, make] of Object.entries(creatures)) {
  if (!/^\D+\d$/.test(key)) continue;
  const name = key.replace(/\d$/, '-$&');
  if (only.length && !only.some(o => name.startsWith(o))) continue;
  write(name, [{ sculpt: make(), h: .026 }]);
}
if (!only.length || only.includes('scenery')) write('scenery', (await import('./scenery.mjs')).default);
