// The twelve creatures. They face +z, stand on y = 0 and fill roughly one board cell.
import { add, ball, blend, clamp, cross, crystal, curve, grid, lathe, leaf, mix, mul, noise, norm, random, rgb, rotate, Sculpt, smooth, sub, tube } from './sculpt.mjs';

const TAU = Math.PI * 2, sin = Math.sin, cos = Math.cos;
const wave = (t, phase = 0) => sin((t + phase) * TAU);
const near = (p, c, r) => { const d = sub(p, c); return Math.hypot(d[0] / r[0], d[1] / r[1], d[2] / r[2]); };

/* ---------- shared details ---------- */
function eyes(s, { at, r, bone = 'head', yaw = 20, pitch = 0, iris }) {
  const o = { bone, mirror: true, rot: [pitch, yaw, 0] };
  if (iris) s.add(ball(1, 14, 10), { ...o, at, scale: r, mat: 'gloss', color: iris });
  const push = rotate([0, 0, r[2] * (iris ? .42 : 0)], o.rot);
  s.add(ball(1, 12, 9), { ...o, at: add(at, push), scale: iris ? mul(r, [.38, .84, .72]) : r, mat: 'gloss', color: '#17131c' });
  for (const [x, y, k] of [[.32, .42, .3], [-.3, -.4, .15]]) s.add(ball(1, 8, 6), { ...o, at: add(at, rotate([r[0] * x, r[1] * y, r[2] * (iris ? 1.02 : .86)], o.rot)), scale: [r[0] * k, r[0] * k, r[2] * .24], mat: 'glow', color: '#ffffff' });
}
function smiles(s, { at, w, h, bone = 'head', color = '#241c26', out, r = .009 }) {
  s.add(tube([-1, -.5, 0, .5, 1].map(x => add(at, [x * w, h * (1 - x * x), out ? out(x) : 0])), t => r * (.45 + .55 * sin(t * Math.PI)), { sides: 6, steps: 10 }), { bone, mirror: true, color });
}
const cheeks = (at, r, color = '#f58f8f') => (p, n, c) => n[2] > .1 ? blend(c, color, .75 * smooth(1.05, .35, near([Math.abs(p[0]), p[1], p[2]], at, r))) : null;
const veined = (dark, light, tip = light) => (u, t) => {
  const s = Math.abs(u * 2 - 1);
  const c = blend(dark, light, smooth(0, .75, s) * .75 + t * .25);
  return s < .08 ? blend(light, '#ffffff', .25) : blend(c, tip, smooth(.7, 1, t) * .6);
};
const petal = (deep, pale) => (u, t) => blend(blend(deep, pale, smooth(0, .8, t)), deep, .55 * smooth(.35, 0, Math.abs(u * 2 - 1)));
function flower(s, { at, rot, size = .1, bone, color = '#fff6ee', deep = '#ffd9dd', center = '#ffc22e', petals = 5, mirror }) {
  for (let i = 0; i < petals; i++) {
    const g = leaf({ length: 1, width: .85, bend: .5, fold: .2, tip: 1.7, base: .55, cols: 2, rows: 4 });
    const spin = i / petals * 360, m = p => rotate(rotate(p, [-28, 0, 0]), [0, spin, 0]);
    s.add({ ...g, pos: g.pos.map(m), nor: g.nor.map(m) }, { at, rot, scale: size, bone, color: petal(deep, color), mirror });
  }
  s.add(ball([.27, .16, .27], 8, 5), { at: add(at, rotate([0, size * .1, 0], rot ?? [])), rot, scale: size, bone, color: center, mirror });
}
function toadstool(s, { at, rot, h = .1, r = .06, bone, cap = '#9b62c4', deep = '#6d3b98', stem = '#f2e3d0', spots = '#f7e6cf', mat }) {
  const o = { at, rot, bone };
  s.add(tube([[0, -.02, 0], [h * .06, h * .5, 0], [0, h, 0]], [r * .32, r * .24, r * .3], { sides: 7, steps: 4 }), { ...o, color: stem });
  s.add(lathe([[0, h * .93], [r * .8, h * .9], [r, h * .93], [r * .97, h + r * .18], [r * .72, h + r * .55], [r * .36, h + r * .76], [0, h + r * .82]], 12), { ...o, mat,
    color: (u, t) => t < .3 ? blend('#f3dcc6', cap, .25) : blend(cap, deep, smooth(.9, .35, t)) });
  for (let i = 0; i < 5; i++) { const a = i / 5 * TAU + .4, p = [sin(a) * r * .66, h + r * .6, cos(a) * r * .66]; s.add(ball([r * .17, r * .07, r * .17], 7, 4), { at: add(at, rotate(p, rot ?? [])), rot: add(rot ?? [0, 0, 0], [cos(a) * 34, 0, -sin(a) * 34]), bone, color: spots }); }
}
/** Points scattered over a dome, evenly enough to look grown. */
function sprinkle(count, seed, { at, r, from = .1, to = .95 }) {
  const rnd = random(seed);
  return Array.from({ length: count }, (_, i) => {
    const y = from + (to - from) * (1 - (i + .5) / count), a = i * 2.39996 + rnd() * .5, q = Math.sqrt(1 - y * y), n = [sin(a) * q, y, cos(a) * q];
    return { p: add(at, mul(n, r)), n: norm([n[0] / r[0], n[1] / r[1], n[2] / r[2]]), a, y, x: rnd() };
  });
}
/** Euler angles that lift +y onto the normal n. */
const upright = n => { const z = -Math.asin(clamp(n[0], -1, 1)), x = Math.atan2(n[2], n[1]); return [x / Math.PI * 180, 0, z / Math.PI * 180]; };

/** Euler angles that send +z along dir while keeping +y as close to up as possible. */
function aim(dir, up = [0, 1, 0]) {
  const z = norm(dir), x = norm(cross(up, z)), y = cross(z, x), b = Math.asin(clamp(z[0], -1, 1));
  return [Math.atan2(-z[1], z[2]), b, Math.atan2(-y[0], x[0])].map(a => a / Math.PI * 180);
}
/** A crisp round patch that follows the sculpted surface. */
function patch(s, { at, r, bone, color, lift = .003, sides = 14 }) {
  const settle = p => { for (let i = 0; i < 4; i++) p = sub(p, mul(s.normal(p), s.distance(p))); return p; };
  const c = settle(at), n = s.normal(c), u = norm(cross(Math.abs(n[1]) > .9 ? [1, 0, 0] : [0, 1, 0], n)), v = cross(n, u);
  const g = grid(sides, 3, (a, t) => { const q = settle(add(c, add(mul(u, sin(a * TAU) * r * t), mul(v, cos(a * TAU) * r * t * .86)))); return add(q, mul(s.normal(q), lift * (1 - t ** 4 * 1.6))); }, true);
  s.add(g, { bone, color });
}
/** An open, smiling mouth lying on the face. */
function grin(s, { at, w = .05, h = .05, bone = 'body' }) {
  const settle = p => { for (let i = 0; i < 4; i++) p = sub(p, mul(s.normal(p), s.distance(p))); return add(p, mul(s.normal(p), .004)); };
  s.add(grid(12, 6, (u, t) => { const x = u * 2 - 1; return settle(add(at, [x * w, .012 * x * x - t * h * Math.sqrt(Math.max(0, 1 - x * x)), 0])); }), { bone, color: (u, t) => t > .62 ? '#ff8b93' : blend('#5a1422', '#8f2437', t) });
}

/* ---------- movement ---------- */
function clips(s, m) {
  const rest = Object.fromEntries(s.bones.slice(1).map(b => [b.name, {}]));
  const all = f => t => {
    const pose = f(t), out = {};
    // Every clip drives the same channels so blending never leaves a limb behind.
    for (const name of Object.keys(rest)) out[name] = { r: pose[name]?.r ?? [0, 0, 0], ...(m.moves.includes(name) && { t: pose[name]?.t ?? [0, 0, 0], s: pose[name]?.s ?? [1, 1, 1] }) };
    return out;
  };
  for (const [name, seconds, f] of m.clips) s.clip(name, seconds, all(f));
}
const both = (name, l, r = l) => ({ [name + 'L']: { r: l }, [name + 'R']: { r: [r[0], -r[1], -r[2]] } });
const swing = t => smooth(0, .28, t) * (1 - smooth(.55, 1, t)); // out fast, back slowly
const wind = t => smooth(0, .22, t) * (1 - smooth(.22, .36, t));

