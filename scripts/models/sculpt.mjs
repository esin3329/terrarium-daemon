// A small modelling kit: blend soft shapes like clay, add crisp leaves, horns and crystals,
// attach everything to bones, then write a standard .glb that any glTF tool can open.

/* ---------- vectors ---------- */
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => typeof s === 'number' ? [a[0] * s, a[1] * s, a[2] * s] : [a[0] * s[0], a[1] * s[1], a[2] * s[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const norm = a => mul(a, 1 / (len(a) || 1));
export const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const RAD = Math.PI / 180;

/** Column vectors of an XYZ rotation given in degrees. */
export function basis([x = 0, y = 0, z = 0] = []) {
  const [a, b, c] = [x * RAD, y * RAD, z * RAD];
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  return [[cb * cc, ca * sc + sa * sb * cc, sa * sc - ca * sb * cc],
    [-cb * sc, ca * cc - sa * sb * sc, sa * cc + ca * sb * sc], [sb, -sa * cb, ca * cb]];
}
const turn = (m, p) => add(add(mul(m[0], p[0]), mul(m[1], p[1])), mul(m[2], p[2]));
const unturn = (m, p) => [dot(m[0], p), dot(m[1], p), dot(m[2], p)];
export const rotate = (p, rot) => turn(basis(rot), p);

/* ---------- color and noise ---------- */
const colors = new Map();
/** sRGB hex to linear RGB. */
export function rgb(hex) {
  if (Array.isArray(hex)) return hex;
  if (!colors.has(hex)) {
    const full = hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex;
    colors.set(hex, [1, 3, 5].map(i => {
      const c = parseInt(full.slice(i, i + 2), 16) / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    }));
  }
  return colors.get(hex);
}
export const blend = (a, b, t) => mix(rgb(a), rgb(b), clamp(t));
export function random(seed = 1) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
/** Value noise in -1..1. */
export function noise(p, f = 1) {
  const q = mul(p, f), i = q.map(Math.floor), t = q.map((x, k) => { const u = x - i[k]; return u * u * (3 - 2 * u); });
  let sum = 0;
  for (let n = 0; n < 8; n++) {
    const o = [n & 1, n >> 1 & 1, n >> 2];
    sum += hash(i[0] + o[0], i[1] + o[1], i[2] + o[2]) * o.reduce((w, k, a) => w * (k ? t[a] : 1 - t[a]), 1);
  }
  return sum * 2 - 1;
}

/* ---------- crisp surfaces: { pos, nor, idx, uv } ---------- */
export function grid(cols, rows, at, wrap = false) {
  const g = { pos: [], uv: [], idx: [] };
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    g.pos.push(at(i / cols, j / rows)); g.uv.push([i / cols, j / rows]);
    if (i < cols && j < rows) { const n = j * (cols + 1) + i; g.idx.push(n, n + 1, n + cols + 1, n + 1, n + cols + 2, n + cols + 1); }
  }
  return normals(g, wrap ? cols : 0);
}
export function normals(g, seam = 0) {
  const nor = g.pos.map(() => [0, 0, 0]);
  for (let i = 0; i < g.idx.length; i += 3) {
    const [a, b, c] = [g.idx[i], g.idx[i + 1], g.idx[i + 2]];
    const n = cross(sub(g.pos[b], g.pos[a]), sub(g.pos[c], g.pos[a]));
    for (const k of [a, b, c]) nor[k] = add(nor[k], n);
  }
  if (seam) for (let i = 0; i < nor.length; i += seam + 1) nor[i] = nor[i + seam] = add(nor[i], nor[i + seam]);
  g.nor = nor.map(norm);
  return g;
}
/** One flat normal per face, for crystals and stones. */
export function faceted(g) {
  const pos = g.idx.map(i => g.pos[i]), uv = g.idx.map(i => g.uv?.[i] ?? [0, 0]);
  return normals({ pos, uv, idx: pos.map((_, i) => i) });
}
export function curve(points, t) {
  const n = points.length - 1, i = Math.min(n - 1, Math.floor(clamp(t) * n)), u = clamp(t) * n - i;
  const p = k => k < 0 ? sub(mul(points[0], 2), points[1]) : k > n ? sub(mul(points[n], 2), points[n - 1]) : points[k];
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
  return a.map((_, k) => .5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u ** 3));
}
/** A tapering tube through points. radius is a number, a list or f(t). */
export function tube(points, radius, { sides = 8, steps = points.length * 4, flat = 1 } = {}) {
  const r = typeof radius === 'function' ? radius : Array.isArray(radius)
    ? t => { const x = t * (radius.length - 1), i = Math.min(radius.length - 2, Math.floor(x)); return radius[i] + (radius[i + 1] - radius[i]) * (x - i); } : () => radius;
  let side = null;
  const rings = Array.from({ length: steps + 1 }, (_, j) => {
    const t = j / steps, c = curve(points, t), d = norm(sub(curve(points, Math.min(1, t + .01)), curve(points, Math.max(0, t - .01))));
    side = norm(side ? sub(side, mul(d, dot(side, d))) : cross(d, Math.abs(d[1]) > .9 ? [0, 0, 1] : [0, 1, 0]));
    return { c, u: side, w: cross(d, side), r: r(t) };
  });
  return grid(sides, steps, (u, t) => {
    const k = rings[Math.round(t * steps)], a = u * Math.PI * 2;
    return add(k.c, add(mul(k.u, Math.cos(a) * k.r), mul(k.w, -Math.sin(a) * k.r * flat)));
  }, true);
}
export const lathe = (profile, sides = 16) => grid(sides, profile.length - 1, (u, t) => {
  const [r, y] = profile[Math.round(t * (profile.length - 1))], a = -u * Math.PI * 2;
  return [Math.sin(a) * r, y, Math.cos(a) * r];
}, true);
export const ball = (r = 1, w = 12, h = 8) => grid(w, h, (u, t) => {
  const a = -u * Math.PI * 2, b = t * Math.PI, q = typeof r === 'number' ? [r, r, r] : r;
  return [Math.sin(a) * Math.sin(b) * q[0], -Math.cos(b) * q[1], Math.cos(a) * Math.sin(b) * q[2]];
}, true);
/** A leaf or petal growing along +z from the origin, facing up. */
export function leaf({ length = 1, width = .4, bend = .5, fold = .25, tip = 1.4, base = .7, ripple = 0, cols = 4, rows = 8 } = {}) {
  return grid(cols, rows, (u, t) => {
    const s = u * 2 - 1, w = width / 2 * Math.sin(Math.PI * t ** base) ** (1 / tip) * (t > .985 ? .15 : 1), a = bend * t;
    const along = bend ? Math.sin(a) / bend : t, up = bend ? (Math.cos(a) - 1) / bend : 0;
    return [-s * w, up * length + Math.abs(s) * w * fold + ripple * Math.sin(t * 16) * Math.abs(s) * w, along * length];
  });
}
export const crystal = (r, h, sides = 6) => faceted(lathe([[0, 0], [r * .8, .02 * h], [r, h * .62], [0, h]], sides));

