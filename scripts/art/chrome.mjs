// Drives an installed Chrome or Edge over its debugging port. Set CHROME to use another browser.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const wait = ms => new Promise(done => setTimeout(done, ms));
const places = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'];

export async function openChrome() {
  const exe = places.find(path => path && existsSync(path));
  if (!exe) throw new Error('Chrome or Edge not found; set CHROME to its path');
  const profile = await mkdtemp(join(tmpdir(), 'terrarium-art-'));
  const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) { await wait(100); port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(text => text.split('\n')[0], () => null); }
  if (!port) { child.kill(); throw new Error('Chrome did not start'); }
  return {
    async page({ width, height, scale = 1, mobile = false }) {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
      const socket = new WebSocket(webSocketDebuggerUrl), waiting = new Map(); let id = 0;
      await new Promise((ok, bad) => { socket.onopen = ok; socket.onerror = bad; });
      socket.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.method === 'Runtime.exceptionThrown') console.error('page:', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.error('page:', ...m.params.args.map(a => a.value ?? a.description));
        const w = waiting.get(m.id); if (!w) return;
        waiting.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result);
      };
      const send = (method, params = {}) => new Promise((...pair) => { waiting.set(++id, pair); socket.send(JSON.stringify({ id, method, params })); });
      await send('Runtime.enable'); await send('Page.enable');
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
      const page = {
        resize: ({ width, height, scale = 1, mobile = false }) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile }),
        go: url => send('Page.navigate', { url }), wait,
        async run(expression) {
          const { result, exceptionDetails: e } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (e) throw new Error(e.exception?.description ?? e.text);
          return result.value;
        },
        async until(expression) { for (let i = 0; i < 300; i++) { if (await page.run(expression).catch(() => false)) return; await wait(100); } throw new Error('Timed out: ' + expression); },
        shot: async (format = 'png', quality) => Buffer.from((await send('Page.captureScreenshot', { format, quality })).data, 'base64'),
      };
      return page;
    },
    async close() { child.kill(); await wait(500); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); },
  };
}
