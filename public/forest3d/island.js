// One terrarium: ground with the 6x4 board, the soil under it, and the landscape behind it.
import * as THREE from '../vendor/three.js';
import { mergeGeometries } from '../vendor/three.js';
import { V, grain, lite, noise, random, scatter, sheet, smooth, taper, time } from './kit.js';

export const COLS = 6, ROWS = 4;
const PITCH = [1.1, 1.04], HALF = [4, 3.2], MID = -.86, ROUND = 1.1, DEEP = -2.15;
/** Centre of a cell. `side` -1 mirrors the columns so the front line faces +x. */
export const cellAt = (col, row, side = 1) => [(col - (COLS - 1) / 2) * PITCH[0] * side, (row - (ROWS - 1) / 2) * PITCH[1]];

const looks = {
  'moss-cave': { grass: ['#4c6b34', '#7f9c48', '#a9bb5e'], soil: ['#4a3226', '#6d4a34', '#4b3a38', '#77706c'], leaf: '#ffffff', pool: { x: -1.35, z: -2.75, r: 1.02 }, water: '#2f8f8c', trail: '#8a7a4e', petals: ['#ffffff', '#d9b8f5', '#ffc6da', '#fff0b0'] },
  'amber-marsh': { grass: ['#5d5a2c', '#96873f', '#c7a852'], soil: ['#4d3020', '#7a4d2b', '#5a3a2a', '#86684c'], leaf: '#f0b04c', pool: { x: -1.7, z: -2.7, r: 1.62 }, water: '#a8752a', trail: '#8a6236', petals: ['#ffd27a', '#ffb38a', '#fff2cf', '#ff9f6b'] },
  'titan-grove': { grass: ['#2f5745', '#578461', '#94b57a'], soil: ['#35302e', '#55483f', '#403b42', '#6c7076'], leaf: '#cfe6b8', pool: { x: -2.75, z: -2.35, r: .7 }, water: '#3a86a8', trail: '#7d7a58', petals: ['#c9e6ff', '#ffffff', '#ffe9a0', '#bfb4ff'] },
};
const WATER = -.1;

/** Walk around the rounded footprint; s = 0.5 is the middle of the front. */
function rim(s) {
  const [a, b] = [HALF[0] - ROUND, HALF[1] - ROUND], sides = [2 * a, Math.PI / 2 * ROUND, 2 * b, Math.PI / 2 * ROUND, 2 * a, Math.PI / 2 * ROUND, 2 * b, Math.PI / 2 * ROUND];
  let d = ((s % 1 + 1) % 1) * sides.reduce((x, y) => x + y) - a, k = 0; // starts at the middle of the back
  if (d < 0) d += sides.reduce((x, y) => x + y);
  d -= 0; let i = 1; while (d > sides[i]) { d -= sides[i]; i = (i + 1) % 8; if (++k > 9) break; }
  const corner = [[a, -b], [a, b], [-a, b], [-a, -b]], q = i >> 1, turn = -Math.PI / 2 + q * Math.PI / 2;
  if (i % 2) { const w = turn + d / ROUND, c = corner[q]; return { x: c[0] + Math.cos(w) * ROUND, z: MID + c[1] + Math.sin(w) * ROUND, nx: Math.cos(w), nz: Math.sin(w) }; }
  const w = turn, c = corner[(q + 3) % 4], nx = Math.cos(w), nz = Math.sin(w);
  return { x: c[0] + nx * ROUND - nz * d, z: MID + c[1] + nz * ROUND + nx * d, nx, nz };
}
export const outline = (n, out = 0) => Array.from({ length: n }, (_, i) => { const p = rim(i / n); return [p.x + p.nx * out, p.z + p.nz * out]; });
const FRONT = MID + HALF[1];

const caves = [{ x: 0, y: -1.28, w: 1.5, h: .6, d: 1.35 }, { x: -2.6, y: -1.55, w: .48, h: .34, d: .6 }, { x: 2.55, y: -1.45, w: .5, h: .36, d: .6 }];
function hollow(p, y) {
  if (p.nz < .6) return 0;
  let depth = 0;
  for (const c of caves) {
    const v = (y - c.y) / c.h, d = ((p.x - c.x) / c.w) ** 2 + (v < 0 ? v ** 6 : v ** 2);
    depth = Math.max(depth, c.d * smooth(0, .4, 1 - d));
  }
  return depth * smooth(.6, .95, p.nz);
}
export const cave = { y: caves[0].y - caves[0].h * .93, z: [FRONT - 1.0, FRONT - .3], x: .85 };