/* ---------- soft shapes (signed distance) ---------- */
function ellipsoid({ at, r, rot }) {
  const m = basis(rot), q = typeof r === 'number' ? [r, r, r] : r;
  return { c: at, reach: Math.max(...q), f(p) {
    const l = unturn(m, sub(p, at)), a = Math.hypot(l[0] / q[0], l[1] / q[1], l[2] / q[2]);
    const b = Math.hypot(l[0] / q[0] ** 2, l[1] / q[1] ** 2, l[2] / q[2] ** 2);
    return b < 1e-9 ? -Math.min(...q) : a * (a - 1) / b;
  } };
}
/** A dome: an ellipsoid whose lower half is squashed to `flat`. */
function dome({ at, r, rot, flat = .25 }) {
  const m = basis(rot), top = ellipsoid({ at: [0, 0, 0], r }), low = ellipsoid({ at: [0, 0, 0], r: [r[0], r[1] * flat, r[2]] });
  return { c: at, reach: Math.max(...r), f(p) { const l = unturn(m, sub(p, at)); return (l[1] > 0 ? top : low).f(l); } };
}
function cone({ a, b, ra, rb = ra }) {
  const ba = sub(b, a), l2 = dot(ba, ba), rr = ra - rb, a2 = l2 - rr * rr, il2 = 1 / l2;
  return { c: mix(a, b, .5), reach: Math.sqrt(l2) / 2 + Math.max(ra, rb), f(p) {
    const pa = sub(p, a), y = dot(pa, ba), z = y - l2, q = sub(mul(pa, l2), mul(ba, y)), x2 = dot(q, q), y2 = y * y * l2, z2 = z * z * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
    if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
    return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
  } };
}
const flip = p => [-p[0], p[1], p[2]];