/* ---------- producer: sprout, blossom, elder tree ---------- */
function plantClips(s, { sway = 1, heavy = false }) {
  const crown = (r, k = 1) => ({ crown: { r }, ...both('leaf', [r[0] * .8 * k, 0, r[2] * .4 + 5 * k], [r[0] * .8 * k, 0, -r[2] * .4 + 5 * k]) });
  clips(s, { moves: ['body'], clips: [
    ['idle', 2.6, t => ({ body: { r: [0, 0, wave(t) * 1.6 * sway], s: [1 - wave(t * 2) * .012, 1 + wave(t * 2) * .022, 1 - wave(t * 2) * .012], t: [0, 0, 0] }, ...crown([wave(t, .1) * 4, 0, wave(t, .2) * 5]), ...both('arm', [0, 0, 6 + wave(t * 2) * 6]) })],
    ['walk', heavy ? 1.3 : .7, t => ({ body: { r: [6, 0, wave(t) * 7], t: [0, Math.abs(wave(t)) * (heavy ? .02 : .075), 0], s: [1 + .05 * cos(t * 2 * TAU), 1 - .07 * cos(t * 2 * TAU), 1 + .05 * cos(t * 2 * TAU)] }, ...crown([-8 + 8 * cos(t * 2 * TAU), 0, wave(t, .15) * 9]), footL: { r: [wave(t) * 38, 0, 0] }, footR: { r: [-wave(t) * 38, 0, 0] }, ...both('arm', [0, 0, 16 + 14 * wave(t)], [0, 0, 16 - 14 * wave(t)]) })],
    ['attack', .75, t => { const a = swing(t), w = wind(t); return { body: { r: [-16 * w + 24 * a, 0, 0], t: [0, .1 * a, .12 * a], s: [1 + .1 * w, 1 - .14 * w + .06 * a, 1 + .1 * w] }, ...crown([-30 * w + 62 * a, 0, 0], .8), ...both('arm', [-50 * a, 0, 40 * a]) }; }],
    ['hit', .45, t => { const a = swing(t); return { body: { r: [-20 * a, 0, 7 * a], t: [0, 0, -.07 * a], s: [1 + .12 * a, 1 - .15 * a, 1 + .12 * a] }, ...crown([-34 * a, 0, 12 * a]), ...both('arm', [0, 0, 36 * a]) }; }],
    ['cheer', .9, t => { const j = Math.abs(wave(t)); return { body: { r: [0, wave(t) * 14, 0], t: [0, j * .2, 0], s: [1 - j * .05, .92 + j * .15, 1 - j * .05] }, ...crown([-j * 16, 0, 0], -1.4), ...both('arm', [0, 0, 30 + j * 80]) }; }],
    ['faint', .9, t => { const a = smooth(0, .8, t); return { body: { r: [-70 * a, 0, 12 * a], t: [0, .02 * a, -.08 * a] }, ...crown([-46 * a, 0, 0], 1.5), ...both('arm', [0, 0, 48 * a]) }; }],
  ] });
}

export function producer1() {
  const s = new Sculpt('producer-1');
  s.bone('body', 'root', [0, .1, 0]); s.bone('crown', 'body', [0, .56, -.02]); s.bone('leaf*', 'crown', [.02, .69, -.02]); s.bone('arm*', 'body', [.27, .27, .05]); s.bone('foot*', 'root', [.14, .1, .06]);
  const skin = '#9cbf45';
  s.blob({ at: [0, .31, 0], r: [.305, .265, .275], color: skin, bone: 'body' });
  s.blob({ at: [0, .43, -.01], r: [.2, .17, .19], color: '#afcf57', bone: 'body', k: .12 });
  s.limb({ a: [.26, .27, .05], b: [.35, .22, .1], ra: .062, rb: .046, color: skin, bone: 'arm*', mirror: true, k: .05 });
  s.blob({ at: [.145, .055, .1], r: [.088, .066, .112], color: '#7fa337', bone: 'foot*', mirror: true, k: .03 });
  s.blob({ at: [.15, .05, -.13], r: [.078, .06, .09], color: '#769a33', bone: 'body', mirror: true, k: .04 });
  s.blob({ at: [0, .24, -.27], r: [.06, .055, .06], color: skin, bone: 'body', k: .06 });
  s.limb({ a: [0, .53, -.02], b: [0, .67, -.03], ra: .042, rb: .03, color: '#6f9433', bone: 'crown', k: .06 });
  s.paint((p, n, c) => blend(blend(c, '#dbe8a0', .85 * smooth(1.1, .3, near(p, [0, .24, .24], [.2, .15, .14]))), '#6c8f2f', .5 * smooth(.3, .05, p[1]) * smooth(.1, -.4, n[1])));
  s.paint(cheeks([.185, .3, .215], [.055, .038, .1]));
  s.paint((p, n, c) => p[1] > .1 && noise(p, 34) > .62 && n[1] > -.1 ? blend(c, '#e6f0b4', .55) : c);
  eyes(s, { at: [.112, .375, .24], r: [.036, .055, .02], bone: 'body', yaw: 24, pitch: -8 });
  grin(s, { at: [0, .318, .27], w: .05, h: .056 });
  // Two seed leaves
  const big = leaf({ length: .46, width: .29, bend: 1.15, fold: .34, tip: 1.25, base: .8, cols: 6, rows: 12 });
  s.add(big, { at: [.012, .67, -.03], rot: aim([.8, .72, .16]), bone: 'leaf*', mirror: true, color: veined('#4c7f35', '#a3c552', '#d3e283') });
  s.add(tube([[0, .64, -.03], [0, .7, -.03]], [.034, .028], { sides: 8, steps: 2 }), { bone: 'crown', color: '#789b39' });
  plantClips(s, {});
  return s;
}

export function producer2() {
  const s = new Sculpt('producer-2');
  s.bone('body', 'root', [0, .1, 0]); s.bone('crown', 'body', [0, .68, -.02]); s.bone('leaf*', 'crown', [.06, .72, 0]); s.bone('arm*', 'body', [.28, .34, .05]); s.bone('foot*', 'root', [.14, .1, .06]);
  const skin = '#a8c653';
  s.blob({ at: [0, .28, -.01], r: [.29, .25, .25], color: '#7ea23d', bone: 'body' });
  s.blob({ at: [0, .52, .01], r: [.25, .21, .22], color: skin, bone: 'body', k: .07 });
  s.blob({ at: [0, .22, .12], r: [.18, .16, .14], color: '#f0dfae', bone: 'body', k: .035 });
  s.limb({ a: [.27, .34, .06], b: [.38, .27, .13], ra: .066, rb: .05, color: '#93b548', bone: 'arm*', mirror: true, k: .04 });
  s.blob({ at: [.145, .06, .1], r: [.095, .07, .12], color: '#709338', bone: 'foot*', mirror: true, k: .03 });
  s.blob({ at: [.16, .055, -.13], r: [.085, .065, .095], color: '#688b35', bone: 'body', mirror: true, k: .04 });
  s.paint(cheeks([.17, .455, .19], [.05, .034, .1]));
  eyes(s, { at: [.1, .53, .205], r: [.034, .052, .02], bone: 'body', yaw: 24, pitch: -4 });
  grin(s, { at: [0, .478, .23], w: .046, h: .05 });
  // Leafy ruff and skirt
  const ring = (n, y, r, o, tint) => { for (let i = 0; i < n; i++) { const a = (i + (o.shift ?? 0)) / n * 360; s.add(leaf({ width: .5, bend: 1.1, fold: .3, cols: 2, rows: 6, ...o }), { at: [sin(a * TAU / 360) * r, y, cos(a * TAU / 360) * r * .88], rot: rotXY(o.tilt, a), scale: o.size, bone: 'body', color: veined(...tint) }); } };
  ring(11, .405, .225, { size: .2, tilt: 30 }, ['#47733a', '#97b850']);
  ring(12, .425, .215, { size: .15, tilt: 12, shift: .5 }, ['#5f8a3c', '#bfd675']);
  for (let i = 0; i < 7; i++) { const a = 110 + i / 6 * 140; s.add(leaf({ width: .55, bend: .9, fold: .3, cols: 2, rows: 6 }), { at: [sin(a * TAU / 360) * .255, .33, cos(a * TAU / 360) * .225], rot: rotXY(34, a), scale: .27, bone: 'body', color: veined('#3d6a35', '#7aa045') }); }
  // Blossom
  for (let i = 0; i < 6; i++) {
    const a = i * 60 + 30;
    s.add(leaf({ length: .44, width: .32, bend: 1.55, fold: .2, tip: 1.5, base: .62, ripple: .1, cols: 6, rows: 11 }), { at: [sin(a * TAU / 360) * .035, .71, cos(a * TAU / 360) * .035 - .02], rot: rotXY(-34 + (i % 2) * 9, a), bone: i % 3 === 1 ? 'crown' : a > 0 && a < 180 ? 'leafL' : 'leafR', color: petal('#e2557c', '#ffb3c4') });
  }
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * TAU, q = i ? .085 : 0, tip = [sin(a) * q * 1.25, .93 + (i % 2) * .03, cos(a) * q * 1.25 - .02];
    s.add(tube([[sin(a) * .02, .7, cos(a) * .02 - .02], [sin(a) * q * .5, .84, cos(a) * q * .5 - .02], tip], [.013, .008], { sides: 5, steps: 5 }), { bone: 'crown', color: '#ffc845' });
    s.add(ball([.026, .02, .026], 8, 6), { at: tip, bone: 'crown', mat: 'gloss', color: '#f2981d' });
  }
  for (const [y, z, k] of [[.62, -.12, 1], [.5, -.2, .75]]) s.add(tube(Array.from({ length: 9 }, (_, i) => { const t = i / 8, a = t * 7.2, r = .075 * k * (1 - t * .72); return [.2 + .1 * k * smooth(0, .3, t) + sin(a) * r, y + .05 - cos(a) * r, z]; }), t => .02 * k * (1 - t * .6), { sides: 6, steps: 22 }), { bone: 'leaf*', mirror: true, color: '#6f963c' });
  flower(s, { at: [.37, .31, .16], rot: [58, 24, 0], size: .078, bone: 'arm*', mirror: true });
  plantClips(s, {});
  return s;
}
/** Tilt a +z leaf downwards by `tilt`, then turn it around the stem. */
function rotXY(tilt, a) {
  const m = [rotate(rotate([1, 0, 0], [tilt, 0, 0]), [0, a, 0]), rotate(rotate([0, 1, 0], [tilt, 0, 0]), [0, a, 0]), rotate(rotate([0, 0, 1], [tilt, 0, 0]), [0, a, 0])];
  const y = Math.asin(clamp(m[2][0], -1, 1));
  return [Math.atan2(-m[2][1], m[2][2]), y, Math.atan2(-m[1][0], m[0][0])].map(x => x / Math.PI * 180);
}

