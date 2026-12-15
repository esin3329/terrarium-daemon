import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { TerrariumDb } from './db.js';

const db = new TerrariumDb();
const app = createApp({ db });
const port = Number(process.env.PORT || 3001);

const server = serve({ fetch: app.fetch, port }, () => {
  console.log(`Terrarium Daemon server listening on :${port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
