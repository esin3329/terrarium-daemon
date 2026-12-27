// npm run sounds: synthesises every sound effect. Wood, water, glass and leaves, all tuned to D
// pentatonic so that sounds which overlap never clash. Prints length, peak and loudness.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const RATE = 32000, TAU = Math.PI * 2, dir = resolve(import.meta.dirname, '../../public/assets/sfx');
const note = n => 440 * 2 ** ((n - 69) / 12); // MIDI number to Hz
const noise = seed => () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return seed / 2147483648; };

function track(seconds) {
  const out = new Float64Array(Math.ceil(seconds * RATE));
  const add = (at, length, fn) => { const start = Math.round(at * RATE), n = Math.min(out.length - start, Math.round(length * RATE)); for (let i = 0; i < n; i++) out[start + i] += fn(i / RATE); };
  return {
    out,
    /** Struck wood: a warm fundamental, a quick bright knock on top. */
    wood(at, n, gain = 1, ring = .16) { const f = note(n); add(at, ring * 9, t => gain * Math.min(1, t / .002) * (Math.sin(TAU * f * t) * Math.exp(-t / ring) + .32 * Math.sin(TAU * f * 3.93 * t) * Math.exp(-t / (ring * .22)) + .1 * Math.sin(TAU * f * 9.2 * t) * Math.exp(-t / .012))); },
    /** Glass: stretched partials that beat a little. */
    glass(at, n, gain = 1, ring = .3) { const f = note(n); add(at, ring * 9, t => gain * Math.min(1, t / .0015) * [[1, 1, 1], [1.004, .5, 1], [2.76, .45, .55], [5.4, .22, .3], [8.93, .1, .16]].reduce((sum, [k, a, d]) => sum + a * Math.sin(TAU * f * k * t) * Math.exp(-t / (ring * d)), 0) * .5); },
    /** A drop of water: a short tone that slides up. */
    drop(at, from, to, gain = 1, length = .07) { let phase = 0; add(at, length * 7, t => { phase += TAU * (from + (to - from) * Math.min(1, t / length)) / RATE; return gain * Math.min(1, t / .003) * Math.sin(phase) * Math.exp(-t / (length * .7)); }); },
    /** Air, leaves and earth: noise through a moving band. */
    rustle(at, length, from, to, gain = 1, { q = 1.2, rise = .25, seed = 5 } = {}) {
      const rnd = noise(seed); let low = 0, band = 0;
      add(at, length, t => { const k = t / length, f = 2 * Math.sin(Math.PI * Math.min(.24, from * (to / from) ** k / RATE)); low += f * band; band += f * (rnd() - low - band / q); return gain * band * (k < rise ? k / rise : ((1 - k) / (1 - rise)) ** 2); });
    },
    thump(at, from, to, gain = 1, length = .09) { let phase = 0; add(at, length * 9, t => { phase += TAU * (to + (from - to) * Math.exp(-t / (length * .3))) / RATE; return gain * Math.min(1, t / .002) * Math.sin(phase) * Math.exp(-t / length); }); },
  };
}

// name: [seconds, peak in dBFS, score]. Sounds that repeat many times in a battle sit lower.
const sounds = {
  place: [.34, -7, s => { s.thump(0, 190, 82, .9, .05); s.rustle(.005, .16, 900, 380, .55, { rise: .08 }); s.wood(.045, 74, .34, .06); }],
  upgrade: [.85, -7, s => { [74, 78, 81, 86].forEach((n, i) => s.wood(i * .07, n, .62, .12)); s.glass(.24, 98, .24, .16); s.rustle(.02, .4, 1400, 5200, .16, { rise: .7 }); }],
  attack: [.24, -11, s => { s.rustle(0, .13, 700, 3200, .75, { rise: .6, q: 1.6 }); s.thump(.09, 230, 95, .8, .035); s.rustle(.09, .06, 2600, 900, .4, { rise: .03, seed: 9 }); }],
  reflect: [.55, -12, s => { s.glass(0, 93, .75, .11); s.glass(.028, 100, .5, .09); s.rustle(0, .05, 5200, 3600, .22, { rise: .05 }); }],
  win: [1.7, -7, s => { [[0, 74], [.11, 78], [.22, 81], [.36, 86]].forEach(([t, n]) => s.wood(t, n, .62, .2)); for (const n of [62, 69, 74]) s.wood(.36, n, .32, .3); s.glass(.38, 98, .22, .26); s.glass(.5, 102, .14, .24); s.rustle(.3, .8, 1800, 5600, .12, { rise: .4 }); }],
  loss: [1.35, -9, s => { [[0, 69], [.17, 66], [.36, 62]].forEach(([t, n]) => s.wood(t, n, .6, .2)); s.wood(.36, 50, .5, .3); s.rustle(.34, .7, 900, 260, .32, { rise: .15 }); }],
  claim: [.62, -8, s => { s.drop(0, 520, 1040, .6); s.drop(.075, 700, 1400, .55); s.drop(.15, 940, 1880, .5); s.wood(.2, 81, .34, .11); s.glass(.21, 93, .22, .13); }],
};

mkdirSync(dir, { recursive: true });
for (const [name, [seconds, level, score]] of Object.entries(sounds)) {
  const s = track(seconds); score(s);
  const { out } = s, fade = RATE * .04; let low = 0;
  for (let i = 0; i < out.length; i++) { low += (out[i] - low) * .0025; out[i] = (out[i] - low) * Math.min(1, (out.length - 1 - i) / fade); } // no rumble, no click at the end
  const peak = out.reduce((a, b) => Math.max(a, Math.abs(b)), 0), gain = 10 ** (level / 20) / peak, wav = Buffer.alloc(44 + out.length * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(out.length * 2, 40);
  let power = 0; out.forEach((v, i) => { power += (v * gain) ** 2; wav.writeInt16LE(Math.round(v * gain * 32767), 44 + i * 2); });
  writeFileSync(resolve(dir, name + '.wav'), wav);
  console.log(name.padEnd(8), seconds.toFixed(2) + ' s', 'peak ' + level + ' dB', 'RMS ' + (10 * Math.log10(power / out.length)).toFixed(1) + ' dB', (wav.length / 1024).toFixed(1) + ' KB');
}