export class Sculpt {
  constructor(name) { Object.assign(this, { name, parts: [], bones: [], extra: [], clips: [], paints: [], bumps: [] }); this.bone('root', null, [0, 0, 0]); }
  bone(name, parent, at) {
    if (name.includes('*')) return ['L', 'R'].forEach((s, i) => this.bone(name.replace('*', s), parent?.replace('*', s), i ? flip(at) : at));
    this.bones.push({ name, parent: parent == null ? -1 : this.id(parent), at });
  }
  id(name) { const i = this.bones.findIndex(b => b.name === name); if (i < 0) throw new Error(this.name + ': no bone ' + name); return i; }

  /** Soft shapes. `k` is how far a shape melts into the ones before it. Mirrored shapes use * for the L/R bone. */
  shape(kind, o) {
    const put = q => this.parts.push({ ...kind(q), color: rgb(q.color ?? '#ccc'), bone: this.id(q.bone ?? 'root'), k: q.k ?? .05, kw: q.kw ?? Math.max(.08, q.k ?? 0), carve: q.carve });
    put({ ...o, bone: o.bone?.replace('*', 'L') });
    if (o.mirror) put({ ...o, bone: o.bone?.replace('*', 'R'), at: o.at && flip(o.at), a: o.a && flip(o.a), b: o.b && flip(o.b),
      rot: o.rot && [o.rot[0], -(o.rot[1] ?? 0), -(o.rot[2] ?? 0)] });
    return this;
  }
  blob(o) { return this.shape(ellipsoid, o); }
  dome(o) { return this.shape(dome, o); }
  limb(o) { return this.shape(cone, o); }
  chain(points, radii, o) {
    for (let i = 0; i + 1 < points.length; i++) this.limb({ ...o, a: points[i], b: points[i + 1], ra: radii[i], rb: radii[i + 1], bone: Array.isArray(o.bone) ? o.bone[Math.min(i, o.bone.length - 1)] : o.bone });
    return this;
  }
  paint(f) { this.paints.push(f); return this; }
  bump(f) { this.bumps.push(f); return this; }