export function producer3() {
  const s = new Sculpt('producer-3'), rnd = random(5);
  s.bone('body', 'root', [0, .12, 0]); s.bone('crown', 'body', [0, .62, -.06]); s.bone('leaf*', 'crown', [.12, .68, -.08]); s.bone('arm*', 'body', [.24, .5, 0]); s.bone('foot*', 'root', [.2, .12, .08]);
  const bark = '#7d5636', bark2 = '#94683f';
  s.limb({ a: [0, .14, -.05], b: [0, .5, -.05], ra: .25, rb: .18, color: bark, bone: 'body' });
  for (const [x, z, r, b] of [[.33, .24, .1, 'foot*'], [.4, -.06, .09, 'foot*'], [.27, -.32, .09, 'body']]) {
    s.limb({ a: [x * .45, .24, z * .4], b: [x * .85, .08, z * .85], ra: .125, rb: r, color: bark, bone: b, mirror: true, k: .05 });
    s.limb({ a: [x * .85, .08, z * .85], b: [x * 1.18, .03, z * 1.2], ra: r, rb: .035, color: bark2, bone: b, mirror: true, k: .03 });
  }
  s.chain([[.08, .5, -.08], [.24, .68, -.1], [.36, .84, -.08]], [.1, .07, .045], { color: bark, bone: ['crown', 'leaf*'], mirror: true, k: .05 });
  s.chain([[.17, .42, -.04], [.34, .5, .02], [.45, .53, .06]], [.075, .052, .035], { color: bark, bone: 'arm*', mirror: true, k: .05 });
  s.limb({ a: [0, .55, -.1], b: [.03, .88, -.16], ra: .1, rb: .05, color: bark, bone: 'crown', k: .05 });
  // Face mask of moss
  s.blob({ at: [0, .5, .09], r: [.205, .185, .165], color: '#aac65a', bone: 'body', k: .025 });
  s.bump(p => p[1] < .85 ? -.007 * sin(Math.atan2(p[0], p[2] + .05) * 13 + noise(p, 6) * 3) * smooth(.62, .3, p[1]) * smooth(.3, .1, p[2] * (p[1] > .35 ? 1 : 0)) : 0);
  const clumps = [[.37, .95, -.08, .2, 'leaf*'], [.19, 1.03, -.15, .17, 'leaf*'], [.53, .84, -.04, .13, 'leaf*'], [.5, .6, .07, .13, 'arm*'], [.4, .68, .04, .09, 'arm*']];
  for (const [x, y, z, r, bone] of clumps) s.blob({ at: [x, y, z], r: [r, r * .72, r * .92], color: '#5f8a3b', bone, mirror: true, k: .035 });
  s.blob({ at: [0, 1.06, -.18], r: [.18, .13, .17], color: '#668f3f', bone: 'crown', k: .04 });
  const leafy = p => p[1] > .74 || (Math.abs(p[0]) > .37 && p[1] > .45);
  s.bump(p => leafy(p) ? noise(p, 17) * .022 + noise(p, 34) * .008 : 0);
  s.paint((p, n, c) => {
    if (leafy(p)) return blend(blend('#2f5c30', '#7fa548', smooth(-.5, .7, n[1] + noise(p, 26) * .5)), '#c8db7c', .55 * smooth(.35, .8, noise(p, 38) * .5 + n[1] * .6));
    return c[1] > c[0] ? c : blend(c, noise(mul(p, [1, .25, 1]), 40) > .1 ? '#573a25' : '#b08050', .42);
  });
  s.paint((p, n, c) => p[1] < .45 && n[1] > .45 && noise(p, 12) > -.15 && !(p[2] > .1 && p[1] > .3) ? blend(c, '#86a448', .85) : c);
  s.paint(cheeks([.125, .475, .225], [.042, .028, .08]));
  smiles(s, { at: [.078, .52, .247], w: .034, h: .024, bone: 'body', out: x => -.012 * (x + .3), r: .0095 });
  s.add(tube([[-.034, .468, .256], [0, .452, .262], [.034, .468, .256]], .0065, { sides: 6, steps: 6 }), { bone: 'body', color: '#3d2a1c' });
  for (let k = 0; k < 2; k++) for (let i = 0; i < 9; i++) {
    const a = (i / 8 - .5) * (k ? 190 : 230), r = .15 + k * .02;
    s.add(leaf({ width: .56, bend: .8, fold: .3, cols: 2, rows: 6 }), { at: [sin(a * TAU / 360) * r, .425 + (1 - cos(a * TAU / 360)) * .07 + k * .02, .06 + cos(a * TAU / 360) * r], rot: rotXY(k ? 42 : 66, a), scale: k ? .12 : .16, bone: 'body', color: veined('#4a7836', k ? '#cbdc83' : '#94b352') });
  }
  for (let i = 0; i < 7; i++) { const a = (i / 6 - .5) * 170; s.add(leaf({ width: .55, bend: -.5, fold: .3, cols: 2, rows: 5 }), { at: [sin(a * TAU / 360) * .13, .65, .06 + cos(a * TAU / 360) * .08], rot: rotXY(-48, a), scale: .12, bone: 'body', color: veined('#4a7836', '#adc863') }); }
  s.add(tube(Array.from({ length: 15 }, (_, i) => { const a = i / 14 * 11, r = .012 + i / 14 * .043; return [sin(a) * r, .235 + cos(a) * r, .213 + (.235 - cos(a) * r) * .02]; }), .0075, { sides: 5, steps: 44 }), { bone: 'body', mat: 'glow', color: '#ffd65c' });
  for (const [x, y, z, b] of [[.36, .75, .06, 'leaf*'], [.55, .47, .12, 'arm*'], [.2, .87, .02, 'leaf*']]) {
    s.add(ball(.052, 12, 9), { at: [x, y, z], bone: b, mirror: true, mat: 'gloss', color: (u, t) => blend('#e8860f', '#ffd447', t) });
    s.add(tube([[x, y + .04, z], [x * .98, y + .1, z - .01]], .007, { sides: 4, steps: 2 }), { bone: b, mirror: true, color: '#5e4225' });
  }
  for (const [x, y, z, r] of [[.48, .95, .08, .062], [.12, 1.12, -.03, .06], [.33, 1.09, 0, .055], [.24, .16, .3, .05]]) flower(s, { at: [x, y, z], rot: [40, 25, 0], size: r, bone: y > .5 ? 'leaf*' : 'foot*', mirror: x !== .12 || undefined });
  void rnd;
  plantClips(s, { sway: .7, heavy: true });
  return s;
}

