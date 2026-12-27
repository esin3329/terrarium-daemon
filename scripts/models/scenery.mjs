// Plants, stones and landmarks. The game places many copies of each piece.
import { add, blend, clamp, crystal, curve, faceted, grid, lathe, leaf, mul, noise, norm, random, rotate, Sculpt, smooth, sub, tube, ball } from './sculpt.mjs';

const TAU = Math.PI * 2, { sin, cos } = Math;
const bark = (dark = '#4f3524', mid = '#7a563a', light = '#a57c55') => (p, n, c) => {
  const v = noise(mul(p, [1, .22, 1]), 11) * .6 + noise(mul(p, [1, .3, 1]), 26) * .4;
  const k = blend(blend(mid, dark, smooth(.05, .6, v)), light, smooth(.1, .7, -v) * .6);
  return n[1] > .35 && noise(p, 5) > -.25 ? blend(k, '#7f9f45', smooth(.35, .75, n[1])) : k;
};
const stone = (low = '#5d6468', high = '#a3a69f', moss = '#7d9c44') => (p, n) => {
  const k = blend(blend(low, high, smooth(-.7, .9, n[1] + noise(p, 6) * .7)), '#4b5257', smooth(.35, .8, noise(p, 12)) * .5);
  return blend(k, blend('#567a35', '#a4bd5c', smooth(-.4, .8, noise(p, 16))), moss ? smooth(.42, .68, n[1] + noise(p, 4.5) * .3) : 0);
};
const crack = f => p => noise(p, f) * .05 + Math.abs(noise(p, f * 2.3)) * .03;
const pieces = [];
const piece = (name, h, make) => { const s = new Sculpt(name); make(s); pieces.push({ sculpt: s, h }); };