  distance(p, info) {
    let d = 1e9, color = info && [0, 0, 0], w = info && new Float64Array(this.bones.length);
    for (const s of this.parts) {
      const { k, kw } = s;
      const near = Math.hypot(p[0] - s.c[0], p[1] - s.c[1], p[2] - s.c[2]) - s.reach;
      if (!s.carve && near > d + Math.max(k, kw) + .02) continue;
      if (s.carve && near > k + .02) continue;
      let e = s.f(p);
      if (s.carve) {
        e = -e;
        const h = clamp(.5 + .5 * (e - d) / k);
        if (info) color = mix(color, s.color, smooth(.35, .75, h));
        d = d + (e - d) * h + k * h * (1 - h);
        continue;
      }
      if (info) {
        const hc = d > 1e8 ? 1 : clamp(.5 + .5 * (d - e) / Math.max(.012, k * .55)), hw = d > 1e8 ? 1 : clamp(.5 + .5 * (d - e) / kw);
        color = mix(color, s.color, hc);
        for (let i = 0; i < w.length; i++) w[i] *= 1 - hw;
        w[s.bone] += hw;
      }
      if (d > 1e8) d = e;
      else { const h = clamp(.5 + .5 * (d - e) / k); d = d + (e - d) * h - k * h * (1 - h); }
    }
    for (const f of this.bumps) if (d < .2) d += f(p);
    if (info) Object.assign(info, { color, w });
    return d;
  }
  normal(p, e = .004) {
    const f = q => this.distance(q);
    return norm([0, 1, 2].map(i => { const a = [...p], b = [...p]; a[i] += e; b[i] -= e; return f(a) - f(b); }));
  }
  occlusion(p, n) {
    let sum = 0;
    for (const [i, h] of [.03, .07, .13, .22].entries()) sum += Math.max(0, h - this.distance(add(p, mul(n, h)))) / h * [.3, .3, .25, .15][i];
    return 1 - sum;
  }
  /** Surface nets, then every vertex is pulled onto the exact surface. */
  mesh(h) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const s of this.parts) if (!s.carve) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], s.c[i] - s.reach - .06); hi[i] = Math.max(hi[i], s.c[i] + s.reach + .06); }
    const n = lo.map((a, i) => Math.ceil((hi[i] - a) / h) + 2), id = (x, y, z) => x + n[0] * (y + n[1] * z);
    const field = new Float32Array(n[0] * n[1] * n[2]), cell = new Int32Array(field.length).fill(-1);
    for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) field[id(x, y, z)] = this.distance([lo[0] + x * h, lo[1] + y * h, lo[2] + z * h]);
    const pos = [], idx = [];
    for (let z = 0; z < n[2] - 1; z++) for (let y = 0; y < n[1] - 1; y++) for (let x = 0; x < n[0] - 1; x++) {
      let count = 0; const c = [0, 0, 0];
      for (let a = 0; a < 8; a++) for (const axis of [1, 2, 4]) {
        if (a & axis) continue;
        const b = a | axis, pa = [a & 1, a >> 1 & 1, a >> 2], pb = [b & 1, b >> 1 & 1, b >> 2];
        const da = field[id(x + pa[0], y + pa[1], z + pa[2])], db = field[id(x + pb[0], y + pb[1], z + pb[2])];
        if (da < 0 === db < 0) continue;
        const t = da / (da - db);
        for (let i = 0; i < 3; i++) c[i] += pa[i] + (pb[i] - pa[i]) * t;
        count++;
      }
      if (count) { cell[id(x, y, z)] = pos.length; pos.push([lo[0] + (x + c[0] / count) * h, lo[1] + (y + c[1] / count) * h, lo[2] + (z + c[2] / count) * h]); }
    }
    const step = [1, n[0], n[0] * n[1]];
    for (let z = 1; z < n[2] - 1; z++) for (let y = 1; y < n[1] - 1; y++) for (let x = 1; x < n[0] - 1; x++) for (let a = 0; a < 3; a++) {
      const i = id(x, y, z), inside = field[i] < 0;
      if (inside === field[i + step[a]] < 0) continue;
      const u = step[(a + 1) % 3], v = step[(a + 2) % 3], q = [cell[i - u - v], cell[i - v], cell[i], cell[i - u]];
      if (q.includes(-1)) continue;
      const o = inside ? q : [q[3], q[2], q[1], q[0]];
      idx.push(o[0], o[1], o[2], o[0], o[2], o[3]);
    }
    const out = { pos: [], nor: [], col: [], joints: [], weights: [], idx };
    for (let p of pos) {
      for (let i = 0; i < 3; i++) p = sub(p, mul(this.normal(p), clamp(this.distance(p), -h, h)));
      const nor = this.normal(p), info = {};
      this.distance(p, info);
      let color = info.color;
      for (const f of this.paints) color = rgb(f(p, nor, color) ?? color);
      const shade = .42 + .58 * this.occlusion(p, nor);
      out.pos.push(p); out.nor.push(nor); out.col.push(mul(color, shade));
      this.skin(out, info.w);
    }
    return out;
  }
  skin(out, w) {
    const top = [...w].map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, 4), sum = top.reduce((s, [x]) => s + x, 0) || 1;
    const q = top.map(([x]) => Math.round(x / sum * 255));
    q[0] += 255 - q.reduce((a, b) => a + b, 0);
    out.joints.push(Array.from({ length: 4 }, (_, i) => q[i] ? top[i][1] : 0)); out.weights.push(Array.from({ length: 4 }, (_, i) => q[i] ?? 0));
  }

  /** Crisp surfaces. color is a hex or f(u, v, point). mat is skin, gloss, crystal or glow. */
  add(g, { mat = 'skin', bone = 'root', at = [0, 0, 0], rot, scale = 1, color = '#fff', mirror, bones } = {}) {
    const m = basis(rot), s = typeof scale === 'number' ? [scale, scale, scale] : scale;
    const place = (side, name) => {
      const w = new Float64Array(this.bones.length);
      const e = { mat, pos: [], nor: [], col: [], joints: [], weights: [], idx: side ? g.idx.flatMap((_, i) => i % 3 ? [] : [g.idx[i], g.idx[i + 2], g.idx[i + 1]]) : [...g.idx] };
      g.pos.forEach((p, i) => {
        let q = add(turn(m, mul(p, s)), at), n = norm(turn(m, norm([g.nor[i][0] / s[0], g.nor[i][1] / s[1], g.nor[i][2] / s[2]])));
        const c = typeof color === 'function' ? color(...(g.uv?.[i] ?? [0, 0]), q) : color;
        if (side) { q = flip(q); n = flip(n); }
        e.pos.push(q); e.nor.push(n); e.col.push(rgb(c));
        w.fill(0);
        if (bones) for (const [b, x] of bones(...g.uv[i])) w[this.id(b.replace('*', side ? 'R' : 'L'))] += x;
        else w[this.id(name)] = 1;
        this.skin(e, w);
      });
      this.extra.push(e);
    };
    place(false, bone.replace('*', 'L'));
    if (mirror) place(true, bone.replace('*', 'R'));
    return this;
  }
  /** pose(t) with t in 0..1 returns { bone: { r: degrees, t: offset, s: scale } }. */
  clip(name, seconds, pose, frames = Math.max(8, Math.round(seconds * 14))) { this.clips.push({ name, seconds, pose, frames }); return this; }
  build(h) {
    const groups = new Map();
    for (const e of [...(this.parts.length ? [{ mat: 'skin', ...this.mesh(h) }] : []), ...this.extra]) {
      if (!groups.has(e.mat)) groups.set(e.mat, { pos: [], nor: [], col: [], joints: [], weights: [], idx: [] });
      const g = groups.get(e.mat), n = g.pos.length;
      for (const key of ['pos', 'nor', 'col', 'joints', 'weights']) for (const x of e[key]) g[key].push(x);
      for (const i of e.idx) g.idx.push(i + n);
    }
    return groups;
  }
}