/* ---------- predator: salamander, blaze lizard, forest dragon ---------- */
const flame = (hot = '#fff0a0', mid = '#ff9d1f', cool = '#e8401c') => (u, t) => blend(blend(hot, mid, smooth(.05, .5, t + Math.abs(u - .5) * .6)), cool, smooth(.45, 1, t));
function lizard(name, tier) {
  const s = new Sculpt(name), dragon = tier === 3;
  const y = dragon ? .33 : .205, top = dragon ? '#a8402f' : tier === 2 ? '#cf4a26' : '#c04a3c', side = dragon ? '#c85c3b' : tier === 2 ? '#ee7a3a' : '#df6c50', belly = dragon ? '#f0dcb4' : '#ffcf9a';
  const head = dragon ? [0, .72, .43] : [0, .27, .42], neck = dragon ? [0, .5, .3] : [0, .235, .28];
  s.bone('body', 'root', [0, y, 0]); s.bone('chest', 'body', [0, y + .01, .14]); s.bone('neck', 'chest', neck); s.bone('head', 'neck', add(head, [0, -.02, -.07]));
  s.bone('jaw', 'head', add(head, [0, -.035, .02]));
  s.bone('tail1', 'body', [0, y, -.2]); s.bone('tail2', 'tail1', [.01, y * .72, -.36]); s.bone('tail3', 'tail2', [.06, y * .5, -.5]); s.bone('tail4', 'tail3', [.16, y * .5 + .04, -.58]);
  s.bone('fore*', 'chest', [.12, y - .01, .17]); s.bone('hind*', 'body', [.12, y - .01, -.17]);
  s.bone('mane*', 'head', add(head, [.07, .04, -.08]));
  if (dragon) { s.bone('wing*', 'chest', [.1, .5, .06]); s.bone('tip*', 'wing*', [.3, .74, -.04]); }
  // Torso, neck, tail
  s.blob({ at: [0, y, .13], r: [.135, dragon ? .15 : .115, .165], color: side, bone: 'chest' });
  s.blob({ at: [0, y, -.04], r: [.118, dragon ? .125 : .1, .2], color: side, bone: 'body', k: .08 });
  s.blob({ at: [0, y + .005, -.18], r: [.128, dragon ? .13 : .105, .14], color: side, bone: 'body', k: .07 });
  if (dragon) s.chain([[0, .38, .2], [0, .53, .31], [0, .67, .36]], [.125, .095, .08], { color: side, bone: ['chest', 'neck'], k: .06 });
  else s.limb({ a: [0, y + .01, .2], b: [0, .255, .36], ra: .1, rb: .085, color: side, bone: 'neck', k: .06 });
  s.chain([[0, y, -.24], [.01, y * .72, -.38], [.05, y * .5, -.5], [.14, y * .5 + .02, -.585], [.235, y * .5 + .09, -.57], [.265, y * .5 + .17, -.5], [.225, y * .5 + .215, -.455], [.175, y * .5 + .19, -.465], [.18, y * .5 + .15, -.485]],
    [.092, .07, .054, .044, .037, .031, .026, .022, .018], { color: side, bone: ['tail1', 'tail2', 'tail3', 'tail4'], k: .035 });
  // Head: skull, cheeks, snout, brow
  const H = (x, dy, z) => add(head, [x, dy, z]);
  s.blob({ at: H(0, .012, -.01), r: [.108, .082, .115], color: side, bone: 'head', k: .05 });
  s.blob({ at: H(.055, -.012, .015), r: [.056, .05, .075], color: side, bone: 'head', mirror: true, k: .04 });
  s.limb({ a: H(0, 0, .06), b: H(0, -.018, dragon ? .185 : .165), ra: .068, rb: .042, color: side, bone: 'head', k: .045 });
  s.limb({ a: H(0, -.045, .03), b: H(0, -.05, dragon ? .165 : .145), ra: .05, rb: .03, color: belly, bone: 'jaw', k: .012 });
  s.limb({ a: H(.036, .056, .1), b: H(.104, .078, .02), ra: .018, rb: .021, color: top, bone: 'head', mirror: true, k: .025 });
  s.blob({ at: H(.02, .012, dragon ? .212 : .195), r: [.014, .01, .014], color: top, bone: 'head', mirror: true, k: .012 });
  // Legs with toes
  for (const [bone, x, z, fz] of [['fore*', .125, .18, .06], ['hind*', .13, -.18, .02]]) {
    const hip = [x, y, z], knee = [x + (dragon ? .03 : .085), y * .56, z - (bone === 'hind*' ? -.05 : .03)], foot = [x + (dragon ? .035 : .095), .035, z + fz];
    s.blob({ at: add(hip, [.005, -.01, 0]), r: [.062, dragon ? .1 : .072, .08], color: side, bone, mirror: true, k: .05 });
    s.limb({ a: hip, b: knee, ra: .058, rb: .043, color: side, bone, mirror: true, k: .03 });
    s.limb({ a: knee, b: foot, ra: .043, rb: .034, color: side, bone, mirror: true, k: .025 });
    s.blob({ at: add(foot, [0, -.005, .025]), r: [.043, .03, .054], color: side, bone, mirror: true, k: .025 });
    for (const t of [-1, 0, 1]) s.limb({ a: add(foot, [t * .022, -.012, .055]), b: add(foot, [t * .036, -.018, .088]), ra: .016, rb: .01, color: belly, bone, mirror: true, k: .012 });
  }
  if (dragon) for (const [x, py, z, r] of [[0, .45, .33, .075], [0, .54, .375, .06], [.045, .4, .29, .06], [.04, .5, .345, .05], [0, .36, .28, .07]]) s.limb({ a: [x, py, z], b: [x * 1.4, py - .07, z + .045], ra: r, rb: .012, color: '#f6e8c8', bone: 'chest', mirror: x > 0, k: .015 });
  s.paint((p, n, c) => {
    if (c[1] > .55) return c;
    const back = smooth(.15, .8, n[1]), under = smooth(-.15, -.6, n[1]) * (p[1] > .07 ? 1 : .3);
    let k = blend(blend(c, top, back * .85), belly, under);
    const legs = p[1] < y * .75 && Math.abs(p[0]) > .1;
    const stripe = !legs && p[2] < .3 && sin(p[2] * 44 + Math.abs(p[0]) * 14 + 1) > .55 && n[1] > -.05 && p[1] > y * .3;
    if (stripe) k = blend(k, dragon ? '#7c2a24' : '#8c2f38', .5);
    if (noise(p, 52) > .55 && n[1] > .1) k = blend(k, tier === 2 ? '#ffb24a' : '#f3936a', .65);
    return k;
  });
  s.paint((p, n, c) => near([Math.abs(p[0]), p[1], p[2]], H(.03, -.028, .13), [.05, .0075, .1]) < 1 && n[2] > -.3 ? blend(c, '#4a1a1c', .8) : c); // mouth line
  eyes(s, { at: H(.083, .034, .058), r: [.027, .031, .017], yaw: 52, pitch: -8, iris: dragon ? '#ffe07a' : '#ffd257' });
  // Spines along the back
  const spine = t => t < .5 ? [0, y + (dragon ? .125 : .105) * (1 - t * .1), .2 - t * .84] : curve([[0, y + .1, -.22], [.01, y * .72 + .07, -.38], [.05, y * .5 + .05, -.5]], (t - .5) * 2);
  const boneAt = t => t < .18 ? 'chest' : t < .55 ? 'body' : t < .72 ? 'tail1' : t < .88 ? 'tail2' : 'tail3';
  const fire = tier === 2, count = fire ? 9 : 12;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1) * .97, big = sin(Math.min(1, t * 1.15 + .12) * Math.PI) * .5 + .5;
    if (dragon) {
      s.add(leaf({ width: .46, bend: .7, fold: .35, cols: 2, rows: 5 }), { at: spine(t), rot: [-138 + (i % 2) * 14, (i % 2 ? 14 : -14), 0], scale: .085 + .055 * big, bone: boneAt(t), color: veined('#3b6b35', '#8caf4e') });
    } else for (let k = 0; k < (fire ? 3 : 1); k++) {
      const g = leaf({ width: fire ? .5 : .55, bend: fire ? -.5 : -.6, fold: .1, tip: .9, base: .55, ripple: fire ? .25 : 0, cols: 2, rows: 6 });
      const m = p => rotate(p, [0, 0, 90]); // stand the blade on edge
      s.add({ ...g, pos: g.pos.map(m), nor: g.nor.map(m) }, { at: add(spine(t), [(k - 1) * (fire ? .02 : 0), -.015, 0]), rot: fire ? aim([(k - 1) * .3, 1, -.75 - .35 * sin(i * 2.4 + k)]) : [-128, 0, 0], scale: (fire ? .13 + .13 * big * (1 + .4 * sin(i * 3.7 + k * 2)) : .085 + .065 * big) * (k === 1 || !fire ? 1 : .7), bone: boneAt(t), mat: fire ? 'glow' : 'skin', color: fire ? flame() : (u, v) => blend('#8e2f2c', '#ffb03c', v) });
    }
  }
  // Crown of gills, fire or antlers
  if (!dragon) for (let i = 0; i < (fire ? 7 : 5); i++) for (let k = 0; k < (fire ? 2 : 1); k++) {
    const a = i / (fire ? 6 : 4), L = (fire ? .36 : .27) * (1 - Math.abs(a - .35) * .5) * (k ? .66 : 1) * (1 + .16 * sin(i * 5.3));
    s.add(leaf({ length: L, width: fire ? .13 : .07, bend: fire ? -.7 : -.5, fold: .35, tip: 1.1, base: .55, ripple: fire ? .25 : 0, cols: 2, rows: 8 }), { at: H(.03 + a * .06, .075 - a * .1, -.045 - k * .02), rot: aim([.12 + a * .85, .95 - a * .95 - k * .12, -.62 - a * .1], [1, .2, 0]), bone: 'mane*', mirror: true, mat: fire ? 'glow' : 'skin',
      color: fire ? flame() : (u, t) => blend(blend('#8c2438', '#cf3a45', t), '#ffa08a', .6 * smooth(.35, 0, Math.abs(u * 2 - 1))) });
  }
  if (fire) for (let i = 0; i < 6; i++) s.add(leaf({ length: .27 - i * .014, width: .13, bend: -.6, fold: .35, tip: 1, base: .5, ripple: .2, cols: 2, rows: 7 }), { at: [0, .35 - i * .01, .4 - i * .045], rot: aim([.12 * sin(i * 4), .95, -.62 - i * .05], [1, 0, 0]), bone: i < 2 ? 'head' : 'neck', mat: 'glow', color: flame() });
  if (dragon) {
    const horn = (u, t) => blend('#6b4a2e', '#e2c48f', t);
    s.add(tube([H(.045, .07, -.03), H(.085, .16, -.07), H(.13, .23, -.05), H(.135, .32, -.03)], [.02, .015, .005], { sides: 7, steps: 12 }), { bone: 'head', mirror: true, color: horn });
    s.add(tube([H(.088, .165, -.068), H(.075, .225, -.01), H(.07, .265, .03)], [.012, .004], { sides: 6, steps: 6 }), { bone: 'head', mirror: true, color: horn });
    s.add(tube([H(.125, .215, -.055), H(.18, .255, -.09), H(.205, .31, -.1)], [.011, .004], { sides: 6, steps: 6 }), { bone: 'head', mirror: true, color: horn });
    s.add(leaf({ length: .15, width: .08, bend: .4, fold: .35, cols: 2, rows: 6 }), { at: H(.085, .04, -.055), rot: [-12, 128, 0], bone: 'mane*', mirror: true, color: (u, t) => blend('#d97a5c', '#8f342b', Math.abs(u * 2 - 1)) });
    for (let i = 0; i < 6; i++) s.add(leaf({ length: .17 - i * .008, width: .085, bend: .6, fold: .3, cols: 2, rows: 6 }), { at: [(i % 2 ? .035 : -.035), .73 - i * .06, .355 - i * .026], rot: [-160 + i * 6, i % 2 ? 24 : -24, 0], bone: i < 2 ? 'head' : 'neck', color: veined('#3b6b35', '#95b553') });
    // Wing: a bough with long leaves fanned along it
    s.add(tube([[.08, .47, .08], [.2, .64, .05], [.32, .76, -.04], [.44, .82, -.14]], [.034, .024, .01], { sides: 7, steps: 12 }), { bones: (u, t) => t < .5 ? [['wing*', 1]] : [['tip*', 1]], mirror: true, color: '#8c3a2a' });
    for (let i = 0; i < 8; i++) {
      const t = .2 + i / 7 * .8, at = curve([[.08, .47, .08], [.2, .64, .05], [.32, .76, -.04], [.44, .82, -.14]], t), L = .32 + .17 * sin(t * 2.5), q = i / 7;
      s.add(leaf({ length: L, width: L * .46, bend: .5, fold: .22, tip: 1.3, base: .75, cols: 4, rows: 9 }), { at, rot: aim([.18 + q * .75, -.42 + q * .75, -.95 + q * .35], [-.25, 1, .45]), bone: t < .5 ? 'wing*' : 'tip*', mirror: true, color: veined('#2d5f34', '#76a048', '#c4d880') });
    }
    flower(s, { at: [.165, .6, .1], rot: [48, 42, 0], size: .062, bone: 'wing*', mirror: true });
    flower(s, { at: [.115, .4, .27], rot: [62, 34, 0], size: .05, bone: 'chest', mirror: true });
    for (let i = 0; i < 5; i++) s.add(leaf({ length: .12, width: .055, bend: .6, fold: .3, cols: 2, rows: 5 }), { at: curve([[.14, y * .5 + .05, -.6], [.26, y * .5 + .13, -.57], [.27, y * .5 + .22, -.48], [.2, y * .5 + .25, -.44]], i / 4), rot: [-40 - i * 20, 160 - i * 50, 0], bone: 'tail4', color: veined('#3b6b35', '#95b553') });
  }
  const legs = (t, k = 34) => ({ foreL: { r: [wave(t) * -k, 0, 0] }, foreR: { r: [wave(t) * k, 0, 0] }, hindL: { r: [wave(t) * k, 0, 0] }, hindR: { r: [wave(t) * -k, 0, 0] } });
  const tail = (t, k, p = 0) => ({ tail1: { r: [0, wave(t, p) * k, 0] }, tail2: { r: [0, wave(t, p - .12) * k * 1.3, 0] }, tail3: { r: [0, wave(t, p - .24) * k * 1.3, 0] }, tail4: { r: [0, wave(t, p - .34) * k, 0] } });
  const wings = (a, b = a * .6) => dragon ? { ...both('wing', [0, 0, a]), ...both('tip', [0, 0, b]) } : {};
  clips(s, { moves: ['body'], clips: [
    ['idle', 2.8, t => ({ body: { s: [1 + wave(t) * .012, 1 + wave(t) * .02, 1], t: [0, 0, 0] }, neck: { r: [wave(t, .1) * 2.5, wave(t, .3) * 5, 0] }, head: { r: [wave(t, .2) * 2, wave(t, .35) * 6, wave(t) * 2] }, ...both('mane', [wave(t * 2) * 5, 0, 6 * wave(t)]), ...tail(t, 9), ...wings(wave(t) * 5) })],
    ['walk', dragon ? .95 : .62, t => ({ body: { r: [0, wave(t) * 5, wave(t) * 2.5], t: [0, Math.abs(wave(t)) * .014, 0] }, chest: { r: [0, -wave(t) * 9, 0] }, neck: { r: [0, wave(t) * 5, 0] }, head: { r: [0, wave(t, -.05) * 4, 0] }, ...both('mane', [6 + wave(t * 2) * 7, 0, 0]), ...legs(t), ...tail(t, 14), ...wings(wave(t * 2) * 4 - 6) })],
    ['attack', .7, t => { const a = swing(t), w = wind(t); return { body: { r: [-12 * w - 7 * a, 0, 0], t: [0, .05 * a - .035 * w, .26 * a - .09 * w] }, neck: { r: [22 * w - 14 * a, 0, 0] }, head: { r: [10 * w - 16 * a, 0, 0] }, jaw: { r: [34 * a, 0, 0] }, ...both('mane', [-26 * w + 24 * a, 0, 20 * a]), foreL: { r: [-46 * a, 0, 0] }, foreR: { r: [-46 * a, 0, 0] }, hindL: { r: [32 * a, 0, 0] }, hindR: { r: [32 * a, 0, 0] }, tail1: { r: [22 * a, 0, 0] }, tail2: { r: [14 * a, 0, 0] }, ...wings(36 * w - 34 * a) }; }],
    ['hit', .45, t => { const a = swing(t); return { body: { r: [-9 * a, 8 * a, 7 * a], t: [0, 0, -.09 * a] }, neck: { r: [-14 * a, 16 * a, 0] }, head: { r: [-12 * a, 12 * a, 0] }, jaw: { r: [18 * a, 0, 0] }, ...tail(t, 16 * a), ...wings(22 * a) }; }],
    ['cheer', 1, t => { const j = Math.abs(wave(t)); return { body: { r: [-14 * j, 0, 0], t: [0, .1 * j, 0] }, neck: { r: [-18 * j, 0, 0] }, head: { r: [-14 * j, wave(t) * 10, 0] }, jaw: { r: [24 * j, 0, 0] }, foreL: { r: [-44 * j, 0, 0] }, foreR: { r: [-44 * j, 0, 0] }, ...tail(t * 2, 16), ...wings(34 * j) }; }],
    ['faint', .9, t => { const a = smooth(0, .75, t); return { body: { r: [0, 0, 82 * a], t: [0, -(y - .11) * a, 0] }, neck: { r: [16 * a, 0, 8 * a] }, head: { r: [12 * a, 0, 0] }, jaw: { r: [14 * a, 0, 0] }, foreL: { r: [24 * a, 0, 0] }, foreR: { r: [-14 * a, 0, 0] }, hindL: { r: [-24 * a, 0, 0] }, hindR: { r: [14 * a, 0, 0] }, tail1: { r: [0, 14 * a, 0] }, tail2: { r: [0, 18 * a, 0] }, ...wings(-24 * a) }; }],
  ] });
  return s;
}
export const predator1 = () => lizard('predator-1', 1);
export const predator2 = () => lizard('predator-2', 2);
export const predator3 = () => lizard('predator-3', 3);

