// npm run screenshots: plays the built game in a throwaway database and photographs it for the
// install dialog (public/screenshots, listed in the manifest). Run `npm run build` first.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { openChrome } from './chrome.mjs';

const root = resolve(import.meta.dirname, '../..'), out = join(root, 'public/screenshots'), port = 3987, home = await mkdtemp(join(tmpdir(), 'terrarium-shots-'));
const DB_PATH = join(home, 'game.sqlite'), origin = 'http://127.0.0.1:' + port + '/';
const server = spawn(process.execPath, [join(root, 'dist/server/index.js')], { env: { ...process.env, PORT: port, DB_PATH }, stdio: ['ignore', 'ignore', 'inherit'] });
const chrome = await openChrome();
const garden = [['GUARDIAN', 5, 0, 0], ['GUARDIAN', 4, 0, 2], ['PREDATOR', 4, 1, 1], ['PRODUCER', 5, 3, 0], ['PRODUCER', 3, 4, 2], ['PRODUCER', 2, 2, 3], ['PREDATOR', 2, 1, 3], ['PRODUCER', 4, 5, 1]];
const pick = (id, value) => `{ const s = document.querySelector('#${id}'); s.value = '${value}'; s.dispatchEvent(new Event('change')); }`;
const open = panel => `document.querySelector('nav [data-panel=${panel}]').click()`;
try {
  await mkdir(out, { recursive: true });
  const page = await chrome.page({ width: 1280, height: 720, scale: 1.5 });
  for (let i = 0; i < 50; i++) { if (await fetch(origin).then(r => r.ok, () => false)) break; await page.wait(200); }
  await page.go(origin); await page.until(`localStorage['td.userId'] && document.body.classList.contains('in3d')`); await page.wait(3000);
  // A grown garden, bought through the real sync with a pocketful of test resources.
  const db = new Database(DB_PATH); db.prepare('UPDATE terrarium_snapshots SET biomass = 5000, spores = 900 WHERE is_bot = 0').run(); db.close();
  await page.run(`(async () => { const { createUnit } = await import('/shared/units.js'); const b = JSON.parse(localStorage['td.board']);
    b.units = ${JSON.stringify(garden)}.map(u => createUnit(...u)); localStorage['td.board'] = JSON.stringify(b); localStorage['td.light'] = 'day'; localStorage['td.sky'] = 'clear'; localStorage['td.guide'] = '1'; location.reload(); })()`);
  await page.wait(1500); await page.until(`document.body.classList.contains('in3d')`); await page.wait(5000);
  const tidy = `document.querySelectorAll('dialog[open]').forEach(d => d.close()); { const g = document.querySelector('#guide'); if (!g.hidden) [...g.querySelectorAll('button')].at(-1).click(); } ${pick('light', 'day')} ${pick('sky', 'clear')}`;
  await page.run(tidy); await page.wait(4000);
  console.log(await page.run(`document.querySelector('#status').textContent + ' / ' + document.querySelector('#power').textContent`));
  const save = async name => { const data = await page.shot('jpeg', 86); await writeFile(join(out, name + '.jpg'), data); console.log(name, (data.length / 1024).toFixed(0) + ' KB'); };
  await save('wide-observe');
  await page.resize({ width: 360, height: 640, scale: 3, mobile: true }); await page.wait(4500);
  await save('narrow-observe');
  await page.run(open('editor')); await page.wait(3500);
  await save('narrow-editor');
  await page.resize({ width: 1280, height: 720, scale: 1.5 }); await page.wait(500);
  await page.run(`document.querySelector('#raid').click()`); await page.until(`!document.querySelector('#arena').hidden && !document.querySelector('#skip').disabled`); await page.wait(7000);
  await save('wide-battle');
} finally {
  await chrome.close(); server.kill(); await new Promise(done => setTimeout(done, 800));
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