/* ---------- glTF ---------- */
const MATERIALS = {
  skin: { pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: .72 }, doubleSided: true },
  gloss: { pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: .16 }, doubleSided: true },
  metal: { pbrMetallicRoughness: { metallicFactor: .85, roughnessFactor: .3 }, doubleSided: true },
  crystal: { pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: .12 }, emissiveFactor: [.02, .07, .16], doubleSided: true },
  glow: { pbrMetallicRoughness: {}, extensions: { KHR_materials_unlit: {} }, doubleSided: true },
};
function quat([x = 0, y = 0, z = 0] = []) {
  const [a, b, c] = [x, y, z].map(d => d * RAD / 2), [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  return [sa * cb * cc + ca * sb * sc, ca * sb * cc - sa * cb * sc, ca * cb * sc + sa * sb * cc, ca * cb * cc - sa * sb * sc];
}
/** One file may hold several models: a skinned creature, or a set of named scenery pieces. */
export function glb(items, extras) {
  const doc = { asset: { version: '2.0', generator: 'terrarium-daemon scripts/models' }, extensionsUsed: ['KHR_mesh_quantization', 'KHR_materials_unlit'],
    extensionsRequired: ['KHR_mesh_quantization'], scene: 0, scenes: [{ nodes: [], extras }], nodes: [], meshes: [], materials: [], skins: [], animations: [], accessors: [], bufferViews: [], buffers: [{}] };
  const chunks = []; let size = 0;
  function put(array, type, n, o = {}, target) {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength), pad = (4 - bytes.length % 4) % 4, { stride, ...rest } = o;
    doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, ...(target && { target }), ...(stride && { byteStride: stride }) });
    chunks.push(bytes, Buffer.alloc(pad)); size += bytes.length + pad;
    const kinds = new Map([[Float32Array, 5126], [Int8Array, 5120], [Uint8Array, 5121], [Uint16Array, 5123]]);
    return doc.accessors.push({ bufferView: doc.bufferViews.length - 1, componentType: kinds.get(array.constructor), count: n, type, ...rest }) - 1;
  }
  const used = new Map();
  const material = name => { if (!used.has(name)) used.set(name, doc.materials.push({ name, ...MATERIALS[name] }) - 1); return used.get(name); };
  let triangles = 0;
  for (const { sculpt, h } of items) {
    const groups = sculpt.build(h), skinned = sculpt.clips.length > 0, primitives = [];
    for (const [mat, g] of groups) {
      const n = g.pos.length, flat = g.pos.flat();
      if (n > 65535) throw new Error(sculpt.name + ' is too dense');
      triangles += g.idx.length / 3;
      const min = [0, 1, 2].map(i => g.pos.reduce((m, p) => Math.min(m, p[i]), 1e9)), max = [0, 1, 2].map(i => g.pos.reduce((m, p) => Math.max(m, p[i]), -1e9));
      const attributes = {
        POSITION: put(new Float32Array(flat), 'VEC3', n, { min: min.map(Math.fround), max: max.map(Math.fround) }, 34962),
        NORMAL: put(new Int8Array(g.nor.flatMap(x => [...x.map(c => Math.round(clamp(c, -1, 1) * 127)), 0])), 'VEC3', n, { normalized: true, stride: 4 }, 34962),
        COLOR_0: put(new Uint16Array(g.col.flatMap(x => [...x.map(c => Math.round(clamp(c) * 65535)), 65535])), 'VEC4', n, { normalized: true }, 34962),
      };
      if (skinned) {
        attributes.JOINTS_0 = put(new Uint8Array(g.joints.flat()), 'VEC4', n, {}, 34962);
        attributes.WEIGHTS_0 = put(new Uint8Array(g.weights.flat()), 'VEC4', n, { normalized: true }, 34962);
      }
      primitives.push({ attributes, indices: put(new Uint16Array(g.idx), 'SCALAR', g.idx.length, {}, 34963), material: material(mat) });
    }
    const mesh = doc.meshes.push({ name: sculpt.name, primitives }) - 1;
    if (!skinned) { doc.scenes[0].nodes.push(doc.nodes.push({ name: sculpt.name, mesh }) - 1); continue; }
    const base = doc.nodes.length;
    sculpt.bones.forEach((b, i) => {
      const children = sculpt.bones.flatMap((c, j) => c.parent === i ? [base + j] : []);
      doc.nodes.push({ name: b.name, translation: b.parent < 0 ? b.at : sub(b.at, sculpt.bones[b.parent].at), ...(children.length && { children }) });
    });
    const bind = new Float32Array(sculpt.bones.flatMap(b => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.at[0], -b.at[1], -b.at[2], 1]));
    const skin = doc.skins.push({ joints: sculpt.bones.map((_, i) => base + i), skeleton: base, inverseBindMatrices: put(bind, 'MAT4', sculpt.bones.length) }) - 1;
    doc.scenes[0].nodes.push(base, doc.nodes.push({ name: sculpt.name, mesh, skin }) - 1);
    for (const { name, seconds, pose, frames } of sculpt.clips) {
      const times = Array.from({ length: frames + 1 }, (_, i) => i / frames), poses = times.map(pose);
      const input = put(new Float32Array(times.map(t => t * seconds)), 'SCALAR', frames + 1, { min: [0], max: [Math.fround(seconds)] });
      const anim = { name, samplers: [], channels: [] };
      for (const bone of Object.keys(poses[0])) for (const [key, path] of [['r', 'rotation'], ['t', 'translation'], ['s', 'scale']]) {
        if (!poses[0][bone][key]) continue;
        const i = sculpt.id(bone), rest = doc.nodes[base + i].translation;
        const data = poses.flatMap(p => key === 'r' ? quat(p[bone].r) : key === 't' ? add(rest, p[bone].t) : p[bone].s);
        anim.channels.push({ sampler: anim.samplers.push({ input, output: put(new Float32Array(data), key === 'r' ? 'VEC4' : 'VEC3', frames + 1) }) - 1, target: { node: base + i, path } });
      }
      doc.animations.push(anim);
    }
  }
  for (const key of ['skins', 'animations']) if (!doc[key].length) delete doc[key];
  doc.buffers[0].byteLength = size;
  const text = Buffer.from(JSON.stringify(doc)), json = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)]), bin = Buffer.concat(chunks);
  const head = (n, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.writeUInt32LE(type, 4); return b; };
  const top = Buffer.alloc(12); top.writeUInt32LE(0x46546c67, 0); top.writeUInt32LE(2, 4); top.writeUInt32LE(28 + json.length + bin.length, 8);
  return { data: Buffer.concat([top, head(json.length, 0x4e4f534a), json, head(bin.length, 0x004e4942), bin]), triangles };
}