/* ---------- guardian: moss, crystal and mountain turtle ---------- */
function turtle(name, tier) {
  const s = new Sculpt(name), rnd = random(20 + tier);
  s.bone('body', 'root', [0, .2, 0]); s.bone('neck', 'body', [0, .22, .28]); s.bone('head', 'neck', [0, .26, .37]);
  s.bone('fore*', 'root', [.23, .19, .2]); s.bone('hind*', 'root', [.23, .19, -.2]); s.bone('tail1', 'body', [0, .15, -.36]);
  const skin = tier === 3 ? '#7b8a94' : '#6f89ab', dark = tier === 3 ? '#56646e' : '#4d6685', H = [0, .3, .47];
  s.blob({ at: [0, .185, 0], r: [.3, .115, .345], color: '#d9bd8d', bone: 'body' });
  s.limb({ a: [0, .2, .22], b: [0, .27, .38], ra: .1, rb: .092, color: skin, bone: 'neck', k: .05 });
  s.blob({ at: H, r: [.14, .118, .135], color: skin, bone: 'head', k: .05 });
  s.blob({ at: add(H, [0, -.03, .062]), r: [.108, .072, .1], color: skin, bone: 'head', k: .05 });
  for (const [bone, x, z] of [['fore*', .25, .21], ['hind*', .25, -.21]]) {
    s.limb({ a: [x * .82, .19, z * .9], b: [x * 1.06, .075, z * 1.1], ra: .098, rb: .09, color: skin, bone, mirror: true, k: .04 });
    s.blob({ at: [x * 1.07, .055, z * 1.12 + .012], r: [.098, .058, .104], color: skin, bone, mirror: true, k: .035 });
    for (const t of [-1, 0, 1]) s.blob({ at: [x * 1.07 + t * .05, .034, z * 1.12 + .1 - Math.abs(t) * .014], r: [.024, .026, .026], color: '#f4e6c8', bone, mirror: true, k: .008 });
  }
  s.limb({ a: [0, .16, -.33], b: [0, .1, -.5], ra: .055, rb: .018, color: skin, bone: 'tail1', k: .04 });
  // Shell: rim, then stones or a mountain
  const shell = { at: [0, .23, -.02], r: [.365, tier === 3 ? .3 : .285, .4] };
  s.dome({ ...shell, flat: .2, color: '#57664c', bone: 'body', k: .02 });
  const moss = '#7f9f41', stones = sprinkle(tier === 3 ? 13 : 17, 3, { ...shell, from: .12, to: 1 });
  for (const [i, q] of stones.entries()) {
    const green = tier === 1 ? i % 3 === 1 : tier === 2 ? i % 3 !== 0 : i % 2;
    const r = (.1 + q.x * .025) * (tier === 3 ? .92 : 1);
    s.blob({ at: add(q.p, mul(q.n, -.018)), r: [r, r * (green ? .72 : .62), r], rot: upright(q.n), color: green ? moss : '#7e828c', bone: 'body', k: green ? .03 : .012 });
  }
  if (tier === 3) for (const [x, y, z, r, h] of [[0, .4, -.06, .2, .5], [.15, .4, -.1, .15, .32], [-.16, .4, -.02, .15, .3], [.03, .38, -.24, .15, .27], [-.05, .38, .12, .12, .2]]) s.limb({ a: [x, y, z], b: [x, y + h, z], ra: r, rb: .008, color: '#767e88', bone: 'body', k: .035 });
  s.bump(p => p[1] > .24 && Math.abs(p[2] + .02) < .43 && p[2] < .34 ? noise(p, tier === 3 && p[1] > .5 ? 13 : 22) * .012 + (tier === 3 && p[1] > .5 ? .016 * Math.abs(noise(p, 9)) : 0) : 0);
  s.paint((p, n, c) => {
    const shellish = !(p[2] > .27 && p[1] < .4 && Math.abs(p[0]) < .16) && p[1] > .215 && Math.hypot(p[0] / .4, (p[2] + .02) / .425) < 1.02 && !(p[2] > .33 && p[1] < .42);
    if (!shellish) {
      if (p[2] > .2 && p[1] > .2 && Math.abs(p[0]) < .16) c = rgb(skin);
      let k = blend(c, dark, .6 * smooth(.2, .9, n[1]) * (p[2] > .3 ? .35 : 1));
      if (noise(p, 40) > .5 && c[2] > c[0]) k = blend(k, dark, .55);
      return c[0] > .5 ? c : k;
    }
    if (tier === 3 && p[1] > .47) {
      const snow = smooth(.62, .7, p[1] + noise(p, 14) * .07) * smooth(-.2, .25, n[1]);
      const k = blend('#5d6670', '#98a1a8', smooth(-.6, .6, noise(p, 20) + n[0] * .5));
      return blend(blend(k, moss, .9 * smooth(.56, .48, p[1]) * smooth(.1, .5, n[1])), '#f7fbff', snow);
    }
    if (c[1] > c[2] * 1.5) return blend(blend('#44602c', '#8fae4b', smooth(-.3, .8, n[1] + noise(p, 30) * .5)), '#c6d57e', .5 * smooth(.45, .9, noise(p, 44) + .25 * n[1]));
    return blend(blend(c, '#a9aeb6', .5 * smooth(.2, .9, n[1])), '#4f545e', smooth(.25, .7, noise(p, 24)) * .6);
  });
  s.paint(cheeks([.092, .275, .565], [.034, .024, .07], '#ff9fa0'));
  smiles(s, { at: add(H, [.082, .012, .108]), w: .03, h: .023, out: x => -.017 * (x + .25) });
  s.add(tube([add(H, [-.05, -.042, .146]), add(H, [-.02, -.06, .16]), add(H, [.02, -.06, .16]), add(H, [.05, -.042, .146])], .0065, { sides: 6, steps: 9 }), { bone: 'head', color: '#2c3444' });
  // Mossy brow
  for (let i = 0; i < 9; i++) { const a = (i / 8 - .5) * 230; s.add(leaf({ width: .7, bend: .9, fold: .3, cols: 2, rows: 4 }), { at: add(H, [sin(a * TAU / 360) * .072, .1, cos(a * TAU / 360) * .05 - .03]), rot: rotXY(22, a), scale: .062, bone: 'head', color: tier === 3 ? '#c9d6d2' : veined('#577d35', '#9fbd57') }); }
  const gem = (x, y, z, r, h, rot) => s.add(crystal(r, h), { at: [x, y, z], rot, bone: 'body', mat: 'crystal', color: (u, t) => blend('#2462b8', '#a5e4ff', t * .8 + (Math.floor(u * 6) % 2) * .2) });
  const cluster = (x, y, z, k, n) => { const rot = upright(norm([x, .25, z])); gem(x, y, z, .034 * k, .16 * k, rot); gem(x + .035 * k, y - .005, z + .015, .025 * k, .11 * k, add(rot, [8, 0, -26])); if (n > 2) gem(x - .03 * k, y - .005, z - .02, .024 * k, .1 * k, add(rot, [-18, 0, 22])); };
  if (tier === 1) { cluster(.25, .42, .06, .85, 3); cluster(-.24, .43, -.12, .95, 3); cluster(.04, .49, -.24, .7, 2); }
  if (tier === 2) {
    cluster(.24, .42, .1, 1.25, 3); cluster(-.25, .43, .05, 1.35, 3); cluster(.12, .47, -.24, 1.2, 3); cluster(-.12, .5, -.17, .9, 2);
    for (const [x, y, z, r] of [[.02, .575, -.02, .12], [.1, .55, .05, .08], [-.07, .56, .03, .085]]) bush(s, { at: [x, y, z], r, bone: 'body', rnd });
    for (const [x, z] of [[.15, .23], [-.13, .24], [-.31, -.12], [.3, -.12], [0, .32], [.2, -.3], [-.2, -.27]]) { const y = .23 + .3 * Math.sqrt(Math.max(0, 1 - (x / .39) ** 2 - ((z + .02) / .425) ** 2)); flower(s, { at: [x, y + .035, z], rot: upright(norm([x, .3, z])), size: .05, bone: 'body', deep: '#ffc2cf' }); }
  }
  if (tier === 3) {
    const water = (u, t) => blend(u > .3 && u < .7 && sin(t * 40 + u * 9) > .2 ? '#ffffff' : '#7fd4f2', '#e9fbff', smooth(.75, 1, t));
    for (const [path, w] of [[[[.05, .62, .02], [.1, .54, .08], [.15, .47, .14], [.2, .4, .22], [.235, .27, .3]], .04], [[[.2, .56, -.03], [.25, .47, .02], [.3, .38, .06], [.37, .26, .08]], .024]])
      s.add(grid(4, 14, (u, t) => add(curve(path, t), [(u - .5) * w * (1 + t) * (path[0][0] > .1 ? .4 : .85), .014, (path[0][0] > .1 ? -(u - .5) * w * 1.8 : -(u - .5) * w) + .012])), { bone: 'body', mat: 'gloss', color: water });
    for (const [x, z, h] of [[-.24, .12, .17], [-.3, -.04, .14], [-.17, .22, .13], [.2, .19, .15], [.29, -.16, .16], [-.23, -.22, .17], [.14, -.31, .15], [-.05, .29, .11], [-.08, -.33, .14], [.26, .1, .11]]) {
      const y = .235 + .3 * Math.sqrt(Math.max(0, 1 - (x / .39) ** 2 - ((z + .02) / .425) ** 2));
      pine(s, { at: [x, y, z], h, bone: 'body' });
    }
    for (const [x, y, z, r] of [[.24, .6, .1, .055], [-.23, .66, -.08, .06], [.1, .72, -.24, .05]]) for (const [dx, k] of [[0, 1], [-1, .68], [1, .72], [1.7, .45]]) s.add(ball([r * k * 1.15, r * k * .72, r * k], 10, 7), { at: [x + dx * r * .95, y - (1 - k) * r * .4, z], bone: 'body', color: '#ffffff' });
    for (let k = 0; k < 2; k++) for (let i = 0; i < 7; i++) { const a = (i / 6 - .5) * 130; s.add(leaf({ width: .42, bend: .5, fold: .3, cols: 2, rows: 6 }), { at: add(H, [sin(a * TAU / 360) * .085, -.07, cos(a * TAU / 360) * .07 + .04 - k * .025]), rot: rotXY(70 - k * 8, a), scale: .15 - k * .02, bone: 'head', color: blend('#f3ecdc', '#cfc3ad', k * .7) }); }
    s.add(tube(Array.from({ length: 12 }, (_, i) => { const a = i / 11 * 9, r = .008 + i / 11 * .034; return [.337 + .002 * i / 11, .12 + cos(a) * r, .24 + sin(a) * r]; }), .0055, { sides: 5, steps: 30 }), { bone: 'fore*', mirror: true, mat: 'glow', color: '#bfe9ff' });
  }
  const legs = (t, k = 22) => ({ foreL: { r: [wave(t) * -k, 0, 0] }, foreR: { r: [wave(t) * k, 0, 0] }, hindL: { r: [wave(t) * k, 0, 0] }, hindR: { r: [wave(t) * -k, 0, 0] } });
  clips(s, { moves: ['body', 'neck'], clips: [
    ['idle', 3.6, t => ({ body: { t: [0, wave(t) * .007, 0], s: [1, 1 + wave(t) * .012, 1] }, neck: { r: [wave(t, .15) * 4, wave(t, .4) * 7, 0], t: [0, 0, wave(t) * .008] }, head: { r: [wave(t, .3) * 3, 0, wave(t, .2) * 4] }, tail1: { r: [0, wave(t * 2) * 14, 0] } })],
    ['walk', 1.5, t => ({ body: { r: [0, wave(t) * 2, wave(t) * 3.5], t: [0, Math.abs(wave(t)) * .012, 0] }, neck: { r: [wave(t * 2) * 4, wave(t) * -4, 0], t: [0, 0, .015 * wave(t * 2)] }, head: { r: [wave(t * 2, .1) * 3, 0, 0] }, ...legs(t), tail1: { r: [0, wave(t) * 16, 0] } })],
    ['eat', 1.6, t => { const d = smooth(0, .3, t) * (1 - smooth(.75, 1, t)); return { neck: { r: [34 * d, 0, 0], t: [0, -.03 * d, .03 * d] }, head: { r: [14 * d + 7 * d * wave(t * 4), 0, 0] }, body: { r: [3 * d, 0, 0] } }; }],
    ['attack', .8, t => { const a = swing(t), w = wind(t); return { body: { r: [-7 * w + 9 * a, 0, 0], t: [0, .035 * a, .2 * a - .07 * w] }, neck: { r: [-8 * w + 6 * a, 0, 0], t: [0, 0, -.1 * w + .07 * a] }, head: { r: [12 * a, 0, 0] }, foreL: { r: [-30 * a, 0, 0] }, foreR: { r: [-30 * a, 0, 0] }, hindL: { r: [24 * a, 0, 0] }, hindR: { r: [24 * a, 0, 0] } }; }],
    ['hit', .5, t => { const a = swing(t); return { body: { t: [0, -.05 * a, -.04 * a], r: [-3 * a, 0, 3 * a], s: [1 + .03 * a, 1 - .06 * a, 1 + .03 * a] }, neck: { t: [0, -.01 * a, -.16 * a], r: [12 * a, 0, 0] }, foreL: { r: [0, 0, 14 * a] }, foreR: { r: [0, 0, -14 * a] }, hindL: { r: [0, 0, 14 * a] }, hindR: { r: [0, 0, -14 * a] } }; }],
    ['cheer', 1.1, t => { const j = Math.abs(wave(t)); return { body: { r: [-9 * j, 0, wave(t) * 5], t: [0, .055 * j, 0] }, neck: { r: [-20 * j, 0, 0] }, head: { r: [-10 * j, 0, wave(t) * 9] }, foreL: { r: [-28 * j, 0, 0] }, foreR: { r: [-28 * j, 0, 0] }, tail1: { r: [0, wave(t * 3) * 26, 0] } }; }],
    ['faint', 1, t => { const a = smooth(0, .7, t); return { body: { t: [0, -.1 * a, 0], r: [0, 0, 5 * a] }, neck: { t: [0, -.04 * a, -.17 * a], r: [18 * a, 0, 0] }, foreL: { r: [-40 * a, 0, 34 * a] }, foreR: { r: [-40 * a, 0, -34 * a] }, hindL: { r: [40 * a, 0, 34 * a] }, hindR: { r: [40 * a, 0, -34 * a] } }; }],
  ] });
  return s;
}
export function bush(s, { at, r, bone, rnd, dark = '#3a6430', light = '#97b84f', cards = 26 }) {
  s.add(ball([r * .82, r * .7, r * .82], 8, 6), { at, bone, color: dark });
  for (let i = 0; i < cards; i++) {
    const y = 1 - (i + .5) / cards * 1.45, a = i * 2.39996, q = Math.sqrt(Math.max(0, 1 - y * y)), n = [sin(a) * q, y, cos(a) * q];
    s.add(leaf({ width: .75, bend: .7, fold: .3, tip: 1.5, cols: 2, rows: 3 }), { at: add(at, mul(n, [r * .72, r * .62, r * .72])), rot: rotXY(-y * 62 + 12 + rnd() * 20, a / TAU * 360), scale: r * .62, bone, color: (u, t) => blend(dark, light, clamp(.35 + y * .4 + t * .35)) });
  }
}
export function pine(s, { at, h, bone, snow = .55 }) {
  s.add(tube([[0, 0, 0], [0, h * .4, 0]], h * .055, { sides: 5, steps: 1 }), { at, bone, color: '#5d4027' });
  for (let i = 0; i < 3; i++) {
    const y = h * (.2 + i * .24), r = h * (.3 - i * .075);
    s.add(grid(10, 2, (u, t) => { const a = -u * TAU, q = r * (1 - t) * (1 + .14 * cos(a * 5) * (1 - t)); return [sin(a) * q, y + t * h * .36 - (1 - t) * h * .03 * cos(a * 5), cos(a) * q]; }, true), { at, bone, color: (u, t) => t > .4 && i > 0 ? blend('#dff0ee', '#ffffff', snow) : blend('#1f5530', '#3f8a45', t + i * .15) });
  }
}
export const guardian1 = () => turtle('guardian-1', 1);
export const guardian2 = () => turtle('guardian-2', 2);
export const guardian3 = () => turtle('guardian-3', 3);