export function createIsland(kit, biome) {
  const look = looks[biome] ?? looks['moss-cave'], { pool } = look, rnd = random(11), between = (a, b) => a + (b - a) * rnd();
  const group = new THREE.Group(), grow = { bloom: { value: 0 }, lush: { value: 0 } }, C = hex => new THREE.Color(hex);
  const poolAt = (x, z) => Math.hypot(x - pool.x, (z - pool.z) * 1.25) / pool.r;

  function height(x, z) {
    const back = smooth(-1.9, -3.4, z), board = smooth(4.1, 3.2, Math.abs(x)) * smooth(2.5, 1.9, Math.abs(z));
    let y = noise(x * .8 + 3, z * .8) * (.12 - board * .075) + back * (.3 + noise(x * .7, 9) * .16) + (biome === 'titan-grove' ? back * .16 : 0);
    y += .16 * smooth(3.1, 4, Math.abs(x)) * smooth(1.6, -.6, z);
    const d = poolAt(x, z);
    return y - (y + .5) * smooth(1.12, .62, d);
  }
  const place = (x, z, dy = 0) => V(x, height(x, z) + dy, z);
  const inside = (x, z, edge = .25) => {
    const dx = Math.max(0, Math.abs(x) - (HALF[0] - ROUND)), dz = Math.max(0, Math.abs(z - MID) - (HALF[1] - ROUND));
    return Math.hypot(dx, dz) < ROUND - edge;
  };
  const onBoard = (x, z, pad = 0) => Math.abs(x) < PITCH[0] * 3 + pad && Math.abs(z) < PITCH[1] * 2 + pad;
  const free = (test, tries = 60) => { for (let i = 0; i < tries; i++) { const x = between(-HALF[0], HALF[0]), z = between(MID - HALF[1], FRONT); if (inside(x, z) && poolAt(x, z) > 1.15 && test(x, z)) return [x, z]; } return null; };

  /* ---------- ground and soil ---------- */
  const tex = grain(), [g0, g1, g2] = look.grass.map(C), trail = C(look.trail), wet = C(look.soil[1]);
  const ground = new THREE.Mesh(sheet(150, 46, (u, t) => {
    const p = rim(u), k = 1 - t, x = p.x * k, z = MID + (p.z - MID) * k, y = height(x, z);
    const n = noise(x * 1.7, z * 1.7) * .6 + noise(x * 4.3, z * 4.3) * .4, color = g0.clone().lerp(g1, smooth(-.7, .3, n)).lerp(g2, smooth(.1, .9, n) * .8);
    color.lerp(trail, .26 * (onBoard(x, z) ? 1 : 0) * smooth(-.2, .6, noise(x * 1.1 + 7, z * 1.1)));
    color.lerp(wet, smooth(1.2, .95, poolAt(x, z)) * .85);
    return { p: [x, y, z], uv: [x * .5, z * .5], color };
  }), new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: .95 }));
  ground.receiveShadow = true;
  const strata = look.soil.map(C), lip = g0.clone().multiplyScalar(.8);
  const wall = new THREE.Mesh(sheet(300, 46, (u, v) => {
    const p = rim(u), top = height(p.x, p.z), y = top + (DEEP - top) * v, d = hollow(p, y), x = p.x - p.nx * d, z = p.z - p.nz * d;
    const w = y + noise(p.x * 1.1 + p.z, 2) * .12, n = noise((p.x + p.z * 1.3) * 3.1, y * 5);
    const color = strata[0].clone().lerp(strata[1], smooth(-.25, -.6, w)).lerp(strata[2], smooth(-1.1, -1.35, w)).lerp(strata[3], smooth(-1.75, -1.95, w));
    color.multiplyScalar(.86 + n * .16 + smooth(.5, .8, noise((p.x - p.z) * 6, y * 9)) * .35).lerp(lip, smooth(-.16, -.02, y - top)).multiplyScalar(1 - .42 * Math.min(1, d / 1.2));
    return { p: [x, y, z], uv: [(p.x + p.z) * .5 + d * .4, y * .5], color };
  }), new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 1, side: THREE.DoubleSide }));
  wall.receiveShadow = true;
  group.add(ground, wall);

  /* ---------- water ---------- */
  const water = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2).scale(pool.r * 1.08, 1, pool.r * 1.08 / 1.25), new THREE.MeshStandardMaterial({ color: look.water, roughness: .12, transparent: true, opacity: .84 }));
  water.position.set(pool.x, WATER, pool.z); water.receiveShadow = true;
  water.material.onBeforeCompile = s => {
    s.uniforms.uTime = time;
    s.vertexShader = 'varying vec2 vAt;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vAt = position.xz;');
    s.fragmentShader = 'varying vec2 vAt; uniform float uTime;\n' + s.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      normal = normalize(normal + .16 * vec3(sin(vAt.x * 11. + uTime * 1.3) + sin(vAt.y * 17. - uTime), 0., cos(vAt.y * 13. + uTime * 1.1)));`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float shore = smoothstep(.8, 1.05, length(vAt / ${pool.r.toFixed(2)} * vec2(1., 1.25)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .95, .9), shore * (.35 + .2 * sin(uTime * 1.6 + vAt.x * 6.)));`);
  };
  group.add(water);

  /* ---------- landmarks ---------- */
  const solid = (name, x, z, { y = 0, turn = 0, size = 1, stretch } = {}) => kit[name].map(({ geometry, material }) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.copy(place(x, z, y)); m.rotation.y = turn; m.scale.setScalar(size); if (stretch) m.scale.multiply(V(...stretch));
    m.castShadow = m.receiveShadow = true; group.add(m); return m;
  });
  const growing = [];
  function tree(name, x, z, size, turn, crowns) {
    const trunk = new THREE.Group(); trunk.position.copy(place(x, z, -.06)); trunk.rotation.y = turn;
    for (const { geometry, material } of kit[name]) { const m = new THREE.Mesh(geometry, material); m.castShadow = m.receiveShadow = true; trunk.add(m); }
    scatter(trunk, kit.foliage, crowns.length, (o, i) => {
      const [cx, cy, cz, r] = crowns[i]; o.position.set(cx, cy, cz); o.rotation.y = i * 1.7; o.scale.set(r * 2.6, r * 2.2, r * 2.6);
      return C(look.leaf).multiplyScalar(.86 + .22 * rnd());
    }, { sway: .035, shadow: true });
    group.add(trunk); growing.push({ trunk, size });
  }
  const crown = [[.02, 2.62, .02, .42], [.52, 2.42, .2, .33], [-.55, 2.6, -.22, .34], [.86, 2.3, .3, .27], [-.86, 2.46, -.3, .25], [-1.12, 1.78, .44, .27], [-1.38, 1.7, .52, .19], [.2, 2.44, -.38, .32], [-.2, 2.42, .4, .3], [.3, 2.86, -.08, .28]];
  if (biome === 'titan-grove') {
    tree('titan', 1.35, -3.15, .92, .35, [[0, 4.05, 0, .72], [.85, 3.95, .2, .56], [-.8, 3.95, .1, .56], [1.55, 3.7, .5, .46], [-1.6, 3.5, .45, .46], [.4, 4.35, -.4, .56], [-.4, 4.3, .4, .52], [-2, 3.35, .5, .3], [2, 3.6, .55, .3], [0, 3.8, .65, .44]]);
    solid('gate', -1.35, -2.85, { turn: .14, size: .92 });
    solid('boulder2', -3.2, -3.2, { size: .8 }); solid('boulder1', 3.4, -1.95, { size: .55, turn: 2 });
  } else if (biome === 'amber-marsh') {
    tree('tree', 2.35, -2.9, 1.05, .5, crown);
    solid('log', .55, -2.62, { turn: .42, size: .95 }); solid('boulder1', 3.4, -1.9, { size: .6 }); solid('boulder3', -3.35, -1.95, { size: .55, turn: 1 }); solid('boulder2', .2, -3.6, { size: .8, turn: 2 });
    scatter(group, kit.reed, 34, o => { const a = between(1.2, 5.6), r = pool.r * between(.86, 1.12); o.position.copy(place(pool.x + Math.sin(a) * r, pool.z + Math.cos(a) * r / 1.25, -.02)); o.position.y = Math.max(o.position.y, WATER - .14); o.rotation.y = rnd() * 6; o.scale.setScalar(between(.75, 1.25)); return inside(o.position.x, o.position.z, .12) ? '#ffffff' : false; }, { sway: .07, shadow: true });
    scatter(group, kit.lily, 5, (o, i) => { const a = i * 1.3 + .4, r = pool.r * .55; o.position.set(pool.x + Math.sin(a) * r, WATER + .005, pool.z + Math.cos(a) * r * .7); o.rotation.y = i * 2; o.scale.setScalar(between(.8, 1.15)); });
  } else {
    tree('tree', 2.45, -2.85, 1.05, .3, crown);
    solid('cliff', -1.35, -3.52, { y: -.3, size: .98, turn: .05 }); solid('arch', .85, -3.35, { y: -.3, size: .66, turn: -.16 });
    solid('boulder2', -3.3, -2.2, { size: .7 }); solid('boulder1', 3.45, -1.85, { size: .5 }); solid('boulder3', -.35, -2.15, { size: .3, turn: 2 });
    const path = new THREE.CatmullRomCurve3([V(-1.35, 1.42, -4.0), V(-1.34, 1.42, -3.62), V(-1.33, 1.22, -3.32), V(-1.33, .7, -3.18), V(-1.33, WATER, -3.08)]);
    const fall = new THREE.Mesh(sheet(6, 26, (u, v) => { const p = path.getPoint(v), w = .15 + .09 * v; return { p: [p.x + (u - .5) * w * 2, p.y, p.z + .06 * Math.sin(u * Math.PI)] }; }), new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide, uniforms: { uTime: time, uLight: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: 'varying vec2 q; void main(){ q=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 q; uniform float uTime; uniform vec3 uLight; void main(){ float s=sin(q.x*31.+sin(q.y*7.-uTime*6.)*1.2)*.5+.5; float f=sin(q.y*26.-uTime*9.+q.x*13.)*.5+.5;
        vec3 c=mix(vec3(.42,.78,.8),vec3(.95,1.,1.),s*.55+f*.35); float edge=smoothstep(0.,.18,q.x)*smoothstep(1.,.82,q.x); gl_FragColor=vec4(c*uLight,(.62+.3*s)*edge);
        #include <colorspace_fragment>
      }`,
    }));
    group.add(fall); water.userData.fall = fall;
  }

  /* ---------- undergrowth: thick around the board, thin on it ---------- */
  const greens = ['#ffffff', '#e9f0cf', '#d8e6c6', '#fff3cc'], shade = () => greens[Math.floor(rnd() * 4)], tone = C(look.leaf).lerp(C('#ffffff'), .45);
  scatter(group, kit.grass, lite ? 330 : 620, (o, i) => {
    const at = free((x, z) => i % 5 ? !onBoard(x, z, -.02) : onBoard(x, z) && Math.min(Math.abs((x / PITCH[0] + 3) % 1 - .5), Math.abs((z / PITCH[1] + 2) % 1 - .5)) >= 0 && Math.max(Math.abs((x / PITCH[0] + 3) % 1 - .5), Math.abs((z / PITCH[1] + 2) % 1 - .5)) > .4, 30);
    if (!at) return false;
    o.position.copy(place(...at, -.01)); o.rotation.y = rnd() * 6; o.scale.setScalar(i % 5 ? between(.55, 1.2) : between(.3, .55));
    return C(shade()).multiply(tone);
  }, { sway: .16 });
  const edge = (min, max) => free((x, z) => z < 2 && (z < -2.05 || Math.abs(x) > 3.35) && Math.hypot(x, z) > min && Math.hypot(x, z) < max);
  scatter(group, kit.fern, 15, o => { const at = edge(2.4, 6); if (!at) return false; o.position.copy(place(...at, -.02)); o.rotation.y = rnd() * 6; o.scale.setScalar(between(.55, 1)); return C(shade()).multiply(tone); }, { sway: .05, shadow: true });
  scatter(group, kit.toadstool, biome === 'amber-marsh' ? 12 : 9, o => { const at = edge(2.5, 6); if (!at) return false; o.position.copy(place(...at)); o.rotation.y = rnd() * 6; o.scale.setScalar(between(.6, 1.25)); }, { shadow: true });
  scatter(group, kit.pebble, 46, (o, i) => { const at = free((x, z) => i % 3 === 0 ? !onBoard(x, z) : poolAt(x, z) < 1.35); if (!at) return false; o.position.copy(place(...at)); o.rotation.set(rnd(), rnd() * 6, 0); o.scale.setScalar(between(.6, 1.7)); });
  const meadow = (count, g) => scatter(group, kit.flower, count, o => { const at = free((x, z) => !onBoard(x, z, .02)); if (!at) return false; o.position.copy(place(...at, -.02)); o.rotation.y = rnd() * 6; o.scale.setScalar(between(.7, 1.25)); return look.petals[Math.floor(rnd() * look.petals.length)]; }, { sway: .14, grow: g });
  meadow(lite ? 40 : 70, grow.bloom); meadow(lite ? 45 : 90, grow.lush);
  // Grass hangs over the edge so the cut never looks sharp.
  scatter(group, kit.grass, lite ? 150 : 230, (o, i) => { const p = rim(i / (lite ? 150 : 230) + rnd() * .004); o.position.set(p.x, height(p.x, p.z) - .03, p.z); o.rotation.set(p.nz * between(.5, 1.2), rnd() * 6, -p.nx * between(.5, 1.2)); o.scale.setScalar(between(.55, 1)); return C(shade()).multiply(tone); }, { sway: .06 });

  /* ---------- below ground ---------- */
  const onWall = (x, y, out = .03) => { const p = { x, z: FRONT, nx: 0, nz: 1 }; return V(x, y, FRONT - hollow(p, y) + out); };
  const paths = [], roots = [];
  const root = (x, y, dx, dy, r, depth = 0) => {
    const pts = []; let [cx, cy] = [x, y];
    for (let i = 0; i <= 5; i++) { pts.push(onWall(cx, Math.max(DEEP + .1, cy))); cx += dx * between(.5, 1.5) / 5; cy += dy * between(.6, 1.4) / 5; }
    roots.push(taper(pts, r, r * .25)); if (depth < 2) paths.push(new THREE.CatmullRomCurve3(pts));
    if (depth < 2) for (const i of [2, 3]) root(pts[i].x, pts[i].y, dx * .5 + between(-.6, .6), dy * between(.35, .65), r * .55, depth + 1);
  };
  for (const [x, dx, dy, r] of [[2.45, .5, -1.2, .1], [2.2, -.7, -.7, .085], [1.65, -.6, -.45, .06], [-2.2, -.5, -1.1, .075], [-1.8, .6, -.5, .06], [.4, -.5, -.42, .05]]) root(x, height(x, FRONT) - .02, dx, dy, r);
  const bark = new THREE.MeshStandardMaterial({ map: tex, color: '#a57a55', roughness: .9 });
  group.add(new THREE.Mesh(mergeGeometries(roots), bark));
  const threads = [];
  for (let i = 0; i < 9; i++) { let x = -2.8 + i * .7, y = between(-2.02, -1.82); const pts = [], dir = i % 2 ? 1 : -1; for (let k = 0; k < 6; k++) { pts.push(onWall(x, y, .02)); x = Math.max(-2.85, Math.min(2.85, x + dir * between(.14, .34))); y = Math.max(-2.08, Math.min(-1.72, y + between(-.12, .12))); } threads.push(taper(pts, .014, .005, 16, 4)); }
  const mycelium = new THREE.MeshBasicMaterial({ color: '#c39bff' });
  group.add(new THREE.Mesh(mergeGeometries(threads), mycelium));
  for (const [i, c] of caves.slice(1).entries()) scatter(group, kit.gems, 2, (o, k) => { o.position.set(c.x + (k - .5) * .34, c.y - c.h * .95, FRONT - .34 - k * .08); o.rotation.y = i + k * 2; o.scale.setScalar(.62 - k * .14); }, {});
  scatter(group, kit.toadstool, 5, (o, i) => { o.position.set([-1.12, -.95, 1.08, .92, 1.2][i], cave.y, FRONT - [.62, .95, .7, 1, .45][i]); o.scale.setScalar([.75, .5, .85, .55, .45][i]); o.rotation.y = i; });
  scatter(group, kit.leaf, 34, o => { o.position.set(between(-1.15, 1.15), cave.y + .015, FRONT - between(.2, 1.1)); o.rotation.set(between(-.3, .3), rnd() * 6, between(-.3, .3)); return ['#c98246', '#a8653a', '#d9a850', '#8d6a3c'][Math.floor(rnd() * 4)]; });
  const sap = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.026, 1), new THREE.MeshBasicMaterial({ color: '#ffd36a' }), 48);
  sap.frustumCulled = false; group.add(sap);

  /* ---------- the board, drawn on the ground when it matters ---------- */
  const cells = [], STEP = 6;
  for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) {
    const [cx, cz] = cellAt(col, row), g = sheet(STEP, STEP, (u, v) => { const x = cx + (u - .5) * PITCH[0], z = cz + (v - .5) * PITCH[1]; return { p: [x, height(x, z) + .035, z] }; });
    g.setAttribute('cell', new THREE.Float32BufferAttribute(new Array((STEP + 1) ** 2).fill(row * COLS + col), 1)); cells.push(g);
  }
  const tiles = new THREE.Mesh(mergeGeometries(cells), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    uniforms: { uShow: { value: 0 }, uTime: time, uTone: { value: Array.from({ length: COLS * ROWS }, () => new THREE.Color('#ffffff')) }, uFill: { value: new Array(COLS * ROWS).fill(.1) } },
    vertexShader: `attribute float cell; varying vec2 q; varying vec3 tone; varying float fill; uniform vec3 uTone[${COLS * ROWS}]; uniform float uFill[${COLS * ROWS}];
      void main(){ int i=int(cell+.5); q=uv; tone=uTone[i]; fill=uFill[i]; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 q; varying vec3 tone; varying float fill; uniform float uShow;
      void main(){ vec2 d=abs(q-.5)-vec2(.34); float r=length(max(d,0.))+min(max(d.x,d.y),0.)-.11; float w=fwidth(r)*1.2; float line=smoothstep(.03+w,.03,abs(r+.03)); float body=smoothstep(w,-w,r);
        gl_FragColor=vec4(tone,(body*fill+line*(.5+fill*.6))*uShow);
        #include <colorspace_fragment>
      }`,
  }));
  tiles.renderOrder = 2; tiles.visible = false; group.add(tiles);

  const m4 = new THREE.Matrix4(), size = { value: 0 };
  return {
    group, height, tiles, biome,
    point: (col, row, side = 1) => { const [x, z] = cellAt(col, row); return V(x * side, height(x * side, z), z); },
    /** Returns true when shadows need redrawing. */
    update(state, ease) {
      const near = (o, to) => { o.value += (to - o.value) * ease; };
      near(grow.bloom, state.growth === 'young' ? 0 : 1); near(grow.lush, state.growth === 'ancient' ? 1 : 0);
      const before = size.value; near(size, { young: .78, bloom: .9, ancient: 1 }[state.growth]);
      for (const { trunk, size: full } of growing) trunk.scale.setScalar(full * (size.value || .78));
      if (water.userData.fall) water.userData.fall.material.uniforms.uLight.value.copy(state.lamp);
      mycelium.color.set('#c39bff').multiplyScalar(.75 + .25 * Math.sin(time.value * 1.2));
      for (let i = 0; i < sap.count; i++) {
        const t = 1 - (time.value * .14 + i * .137) % 1, p = paths[i % paths.length].getPoint(t), s = (state.composting ? 1 : 0) * (.5 + .6 * Math.sin(t * Math.PI));
        sap.setMatrixAt(i, m4.makeScale(s, s, s).setPosition(p.x, p.y, p.z + .05));
      }
      sap.instanceMatrix.needsUpdate = true;
      return Math.abs(before - size.value) > 1e-4;
    },
  };
}
