import { soundUrl } from './assets.js';

const buffers = new Map();
const lastPlay = new Map();
let ctx, output;
let muted = false;
try {
  muted = localStorage.getItem('td.muted') === '1';
} catch { /* Storage may be disabled. */ }

export function isMuted() {
  return muted;
}

export function setMuted(value) {
  muted = Boolean(value);
  if (output) output.gain.value = muted ? 0 : 0.45;
  try {
    localStorage.setItem('td.muted', muted ? '1' : '0');
  } catch { /* Keep the session preference. */ }
}

export function toggleMuted() {
  setMuted(!muted);
  return muted;
}

async function load(name) {
  const response = await fetch(soundUrl(name));
  if (!response.ok) throw new Error('Sound unavailable');
  return ctx.decodeAudioData(await response.arrayBuffer());
}

export async function playSfx(name) {
  if (muted) return;
  try {
    const now = performance.now();
    const cooldown = name === 'attack' ? 60 : name === 'reflect' ? 75 : 40;
    if (now - lastPlay.get(name) < cooldown) return;
    lastPlay.set(name, now);

    if (!ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      ctx = new AudioContext();
      output = ctx.createGain();
      output.gain.value = 0.45;
      output.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') await ctx.resume();
    if (!buffers.has(name)) {
      buffers.set(name, load(name).then(buffer => {
        buffers.set(name, buffer);
        return buffer;
      }, error => {
        buffers.delete(name);
        throw error;
      }));
    }
    const buffer = await buffers.get(name);
    // Only the latest request should play after a slow first decode.
    if (muted || lastPlay.get(name) !== now) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(output);
    source.start();
  } catch { /* Audio is optional, including when autoplay is blocked. */ }
}