/* ---------- decomposer: mushroom woodlouse, mycelium louse, mycelium lord ---------- */
function louse(name, tier) {
  const s = new Sculpt(name), rnd = random(40 + tier), royal = tier === 3;
  s.bone('body', 'root', [0, .16, -.02]); s.bone('head', 'body', [0, .2, .2]); s.bone('cap', 'body', [0, .3, -.03]);
  s.bone('tail1', 'body', [0, .16, -.18]);
  const z = [.18, .05, -.08, -.21]; z.forEach((q, i) => s.bone('leg' + i + '*', 'body', [.16, .12, q]));
  const skin = '#c79bbb', dark = '#9a6c94';
  s.blob({ at: [0, .2, .2], r: [.215, .175, .2], color: '#d5abc7', bone: 'head' });
  for (const [i, q] of [.1, -.04, -.17, -.29].entries()) s.blob({ at: [0, .19 - i * .008, q], r: [.225 - i * .018, .165 - i * .012, .115], color: skin, bone: i > 2 ? 'tail1' : 'body', k: .012, kw: .1 });
  z.forEach((q, i) => {
    const x = .165 - i * .006, spread = (1.5 - i) * .035;
    s.limb({ a: [x * .8, .12, q], b: [x * 1.28, .075, q + spread], ra: .038, rb: .035, color: '#b98aae', bone: 'leg' + i + '*', mirror: true, k: .02 });
    s.limb({ a: [x * 1.28, .075, q + spread], b: [x * 1.36, .026, q + spread * 1.4], ra: .036, rb: .03, color: '#a97aa0', bone: 'leg' + i + '*', mirror: true, k: .012 });
  });
  // Cap
  const cap = { at: [0, .285, -.05], r: [.355, royal ? .27 : .285, .385], rot: [-9, 0, 0] }, violet = royal ? '#7a3fa6' : '#9a5c92';
  s.dome({ ...cap, flat: .2, color: violet, bone: 'cap', k: .012, kw: .05 });
  const spots = sprinkle(royal ? 8 : 17, 12, { ...cap, from: .1, to: .97 }), inside = p => p[1] > .255 + (p[2] + .05) * .16;
  s.paint((p, n, c) => {
    if (!inside(p) || near(p, cap.at, [.37, .32, .4]) > 1.12) return blend(c, dark, .7 * smooth(.5, -.6, n[1]) * (p[2] > .22 ? .4 : 1));
    if (n[1] < -.25) { const a = Math.atan2(p[0], p[2] + .05); return blend('#f0cfe6', '#a86b9f', smooth(-.2, .9, sin(a * 46))); }
    let k = blend(violet, royal ? '#4e2480' : '#6f3b70', smooth(.55, -.1, n[1]));
    return k;
  });
  for (const q of spots) if (inside(q.p)) patch(s, { at: q.p, r: (royal ? .024 : .042) + q.x * .03, bone: 'cap', color: (u, t) => blend(royal ? '#d9b4ef' : '#f7e3c4', royal ? '#b98ad8' : '#e2c3a4', t ** 3) });
  s.paint(cheeks([.13, .165, .345], [.04, .028, .08], '#f58fae'));
  eyes(s, { at: [.092, .215, .372], r: [.03, .046, .018], yaw: 22, pitch: -2 });
  s.add(tube([[-.024, .16, .394], [0, .149, .398], [.024, .16, .394]], .0055, { sides: 6, steps: 6 }), { bone: 'head', color: '#4d2c4a' });
  for (const k of [1]) s.add(tube([[.05, .33, .33], [.085, .39, .41], [.12, .4, .47]], [.012, .006], { sides: 6, steps: 8 }), { bone: 'head', mirror: !!k, color: dark });
  s.add(ball(.018, 8, 6), { at: [.12, .4, .475], bone: 'head', mirror: true, mat: tier > 1 ? 'glow' : 'gloss', color: tier > 1 ? '#ffe08a' : '#ffeccb' });
  const rise = (x, q) => cap.at[1] + cap.r[1] * Math.sqrt(Math.max(0, 1 - (x / cap.r[0]) ** 2 - ((q + .05) / cap.r[2]) ** 2)) - (q + .05) * -.16;
  if (tier === 2) {
    for (const [x, q, h, r] of [[0, -.06, .19, .115], [.18, -.03, .13, .075], [-.17, .06, .15, .085], [.08, -.24, .12, .07], [-.14, -.2, .1, .065], [.12, .13, .08, .045], [-.27, -.07, .08, .05]]) toadstool(s, { at: [x, rise(x, q) - .015, q], rot: upright(norm([x * .9, .5, q * .7])), h, r, bone: 'cap' });
    for (let i = 0; i < 15; i++) {
      const a = i / 15 * TAU + rnd() * .3, L = .07 + rnd() * .12, x = sin(a) * .345, q = cos(a) * .375 - .05, y = .285 + (q + .05) * .16;
      for (let k = 0; k < 3; k++) s.add(leaf({ width: .55, bend: .5, fold: .3, cols: 2, rows: 4 }), { at: [x * (1 + k * .012), y + .035 - k * L * .4, q * (1 + k * .012)], rot: rotXY(74, a / TAU * 360 + (k - 1) * 34), scale: L * .75, bone: 'cap', color: veined('#47702f', '#9cb952') });
    }
    for (const [x, q] of [[.2, .16], [-.07, .22], [-.25, .16]]) flower(s, { at: [x, rise(x, q) + .015, q], rot: upright(norm([x, .4, q])), size: .05, bone: 'cap', deep: '#ffc2dd' });
  }
  if (royal) {
    const gold = (u, t) => blend('#b87414', '#ffe28a', .5 + .5 * sin(u * 25));
    // Swirls laid on the cap
    for (const [cx, cz, k, dir] of [[.19, .1, 1, 1], [-.19, .08, 1, -1], [.13, -.22, .9, -1], [-.15, -.22, .9, 1]]) s.add(tube(Array.from({ length: 16 }, (_, i) => { const t = i / 15, a = t * 8.4 * dir, r = (.02 + t * .085) * k, x = cx + sin(a) * r, q = cz + cos(a) * r; return [x, rise(x, q) + .004, q]; }), t => .0045 + .006 * t, { sides: 5, steps: 46 }), { bone: 'cap', mat: 'metal', color: gold });
    s.add(tube(Array.from({ length: 41 }, (_, i) => { const a = i / 40 * TAU, x = sin(a) * .352, q = cos(a) * .382 - .05; return [x, .287 + (q + .05) * .158 + .012 * sin(a * 12), q]; }), .013, { sides: 6, steps: 120 }), { bone: 'cap', mat: 'metal', color: gold });
    // Lanterns under the rim
    for (const a of [38, 72, 108, 145]) { const r = a * TAU / 360, x = sin(r) * .33, q = cos(r) * .36 - .05, y = .25 + (q + .05) * .16; s.add(tube([[x, y + .02, q], [x, y - .03, q]], .004, { sides: 4, steps: 1 }), { bone: 'cap', mirror: true, mat: 'metal', color: '#e0a93a' }); s.add(lathe([[0, -.036], [.017, -.02], [.021, -.004], [.012, .012], [0, .026]], 8), { at: [x, y - .05, q], bone: 'cap', mirror: true, mat: 'glow', color: (u, t) => blend('#ffc23c', '#fff6c8', t) }); }
    // Crown
    const C = [0, .545, -.04];
    s.add(tube(Array.from({ length: 25 }, (_, i) => add(C, [sin(i / 24 * TAU) * .12, .008, cos(i / 24 * TAU) * .12])), .016, { sides: 6, steps: 48 }), { bone: 'cap', mat: 'metal', color: '#f2bb3a' });
    s.add(grid(48, 3, (u, t) => { const a = -u * TAU, peak = .5 + .5 * cos(a * 8), h = t * (.05 + .085 * peak ** 1.5), r = .118 + h * .24; return add(C, [sin(a) * r, .012 + h, cos(a) * r]); }, true), { bone: 'cap', mat: 'metal', color: (u, t) => blend('#c9851d', '#ffe796', t) });
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, p = add(C, [sin(a) * .151, .154, cos(a) * .151]); s.add(ball(.014, 8, 6), { at: p, bone: 'cap', mat: 'metal', color: '#ffe08a' }); s.add(crystal(.018, .05, 5), { at: add(C, [sin(a) * .134, .035, cos(a) * .134]), rot: upright(norm([sin(a), .3, cos(a)])), scale: .8, bone: 'cap', mat: 'crystal', color: i % 2 ? '#57c7ff' : '#b45cff' }); }
    // Fur collar and brooch
    for (let i = 0; i < 17; i++) { const a = (i / 16 - .5) * 210, r = a * TAU / 360; s.add(leaf({ width: .7, bend: .6, fold: .3, cols: 2, rows: 4 }), { at: [sin(r) * .19, .1 + (1 - cos(r)) * .05, .2 + cos(r) * .175], rot: rotXY(48 + (i % 2) * 20, a), scale: .1, bone: 'head', color: blend('#fff7ea', '#e5cfd8', i % 2 * .7) }); }
    s.add(crystal(.032, .075, 6), { at: [0, .035, .405], bone: 'head', mat: 'crystal', color: '#a64dff' });
    s.add(tube(Array.from({ length: 13 }, (_, i) => [sin(i / 12 * TAU) * .036, .075 + cos(i / 12 * TAU) * .046, .405]), .007, { sides: 5, steps: 24 }), { bone: 'head', mat: 'metal', color: '#f2bb3a' });
  }
  const legs = (t, k) => Object.fromEntries(z.flatMap((_, i) => [['leg' + i + 'L', { r: [wave(t, i * .25) * k, 0, 0] }], ['leg' + i + 'R', { r: [wave(t, i * .25 + .5) * k, 0, 0] }]]));
  clips(s, { moves: ['body', 'cap', 'head'], clips: [
    ['idle', 3, t => ({ body: { t: [0, wave(t) * .005, 0] }, cap: { s: [1 + wave(t) * .012, 1 + wave(t, .1) * .025, 1 + wave(t) * .012], r: [wave(t, .2) * 1.6, 0, wave(t) * 1.6] }, head: { r: [wave(t, .3) * 4, wave(t, .55) * 9, 0] } })],
    ['walk', .8, t => ({ body: { t: [0, Math.abs(wave(t * 2)) * .008, 0], r: [0, wave(t) * 2.5, wave(t) * 1.5] }, cap: { r: [wave(t * 2) * 2, 0, wave(t) * 2.5] }, head: { r: [0, wave(t, .2) * 5, 0] }, tail1: { r: [0, wave(t, .3) * 7, 0] }, ...legs(t, 34) })],
    ['eat', 1.4, t => { const d = smooth(0, .25, t) * (1 - smooth(.8, 1, t)); return { head: { r: [16 * d + 7 * d * wave(t * 5), 0, 0], t: [0, -.02 * d, .02 * d] }, body: { r: [4 * d, 0, 0] } }; }],
    ['sleep', 4, t => ({ body: { t: [0, -.045, 0], s: [1.03, .96 + wave(t) * .02, 1.03] }, cap: { t: [0, -.03, .02], r: [6, 0, 0] }, head: { r: [14, 0, 0], t: [0, -.03, -.05] } })],
    ['cheer', 1, t => { const j = Math.abs(wave(t)); return { body: { t: [0, .09 * j, 0], r: [-8 * j, 0, wave(t) * 5] }, cap: { t: [0, .04 * j, 0], s: [1 + .04 * j, 1 + .08 * j, 1 + .04 * j] }, head: { r: [-14 * j, 0, 0] }, ...legs(t * 2, 26) }; }],
  ] });
  return s;
}
export const decomposer1 = () => louse('decomposer-1', 1);
export const decomposer2 = () => louse('decomposer-2', 2);
export const decomposer3 = () => louse('decomposer-3', 3);
void mix; void rgb;
