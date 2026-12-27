// npm run art [name...]: renders the flat backgrounds, battle effects, icons and share picture from
// the same models, island and light the game uses. A name keeps only files that start with it.
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { openChrome } from './chrome.mjs';

const root = resolve(import.meta.dirname, '../..'), only = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    // Served as if it sat in public/, so the game's modules find their models.
    const file = normalize(join(root, pathname === '/public/art.html' ? 'scripts/art/page.html' : decodeURIComponent(pathname)));
    if (!file.startsWith(root + sep)) throw new Error('outside');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const chrome = await openChrome();
try {
  const page = await chrome.page({ width: 1280, height: 800 });
  await page.go(`http://127.0.0.1:${server.address().port}/public/art.html`);
  await page.until('window.art');
  for (const name of await page.run('Object.keys(art)')) {
    if (only.length && !only.some(start => name.startsWith(start))) continue;
    const data = Buffer.from(await page.run(`art[${JSON.stringify(name)}]()`), 'base64'), file = join(root, 'public', name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
    console.log(name, (data.length / 1024).toFixed(1) + ' KB');
  }
} finally {
  await chrome.close();
  server.close();
}
