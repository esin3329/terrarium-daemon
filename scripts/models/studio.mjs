// npm run models:studio, then open http://localhost:4173. Run portraits() in the console to
// refresh public/assets/portraits. Local tool only; nothing here ships.
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '../..'), types = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    const save = req.method === 'POST' && pathname.match(/^\/save\/([a-z]+-[123])$/);
    if (save) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const dir = join(root, 'public/assets/portraits');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, save[1] + '.webp'), Buffer.concat(chunks));
      return res.end('ok');
    }
    const file = pathname === '/' ? join(root, 'scripts/models/studio.html') : normalize(join(root, decodeURIComponent(pathname)));
    if (!file.startsWith(root + sep)) throw new Error('outside');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
  } catch { res.writeHead(404).end(); }
}).listen(4173, '127.0.0.1', () => console.log('studio on http://localhost:4173'));