piece('tree', .062, s => {
  s.chain([[0, -.1, 0], [.1, .55, .04], [-.06, 1.15, -.08], [.1, 1.75, 0], [0, 2.25, .04]], [.36, .25, .22, .17, .12], { color: '#7a563a', k: .08 });
  s.chain([[-.02, 1, -.04], [-.5, 1.42, .22], [-.95, 1.6, .36], [-1.3, 1.62, .5]], [.17, .12, .085, .05], { color: '#7a563a', k: .08 });
  s.chain([[.04, 1.5, 0], [.46, 1.95, .12], [.82, 2.2, .26]], [.14, .1, .06], { color: '#7a563a', k: .07 });
  s.chain([[.02, 1.8, 0], [-.35, 2.2, -.2], [-.62, 2.42, -.26]], [.12, .085, .05], { color: '#7a563a', k: .07 });
  for (let i = 0; i < 7; i++) { const a = i / 7 * TAU + .4, l = .62 + (i % 3) * .14; s.chain([[sin(a) * .1, .3, cos(a) * .1], [sin(a) * l * .55, .08, cos(a) * l * .55], [sin(a + .2) * l, -.1, cos(a + .2) * l]], [.17, .12, .05], { color: '#7a563a', k: .1 }); }
  s.blob({ at: [.26, .62, .2], r: [.09, .13, .08], color: '#33231a', carve: true, k: .06 });
  s.bump(p => .022 * sin(Math.atan2(p[0], p[2]) * 7 + p[1] * 3 + noise(p, 3) * 3)).paint(bark());
});
piece('titan', .085, s => {
  s.chain([[0, -.2, 0], [.06, .9, 0], [-.08, 2, -.05], [.02, 3.1, 0], [.06, 3.7, .02]], [1.05, .74, .62, .55, .46], { color: '#7a563a', k: .2 });
  for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + .2, l = 1.45 + (i % 3) * .28; s.chain([[sin(a) * .5, .95, cos(a) * .5], [sin(a) * l * .62, .32, cos(a) * l * .62], [sin(a + .18) * l, -.05, cos(a + .18) * l], [sin(a + .1) * (l + .35), -.24, cos(a + .1) * (l + .35)]], [.3, .24, .14, .06], { color: '#7a563a', k: .16 }); }
  s.chain([[-.2, 2.6, .1], [-.95, 3.05, .3], [-1.6, 3.15, .45]], [.28, .2, .12], { color: '#7a563a', k: .12 });
  s.chain([[.2, 2.9, .05], [.95, 3.35, .2], [1.55, 3.4, .5]], [.27, .19, .11], { color: '#7a563a', k: .12 });
  s.blob({ at: [.05, .5, .92], r: [.3, .5, .4], color: '#241812', carve: true, k: .12 });
  s.bump(p => .05 * sin(Math.atan2(p[0], p[2]) * 11 + p[1] * 1.4 + noise(p, 1.6) * 4) + noise(p, 7) * .012).paint((p, n, c) => c[0] < .06 ? null : bark('#46301f', '#765439', '#a9825a')(p, n, c));
});
piece('cliff', .075, s => {
  for (const [x, y, z, r, k] of [[-.75, .5, 0, .62, 1.1], [.1, .55, -.25, .7, 1.15], [.85, .4, -.05, .58, .95], [-.45, 1.25, -.35, .55, .85], [.42, 1.3, -.4, .55, .85], [0, 1.85, -.55, .45, .7], [-1.25, .2, .1, .42, .8], [1.35, .15, .1, .38, .7]]) s.blob({ at: [x, y, z], r: [r, r * k, r * .85], rot: [0, x * 60, x * 9], color: '#8b9088', k: .07 });
  s.blob({ at: [.02, 1.5, .28], r: [.2, .9, .36], color: '#59625f', carve: true, k: .16 });
  s.bump(crack(3.2)).paint(stone());
});
piece('arch', .075, s => {
  s.chain([[-1.25, -.1, 0], [-1.15, .75, .04], [-.62, 1.42, 0], [.15, 1.62, -.05], [.85, 1.3, 0], [1.2, .6, .05], [1.28, -.1, 0]], [.52, .44, .42, .4, .4, .42, .5], { color: '#8b9088', k: .1 });
  for (const [x, y, z, r] of [[-1.55, .2, .3, .38], [1.6, .15, .22, .34], [-.3, 1.75, -.1, .36], [.6, 1.6, .1, .3]]) s.blob({ at: [x, y, z], r: [r, r * .8, r], color: '#8b9088', k: .08 });
  s.bump(crack(3)).paint(stone());
});
for (const [i, squash] of [.7, .95, .55].entries()) piece('boulder' + (i + 1), .16, s => {
  s.blob({ at: [0, .22, 0], r: [.5, .5 * squash, .44], color: '#8b9088' });
  s.blob({ at: [.24 - i * .2, .16, .2], r: [.3, .3 * squash, .28], color: '#8b9088', k: .06 });
  s.blob({ at: [-.28, .12 + i * .06, -.1], r: [.28, .3 * squash, .3], color: '#8b9088', k: .06 });
  s.bump(crack(4 + i)).paint(stone());
});
piece('gate', .06, s => { // the sun gate: a ring of old blocks
  for (let i = 0; i < 13; i++) { const a = i / 13 * TAU + .24; s.blob({ at: [sin(a) * 1.02, 1.08 + cos(a) * 1.02, 0], r: [.29, .21, .23], rot: [0, 0, -a / TAU * 360], color: '#a29a83', k: .018 }); }
  s.blob({ at: [-.95, .12, 0], r: [.5, .24, .42], color: '#a29a83', k: .05 }); s.blob({ at: [.95, .1, 0], r: [.52, .22, .42], color: '#a29a83', k: .05 });
  s.bump(crack(5)).paint((p, n) => stone('#6a6456', '#b9ae92')(p, n));
  for (let i = 0; i < 13; i++) { const a = (i + .5) / 13 * TAU + .24; s.add(ball([.045, .045, .02], 8, 5), { at: [sin(a) * 1.02, 1.08 + cos(a) * 1.02, .235], mat: 'glow', color: '#ffd977' }); }
});
piece('log', .07, s => {
  s.chain([[-.75, .2, 0], [0, .24, .05], [.7, .2, -.03]], [.24, .22, .19], { color: '#7a563a', k: .05 });
  s.limb({ a: [.2, .35, .05], b: [.34, .62, .16], ra: .08, rb: .045, color: '#7a563a', k: .06 });
  s.blob({ at: [-.98, .2, 0], r: [.16, .16, .16], color: '#3a281c', carve: true, k: .03 });
  s.bump(p => .012 * sin(Math.atan2(p[1] - .2, p[2]) * 9 + p[0] * 3)).paint(bark());
});
/* light plants */
const rnd = random(77);
piece('foliage', 0, s => {
  s.add(ball([.4, .32, .4], 9, 6), { color: '#33512c' });
  for (let i = 0; i < 58; i++) {
    const y = 1 - (i + .5) / 58 * 1.75, a = i * 2.39996, q = Math.sqrt(Math.max(0, 1 - y * y)), n = [sin(a) * q, y, cos(a) * q];
    const d = norm(add(n, [(rnd() - .5) * .7, .15, (rnd() - .5) * .7])), g = leaf({ length: .24, width: .16, bend: .7, fold: .3, tip: 1.5, base: .7, cols: 2, rows: 3 });
    const pitch = -Math.asin(clamp(d[1] - .45, -1, 1)) / TAU * 360, yaw = Math.atan2(d[0], d[2]) / TAU * 360, m = p => rotate(rotate(p, [pitch, 0, 0]), [0, yaw, 0]);
    s.add({ ...g, pos: g.pos.map(m), nor: g.nor.map((x, k) => norm(add(m(x), mul(n, 1.4)))) }, { at: mul(n, [.38, .31, .38]), color: (u, t) => blend('#3f6331', '#a3bd5e', clamp(.32 + y * .42 + t * .3)) });
  }
});
const tuft = (s, n, h, spread, dark, light, w = .035) => { for (let i = 0; i < n; i++) { const a = i / n * TAU + rnd(), H = h * (.6 + rnd() * .5), out = spread * (.4 + rnd() * .8), at = [sin(a) * .03, 0, cos(a) * .03]; const g = grid(1, 3, (u, t) => add(at, [sin(a) * out * t * t + (u - .5) * w * (1 - t * .92) * cos(a), H * t * (1 - t * .12), cos(a) * out * t * t - (u - .5) * w * (1 - t * .92) * sin(a)])); s.add({ ...g, nor: g.nor.map(() => norm([sin(a) * .35, 1, cos(a) * .35])) }, { color: (u, t) => blend(dark, light, t) }); } };
piece('grass', 0, s => tuft(s, 7, .26, .12, '#4a6b30', '#a9c263'));
piece('reed', 0, s => { tuft(s, 6, .85, .16, '#5c6a34', '#b7b161', .045); for (const [x, z, h] of [[.03, .02, .95], [-.06, .05, .78]]) { s.add(tube([[x, 0, z], [x * 1.4, h, z * 1.4]], .009, { sides: 4, steps: 2 }), { color: '#7f8747' }); s.add(tube([[x * 1.3, h * .82, z * 1.3], [x * 1.32, h * .84, z * 1.32], [x * 1.42, h * 1.02, z * 1.42], [x * 1.43, h * 1.04, z * 1.43]], [.004, .032, .032, .004], { sides: 7, steps: 6 }), { color: '#7a4a28' }); } });
piece('fern', 0, s => { for (let i = 0; i < 8; i++) { const yaw = i / 8 * 360 + rnd() * 20, L = .55 + rnd() * .2, spine = t => rotate([0, sin(t * 2.1) * .34, t * L], [0, yaw, 0]); for (let k = 1; k < 10; k++) for (const side of [-1, 1]) { const t = k / 10, w = .15 * sin(Math.min(1, t * 1.05 + .12) * Math.PI), p = spine(t), q = add(spine(t + .06), rotate([side * w, -.02, .03], [0, yaw, 0])), e = rotate([0, 0, .034], [0, yaw, 0]); const g = { pos: [sub(p, e), add(p, e), q], uv: [[0, 0], [1, 0], [.5, 1]], idx: side > 0 ? [0, 1, 2] : [1, 0, 2], nor: [0, 1, 2].map(() => norm(add([0, 1, 0], mul(p, .5)))) }; s.add(g, { color: (u, v) => blend('#3f6a34', '#9dbb58', v * .6 + t * .4) }); } } });
piece('flower', 0, s => { s.add(tube([[0, 0, 0], [.015, .12, 0], [0, .24, .01]], .009, { sides: 4, steps: 4 }), { color: '#5f8240' }); s.add(leaf({ length: .13, width: .05, bend: .8, cols: 2, rows: 3 }), { at: [0, .05, 0], rot: [-30, 40, 0], color: '#6f9348' }); for (let i = 0; i < 6; i++) { const g = leaf({ length: .085, width: .06, bend: .4, fold: .2, tip: 1.7, base: .55, cols: 2, rows: 3 }), m = p => rotate(rotate(p, [-24, 0, 0]), [8, i * 60, 0]); s.add({ ...g, pos: g.pos.map(m), nor: g.nor.map(m) }, { at: [0, .24, .01], color: (u, t) => blend('#d8cbe0', '#ffffff', t) }); } s.add(ball([.026, .018, .026], 7, 4), { at: [0, .252, .012], color: '#f0b93a' }); });
piece('toadstool', 0, s => { for (const [x, z, h, r] of [[0, 0, .24, .13], [.13, .06, .15, .08], [-.08, .1, .11, .06]]) { s.add(tube([[x, 0, z], [x * 1.1, h * .5, z], [x, h, z]], [r * .3, r * .2, r * .24], { sides: 7, steps: 4 }), { color: (u, t) => blend('#d9c6ab', '#fbf1dd', t) }); s.add(lathe([[0, h * .94], [r * .82, h * .9], [r, h * .93], [r * .95, h + r * .25], [r * .66, h + r * .58], [0, h + r * .76]], 14), { at: [x, 0, z], color: (u, t) => t < .25 ? '#efd9c4' : blend('#b8433f', '#dd7a5e', t) }); for (let i = 0; i < 6; i++) { const a = i * 2.4, k = i ? .62 : 0; s.add(ball([r * .14, r * .06, r * .14], 6, 4), { at: [x + sin(a) * r * k, h + r * (.76 - k * k * .55), z + cos(a) * r * k], color: '#fff0dc' }); } } });
piece('lily', 0, s => { const pad = (x, z, r, a0) => s.add(grid(18, 3, (u, t) => { const a = a0 + u * 5.7; return [x + sin(a) * r * t, .012 + .02 * t ** 6, z + cos(a) * r * t]; }), { color: (u, t) => blend('#577a3a', '#93ae55', t) }); pad(0, 0, .26, .4); pad(.36, .16, .17, 2); for (let k = 0; k < 2; k++) for (let i = 0; i < 7; i++) { const g = leaf({ length: .13 - k * .03, width: .06, bend: -.6, fold: .4, cols: 2, rows: 4 }), m = p => rotate(rotate(p, [-22 - k * 34, 0, 0]), [0, i / 7 * 360 + k * 25, 0]); s.add({ ...g, pos: g.pos.map(m), nor: g.nor.map(m) }, { at: [.02, .03, .02], color: (u, t) => blend('#f4c6d0', '#fffaf4', t) }); } s.add(ball(.02, 7, 5), { at: [.02, .055, .02], color: '#f0b93a' }); });
piece('gems', 0, s => { for (const [x, z, r, h, tx, tz] of [[0, 0, .09, .46, 4, -3], [.12, .04, .065, .3, 10, -26], [-.12, .02, .07, .34, 6, 24], [.04, .13, .05, .2, 34, -8], [-.05, -.1, .055, .25, -28, 8]]) s.add(crystal(r, h), { at: [x, -.02, z], rot: [tx, 0, tz], mat: 'crystal', color: (u, t) => blend('#5a43b5', '#c9b8ff', t * .8 + Math.floor(u * 6) % 2 * .2) }); });
piece('pebble', 0, s => s.add(faceted(ball([.09, .06, .075], 7, 5)), { color: (u, t) => blend('#6f6a68', '#b3aaa0', t) }));
piece('leaf', 0, s => s.add(leaf({ length: .2, width: .12, bend: .6, fold: .3, cols: 2, rows: 4 }), { at: [0, 0, -.1], color: (u, t) => blend('#c9c9c9', '#ffffff', t) }));
void curve;
export default pieces;
