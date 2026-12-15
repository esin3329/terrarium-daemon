import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { TerrariumDb } from './db.js';
import { startBackgroundJobs } from './scheduler.js';

const db = new TerrariumDb();
if (process.env.SEED_BOTS !== 'false') db.seedBotSnapshots(Math.floor(Date.now() / 1000));
const jobs = startBackgroundJobs({ db, pollMs: Number(process.env.AUTO_RAID_POLL_MS || 60_000) });
const root = resolve(import.meta.dirname, '../..');
const publicDir = resolve(root, 'public');
const shared = resolve(root, 'dist/shared');
const staticDir = existsSync(resolve(publicDir, 'index.html')) ? publicDir : undefined;
const sharedDir = existsSync(shared) ? shared : undefined;
const app = createApp({ db, staticDir, sharedDir });
const port = Number(process.env.PORT || 3001);

const server = serve({ fetch: app.fetch, port }, () => {
  console.log(`Terrarium Daemon server listening on :${port}`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  jobs.stop();
  function finish() {
    db.close();
    process.exit(0);
  }
  server.close(finish);
  setTimeout(() => {
    if ('closeAllConnections' in server) server.closeAllConnections?.();
    finish();
  }, 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
