// The jar and everything that grows in it. Angles are measured from +z (the front).
import * as THREE from '../vendor/three.js';
import { mergeGeometries } from '../vendor/three.js';

export const R = 2.9;
const BOTTOM = -2.5;
const WATER = -0.1;
const POND = { x: -0.65, z: -0.15, r: 1.0 };
const TREE = { x: 1.25, z: -1.05 };
export const time = { value: 0 };

let seed = 7;
export const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + (b - a) * rnd();
const pick = list => list[Math.floor(rnd() * list.length)];
const smooth = THREE.MathUtils.smoothstep;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/* ---------- pixel textures ---------- */
function paint(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const dot = (x, y, color, s = 1, t = s) => { g.fillStyle = color; g.fillRect(Math.round(x), Math.round(y), s, t); };
  draw(dot, g);
  const map = new THREE.CanvasTexture(c);
  map.magFilter = THREE.NearestFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.colorSpace = THREE.SRGBColorSpace;
  if (repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}
const speckle = (size, colors) => paint(size, size, dot => {
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dot(x, y, pick(colors));
}, true);

const mossMap = speckle(64, ['#6fa51f', '#7fb826', '#92c92e', '#5d921c', '#7fb826', '#a7d63c']);
const stoneMap = speckle(32, ['#6d7380', '#7b8290', '#5e6370', '#737a87', '#8b93a0']);
const barkMap = paint(32, 64, dot => {
  for (let x = 0; x < 32; x++) {
    const base = pick(['#6b4128', '#7a4c2e', '#5a3522', '#845434']);
    for (let y = 0; y < 64; y++) dot(x, y, rnd() < .16 ? pick(['#4a2a1b', '#946040']) : base);
  }
}, true);
const soilMap = paint(512, 80, dot => {
  for (let y = 0; y < 80; y++) for (let x = 0; x < 512; x++) {
    const edge = y + Math.sin(x * .0491) * 3 + Math.sin(x * .147) * 2;
    const tones = edge < 12 ? ['#4a2c1d', '#3d2418', '#553322'] :
      edge < 52 ? ['#6b4029', '#5e3723', '#754931', '#653b26'] :
        edge < 64 ? ['#4b3029', '#573930', '#422923'] : ['#6d6a72', '#5b5861', '#7d7a82', '#4d4a54'];
    dot(x, y, pick(tones));
  }
  for (let i = 0; i < 190; i++) {
    const x = rnd() * 512, y = between(14, 70), w = Math.ceil(between(2, 6)), h = Math.ceil(w * .7);
    dot(x, y, '#3a2a28', w + 1, h + 1); dot(x, y, pick(['#8a8188', '#77707a', '#96633f']), w, h); dot(x, y, '#aaa1a5', Math.ceil(w / 2));
  }
}, true);
const leafMap = paint(24, 24, dot => {
  for (let i = 0; i < 9; i++) {
    const x = between(3, 17), y = between(3, 17), c = pick(['#4f9a26', '#66b52e', '#83cf3b', '#3c7d22']);
    dot(x, y + 1, c, 6, 3); dot(x + 1, y, c, 3, 5); dot(x + 1, y + 2, '#b4e85d', 3, 1);
  }
});
const grassMap = paint(20, 16, dot => {
  for (let i = 0; i < 10; i++) {
    const x = 1 + i * 1.9, h = between(6, 15), lean = between(-1.6, 1.6);
    for (let y = 0; y < h; y++) dot(x + lean * (y / h) ** 2 * 1.6, 15 - y, y > h * .6 ? '#b6e24a' : y > h * .3 ? '#83bf2b' : '#558d1f');
  }
});
const dripMap = paint(24, 24, dot => {
  for (let x = 0; x < 24; x++) {
    const h = 5 + Math.abs(Math.sin(x * 1.3)) * 8 + rnd() * 8;
    for (let y = 0; y < h; y++) dot(x, y, y < 2 ? '#bde64c' : y > h - 3 ? '#4c821c' : pick(['#86c22c', '#6ea823']));
  }
});
const fernMap = paint(24, 64, dot => {
  for (let y = 0; y < 64; y++) {
    const w = Math.sin(Math.min(1, (y + 3) / 60) * Math.PI) * 10 + 1;
    if (y % 4 < 2) for (let x = -w; x <= w; x++) dot(12 + x, y + Math.abs(x) * .3, Math.abs(x) > w * .6 ? '#a4db43' : '#5fa52c');
    dot(12, y, '#3f7a20');
  }
});
const flowerMap = paint(16, 24, dot => {
  dot(7, 9, '#4d8a22', 2, 15); dot(4, 16, '#6db02c', 4, 2); dot(9, 13, '#6db02c', 4, 2);
  dot(5, 1, '#fff', 5, 9); dot(3, 3, '#fff', 9, 5); dot(4, 2, '#e8e0f4', 2, 2); dot(9, 7, '#d8cdea', 2, 2); dot(6, 4, '#ffd23f', 3, 3);
});
const fallMap = paint(32, 64, dot => {
  for (let x = 0; x < 32; x++) for (let y = 0; y < 64; y++) dot(x, y, '#8fdcee');
  for (let i = 0; i < 100; i++) dot(rnd() * 32, rnd() * 50, pick(['#eafcff', '#c8f4fb', '#5fbfda']), 1, Math.ceil(between(4, 14)));
}, true);
const puffMap = paint(64, 64, (dot, g) => {
  const f = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  f.addColorStop(0, '#ffffffcc'); f.addColorStop(.5, '#ffffff55'); f.addColorStop(1, '#ffffff00');
  g.fillStyle = f; g.fillRect(0, 0, 64, 64);
});
puffMap.magFilter = THREE.LinearFilter;

/* ---------- ground ---------- */
export function ground(x, z) {
  let y = .1 + Math.sin(x * 1.3 + .6) * .07 + Math.cos(z * 1.7 + x * .6) * .06;
  y += .42 * Math.exp(-((x - TREE.x) ** 2 + (z - TREE.z) ** 2) / 1.1);
  y += .38 * Math.exp(-((x + 1.2) ** 2 + (z + 1.9) ** 2) / .9);
  y += .16 * Math.exp(-((x + 2.1) ** 2 + (z - 1) ** 2) / .7);
  const d = Math.hypot(x - POND.x, (z - POND.z) * 1.15) / POND.r;
  return y - .62 * (1 - smooth(d, .55, 1.2));
}
export const blocked = (x, z) => Math.hypot(x, z) > R - .5 || z < -1.15 ||
  Math.hypot(x - POND.x, (z - POND.z) * 1.15) < POND.r + .2 || Math.hypot(x - TREE.x, z - TREE.z) < .85;

const caves = [
  { a: 0, y: -1.42, w: .66, h: .62, d: 1.45 },
  { a: -1.2, y: -1.55, w: .27, h: .42, d: .62 },
  { a: 1.25, y: -1.6, w: .27, h: .4, d: .62 },
];
function hollow(a, y) {
  let depth = 0;
  for (const c of caves) {
    const v = (y - c.y) / c.h;
    const d = ((a - c.a) / c.w) ** 2 + (v < 0 ? v ** 4 : v ** 2);
    depth = Math.max(depth, c.d * smooth(1 - d, 0, .35));
  }
  return depth;
}
const wallR = (a, y) => R - hollow(a, y);
const onWall = (a, y, out = .03) => V(Math.sin(a) * (wallR(a, y) + out), y, Math.cos(a) * (wallR(a, y) + out));
export function caveFloor(radius = 2.2, cave = caves[0]) {
  for (let y = cave.y - cave.h - .1; y < cave.y; y += .01) if (wallR(cave.a, y) < radius) return y;
  return cave.y;
}

function surface(cols, rows, at) {
  const pos = [], uv = [], col = [], idx = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const [p, u, v, shade] = at(i / cols, j / rows);
    pos.push(...p); uv.push(u, v); col.push(shade, shade, shade);
    if (i < cols && j < rows) { const n = j * (cols + 1) + i; idx.push(n, n + cols + 1, n + 1, n + 1, n + cols + 1, n + cols + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ---------- shape helpers ---------- */
function tube(points, r0, r1, steps = 24, sides = 8, lumps = .12) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(steps);
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, c = curve.getPointAt(t), r = r0 + (r1 - r0) * t ** .8;
    for (let j = 0; j <= sides; j++) {
      const a = j / sides * Math.PI * 2;
      const rr = r * (1 + lumps * Math.sin(a * 3 + t * 7));
      const p = c.clone().addScaledVector(frames.normals[i], Math.cos(a) * rr).addScaledVector(frames.binormals[i], Math.sin(a) * rr);
      pos.push(p.x, p.y, p.z); uv.push(j / sides * 2, t * 3);
      if (i < steps && j < sides) { const n = i * (sides + 1) + j; idx.push(n, n + 1, n + sides + 1, n + 1, n + sides + 2, n + sides + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const lambert = o => new THREE.MeshLambertMaterial(o);
const cutout = (map, o = {}) => lambert({ map, alphaTest: .45, side: THREE.DoubleSide, ...o });
// Sway in the breeze; `grow` lets a whole planting rise from nothing.
function alive(mat, sway, grow = { value: 1 }, hang = false) {
  mat.onBeforeCompile = s => {
    s.uniforms.uTime = time; s.uniforms.uGrow = grow;
    s.vertexShader = 'uniform float uTime,uGrow;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float sw = sin(uTime*1.5 + instanceMatrix[3].x*2.3 + instanceMatrix[3].z*1.7) * ${sway.toFixed(3)};
      transformed.x += sw * ${hang ? '-position.y' : 'position.y'};
      transformed *= uGrow;`);
  };
  mat.customProgramCacheKey = () => 'alive' + sway + hang;
  return mat;
}
const dummy = new THREE.Object3D();
function scatter(geo, mat, count, place, shadows) {
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  for (let i = 0; i < count; i++) {
    dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1);
    const color = place(dummy, i);
    dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
    if (color) mesh.setColorAt(i, new THREE.Color(color));
  }
  mesh.castShadow = !!shadows; mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}
function crossed(w, h) {
  const a = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0);
  const g = mergeGeometries([a, a.clone().rotateY(Math.PI / 2)]);
  const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}
const spot = (min = 0, max = R - .15) => {
  for (;;) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(between(min * min, max * max)), x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (ground(x, z) > WATER + .07) return [x, z];
  }
};
function boulder(r, squash = .75) {
  const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = V().fromBufferAttribute(p, i), k = 1 + .14 * Math.sin(v.x * 7 / r + r * 9) * Math.cos(v.z * 5 / r) + .08 * Math.sin(v.y * 9 / r);
    p.setXYZ(i, v.x * k, v.y * k * squash, v.z * k);
  }
  g.computeVertexNormals();
  return g;
}

/* ---------- build ---------- */
export function buildWorld(scene) {
  const add = (o, parent = scene) => (parent.add(o), o);
  const still = (geo, mat, cast = true) => { const m = add(new THREE.Mesh(geo, mat)); m.castShadow = cast; m.receiveShadow = true; return m; };

  // Soil: a wall with hollows pressed into it, and mossy ground on top.
  const rim = a => ground(Math.sin(a) * R, Math.cos(a) * R);
  still(surface(220, 64, (u, v) => {
    const a = (u - .5) * Math.PI * 2, y = rim(a) + (BOTTOM - rim(a)) * v, d = hollow(a, y);
    return [[Math.sin(a) * (R - d), y, Math.cos(a) * (R - d)], u, Math.max(1 - v, Math.min(.84, 1 - v + d * .36)), 1 - .55 * Math.min(1, d / 1.2)];
  }), lambert({ map: soilMap, vertexColors: true, side: THREE.DoubleSide }), false);
  const top = surface(96, 40, (u, v) => {
    const a = (u - .5) * Math.PI * 2, x = Math.sin(a) * R * (1 - v), z = Math.cos(a) * R * (1 - v), y = ground(x, z);
    return [[x, y, z], x * .55, z * .55, .55 + .45 * smooth(y, WATER - .25, WATER + .12)];
  });
  still(top, lambert({ map: mossMap, vertexColors: true, side: THREE.DoubleSide }), false);

  // Water
  const water = add(new THREE.Mesh(new THREE.CircleGeometry(1.5, 40).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, uniforms: { uTime: time, uLight: { value: new THREE.Color(1, 1, 1) } },
    vertexShader: 'varying vec3 p; void main(){ p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec3 p; uniform float uTime; uniform vec3 uLight;
      void main(){ vec2 q=floor(p.xz*26.)/26.; float d=length(q);
        float w=sin(q.x*9.+uTime*1.1)+sin(q.y*13.-uTime*1.4+q.x*4.);
        vec3 c=mix(vec3(.05,.55,.55),vec3(.14,.78,.7),smoothstep(-1.,1.6,w));
        c+=step(1.82,w)*vec3(.5,.4,.35);
        c+=smoothstep(.06,.0,abs(fract(length(q-vec2(-.25,-.72))*2.2-uTime*.5)-.5)-.42)*.10;
        gl_FragColor=vec4(c*uLight,.9);
        #include <colorspace_fragment>
      }`,
  })));
  water.position.set(POND.x, WATER, POND.z);

  // Rocks, cliff and waterfall
  const stone = lambert({ map: stoneMap });
  const rocks = [];
  const rock = (x, y, z, r, s) => rocks.push(boulder(r, s).rotateY(rnd() * 6).translate(x, y, z));
  rock(-1.75, .55, -1.55, .62, 1.1); rock(-.5, .5, -1.95, .62, 1); rock(-1.15, 1.02, -1.95, .62, .95);
  rock(-1.5, 1.35, -1.85, .38, .8); rock(-.72, 1.3, -2.05, .36, .8); rock(-1.12, .42, -1.6, .55, 1);
  for (const [x, z, r] of [[-1.72, -.55, .22], [.38, -.5, .24], [.44, .1, .16], [-1.45, .75, .17], [-.1, .88, .14], [-1.75, .1, .14], [2.2, .5, .26], [2.35, .1, .15], [-2.3, -.3, .24]])
    rock(x, Math.max(WATER, ground(x, z)) + r * .2, z, r);
  still(mergeGeometries(rocks), stone);
  const cap = lambert({ map: mossMap });
  still(mergeGeometries([[-1.5, 1.6, -1.87, .36], [-.72, 1.53, -2.06, .33], [-1.8, 1.12, -1.6, .42], [-.42, 1.0, -1.95, .42]]
    .map(([x, y, z, r]) => boulder(r, .3).translate(x, y, z))), cap);
  const fall = [V(-1.12, 1.62, -2), V(-1.1, 1.62, -1.62), V(-1.08, 1.48, -1.38), V(-1.06, 1, -1.17), V(-1.04, .5, -1.06), V(-1.02, WATER, -.98)];
  const flow = new THREE.CatmullRomCurve3(fall);
  add(new THREE.Mesh(surface(6, 24, (u, v) => {
    const p = flow.getPoint(v), w = .19 + .1 * v;
    return [[p.x + (u - .5) * w * 2, p.y, p.z + .05 * Math.sin(u * Math.PI)], u, 1 - v, 1];
  }), new THREE.MeshLambertMaterial({ map: fallMap, transparent: true, opacity: .92, side: THREE.DoubleSide, emissive: '#2a6f80', emissiveIntensity: .35 })));

  // Tree (its own group, so it can grow)
  const tree = add(new THREE.Group());
  tree.position.set(TREE.x, ground(TREE.x, TREE.z) - .12, TREE.z);
  const wood = lambert({ map: barkMap });
  const limbs = [
    tube([V(0, -.1, 0), V(.12, .6, .02), V(-.08, 1.3, -.1), V(.06, 2, 0), V(-.1, 2.7, .05)], .4, .13, 40, 12, .16),
    tube([V(0, 1.05, 0), V(-.5, 1.42, .3), V(-1.05, 1.5, .55), V(-1.6, 1.36, .8)], .2, .05, 26, 8),
    tube([V(0, 1.6, 0), V(.45, 2, .25), V(.8, 2.4, .5)], .16, .05),
    tube([V(0, 1.9, 0), V(-.5, 2.3, -.3), V(-1, 2.6, -.3)], .15, .05),
  ];
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * 6.28 + .3, l = between(.7, .95);
    limbs.push(tube([V(0, .5, 0), V(Math.sin(a) * .3, .18, Math.cos(a) * .3), V(Math.sin(a + .2) * l * .7, -.02, Math.cos(a + .2) * l * .7), V(Math.sin(a) * l, -.3, Math.cos(a) * l)], .17, .05, 14, 6));
  }
  const trunk = add(new THREE.Mesh(mergeGeometries(limbs), wood), tree); trunk.castShadow = trunk.receiveShadow = true;
  const crowns = [[-.1, 3, 0, .72], [.75, 2.6, .5, .5], [-1, 2.75, -.25, .52], [-.55, 3.05, .5, .52], [.4, 3.05, -.5, .55], [-1.6, 1.62, .8, .34], [.55, 2.95, .1, .5], [-.35, 2.45, .55, .34]];
  const core = add(new THREE.Mesh(mergeGeometries(crowns.map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r * .8, 1).translate(x, y, z))), lambert({ color: '#2f6a22' })), tree);
  core.castShadow = true;
  add(scatter(new THREE.PlaneGeometry(.34, .34), alive(cutout(leafMap), .12), 1500, o => {
    const c = pick(crowns.concat([crowns[0], crowns[0]])), d = V(between(-1, 1), between(-.8, 1), between(-1, 1)).normalize();
    o.position.set(c[0], c[1], c[2]).addScaledVector(d, c[3] * between(.78, 1.08));
    o.lookAt(o.position.clone().add(d)); o.rotateZ(rnd() * 6); o.rotateX(between(-.7, .7)); o.scale.setScalar(between(.7, 1.25));
  }), tree);
  add(scatter(new THREE.PlaneGeometry(.2, 1).translate(0, -.5, 0), alive(cutout(dripMap), .07, undefined, true), 26, o => {
    const t = rnd(); o.position.set(-.35 - t * 1.25, 1.36 + Math.sin(t * 3) * .12, .22 + t * .6);
    if (rnd() < .4) o.position.set(between(-1, .9), between(2.2, 2.5), between(-.2, .7));
    o.rotation.y = rnd() * 3; o.scale.set(1, between(.25, .75), 1);
  }), tree);
  // Moss along the low branch
  add(scatter(crossed(.24, .17), alive(cutout(grassMap), .1), 60, o => {
    const t = rnd(); o.position.set(-.35 - t * 1.25, 1.44 + Math.sin(t * 2.6) * .13, .22 + t * .6 + between(-.05, .05)); o.rotation.y = rnd() * 3;
  }), tree);

  // Undergrowth
  add(scatter(crossed(.3, .24), alive(cutout(grassMap), .22), 850, o => {
    const [x, z] = spot(); o.position.set(x, ground(x, z) - .02, z); o.rotation.y = rnd() * 3; o.scale.setScalar(between(.55, 1.15));
    return pick(['#ffffff', '#dff5c4', '#fff6c2']);
  }));
  add(scatter(new THREE.PlaneGeometry(.42, .5).translate(0, -.25, 0), cutout(dripMap), 84, (o, i) => {
    const a = i / 84 * Math.PI * 2; o.position.set(Math.sin(a) * (R + .025), rim(a) + .04, Math.cos(a) * (R + .025)); o.rotation.y = a; o.scale.y = between(.55, 1.15);
  }));
  const frond = surface(2, 8, (u, v) => { const t = v; return [[(u - .5) * .26, Math.sin(t * 2.2) * .42, t * .8], u, t, 1]; });
  const ferns = [[-2.25, .55], [-2.2, -.9], [2.45, -.45], [.2, -2.3], [2.05, 1.35], [-1.55, 1.95], [.55, -1.3]];
  add(scatter(frond, alive(cutout(fernMap), .1), ferns.length * 8, (o, i) => {
    const [x, z] = ferns[i >> 3]; o.position.set(x, ground(x, z), z); o.rotation.y = (i % 8) / 8 * 6.28 + between(-.2, .2); o.scale.setScalar(between(.65, 1.05));
  }, true));

  const shroom = (cap, h, r) => {
    const stem = new THREE.CylinderGeometry(r * .22, r * .3, h, 6).translate(0, h / 2, 0);
    const hat = new THREE.SphereGeometry(r, 10, 5, 0, 6.3, 0, 1.6).scale(1, .7, 1).translate(0, h * .9, 0);
    const g = mergeGeometries([stem, hat]), n = g.attributes.position.count, col = new Float32Array(n * 3);
    const a = new THREE.Color('#f3e2c8'), b = new THREE.Color(cap);
    for (let i = 0; i < n; i++) (i < stem.attributes.position.count ? a : b).toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
  };
  const fungi = lambert({ vertexColors: true, side: THREE.DoubleSide });
  add(scatter(shroom('#f5dcc0', .16, .07), fungi, 42, o => {
    const [x, z] = spot(1.6); o.position.set(x, ground(x, z), z); o.scale.setScalar(between(.6, 1.3)); o.rotation.z = between(-.2, .2);
  }));
  add(scatter(shroom('#ee7f86', .3, .22), fungi, 9, (o, i) => {
    const a = 1.1 + (i % 5) * .42, l = i < 5 ? .85 : 1.12; o.position.set(TREE.x + Math.sin(a) * l, 0, TREE.z + Math.cos(a) * l);
    o.position.y = ground(o.position.x, o.position.z) - .02; o.scale.setScalar(between(.5, 1.15)); o.rotation.z = between(-.18, .18);
  }, true));

  const bloom = { value: 0 }, lush = { value: 0 };
  const petals = ['#d79bff', '#ff9ecb', '#fff', '#ffc27a', '#9fb4ff'];
  const flowers = grow => (o, i) => {
    const [x, z] = spot(1); o.position.set(x, ground(x, z) - .02, z); o.rotation.y = rnd() * 3; o.scale.setScalar(between(.7, 1.3)); return petals[i % 5];
  };
  add(scatter(crossed(.2, .32), alive(cutout(flowerMap), .16, bloom), 90, flowers()));
  add(scatter(crossed(.2, .32), alive(cutout(flowerMap), .16, lush), 110, flowers()));

  // Underground: roots, mycelium, crystals, gravel
  const roots = [], paths = [];
  const root = (a, y, da, dy, r, depth = 0) => {
    const pts = []; let ca = a, cy = y;
    for (let i = 0; i <= 5; i++) { pts.push(onWall(ca, cy, .02)); ca += da * between(.5, 1.5) / 5; cy += dy * between(.6, 1.4) / 5; }
    roots.push(tube(pts, r, r * .3, 18, 5)); paths.push(new THREE.CatmullRomCurve3(pts));
    if (depth < 2) for (let i = 0; i < 2; i++) {
      const p = pts[2 + i], pa = Math.atan2(p.x, p.z);
      root(pa, p.y, da * .5 + between(-.45, .45), dy * between(.35, .7), r * .55, depth + 1);
    }
  };
  root(.98, .02, .35, -1.0, .1); root(.95, .02, -.22, -.85, .09); root(1.75, .05, .3, -1.6, .1); root(2.4, .1, -.3, -1.5, .09); root(-2.6, .2, .4, -1.3, .07);
  still(mergeGeometries(roots), lambert({ map: barkMap, color: '#ffcf9a' }), false);
  const arch = [];
  for (const [w, r] of [[1, .07], [1.1, .045]]) arch.push(tube(Array.from({ length: 9 }, (_, i) => {
    const t = (i / 8 - .5) * 2, a = t * .66 * w; return onWall(a, -1.62 + Math.sqrt(Math.max(0, 1 - t * t)) * .84 * w, .0);
  }), r, r * .8, 40, 6));
  still(mergeGeometries(arch), wood, false);

  const threads = [], glow = new THREE.MeshBasicMaterial({ color: '#c06bff' });
  const thread = (a, y, dir, n, r) => {
    const pts = [onWall(a, y)]; for (let i = 0; i < 6; i++) { a += dir * between(.05, .11); y = Math.min(-2.08, Math.max(-2.42, y + between(-.09, .09))); pts.push(onWall(a, y)); if (n && rnd() < .45) thread(a, y, dir, n - 1, r * .7); }
    threads.push(tube(pts, r, r * .4, 14, 4, 0));
  };
  for (let i = 0; i < 9; i++) thread(-3 + i * .67, between(-2.35, -2.12), i % 2 ? 1 : -1, 2, .013);
  add(new THREE.Mesh(mergeGeometries(threads), glow));
  const gems = [];
  for (const c of caves.slice(1)) for (let i = 0; i < 5; i++) {
    const h = between(.16, .36), a = c.a + (i - 2) * .055, y = caveFloor(R - .38, c);
    gems.push(new THREE.ConeGeometry(.055, h, 5).translate(0, h / 2, 0).rotateZ((i - 2) * -.18).translate(Math.sin(a) * (R - .3), y, Math.cos(a) * (R - .3)));
  }
  const crystal = lambert({ color: '#b9a4ff', emissive: '#7a4dff', emissiveIntensity: .9, flatShading: true });
  still(mergeGeometries(gems), crystal, false);
  const litter = add(scatter(new THREE.PlaneGeometry(.2, .2).rotateX(-1.45), cutout(leafMap), 22, o => {
    const a = between(-.45, .45), r = between(2.1, 2.75); o.position.set(Math.sin(a) * r, caveFloor(r) + .045, Math.cos(a) * r); o.rotation.y = rnd() * 6;
    return pick(['#ffb36b', '#ff8a5a', '#e0a050']);
  }));
  void litter;

  // Nutrients climbing the roots
  const sap = add(new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.026, 0), new THREE.MeshBasicMaterial({ color: '#ffd257' }), 48));
  sap.frustumCulled = false;

  /* Jar: a cheap rim-lit shell instead of real refraction */
  const shoulder = new THREE.CubicBezierCurve(new THREE.Vector2(3.05, 3.75), new THREE.Vector2(3.05, 4.75), new THREE.Vector2(1.95, 4.45), new THREE.Vector2(1.95, 5.15)).getPoints(18).map(p => p.toArray());
  const outline = [[2.75, -2.72], [2.95, -2.67], [3.03, -2.58], [3.05, -2.45], ...shoulder, [1.95, 5.4], [2.06, 5.47], [2.02, 5.54]];
  const glass = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { tint: { value: new THREE.Color('#dffcf2') } },
    vertexShader: 'varying vec3 n,v,w; void main(){ vec4 m=modelViewMatrix*vec4(position,1.); n=normalMatrix*normal; v=-m.xyz; w=position; gl_Position=projectionMatrix*m; }',
    fragmentShader: `varying vec3 n,v,w; uniform vec3 tint;
      void main(){ vec3 N=normalize(n),E=normalize(v); float f=1.-abs(dot(N,E)); float a=.025+.62*pow(f,3.2);
        float s=N.x*sign(dot(N,E)); float up=smoothstep(-1.8,.4,w.y)*(1.-smoothstep(3.3,3.9,w.y));
        a+=gl_FrontFacing?up*(.20*smoothstep(.05,.0,abs(s+.66)-.045)+.12*smoothstep(.03,.0,abs(s+.5)-.012)+.09*smoothstep(.04,.0,abs(s-.76)-.03)):0.;
        gl_FragColor=vec4(tint,a);
        #include <colorspace_fragment>
      }`,
  });
  const jar = add(new THREE.Mesh(new THREE.LatheGeometry(outline.map(p => new THREE.Vector2(...p)), 72), glass)); jar.renderOrder = 10;
  const corkMap = speckle(48, ['#c89a63', '#d6a970', '#b98a55', '#a97745', '#d6a970']);
  still(new THREE.CylinderGeometry(2.02, 1.9, .95, 40).translate(0, 5.56, 0), lambert({ map: corkMap }), false);
  const plank = paint(64, 64, dot => { for (let y = 0; y < 64; y++) { const b = pick(['#6b4630', '#765036', '#5f3d2a']); for (let x = 0; x < 64; x++) dot(x, y, y % 16 === 0 ? '#3a2418' : rnd() < .1 ? '#8a5f41' : b); } }, true);
  plank.repeat.set(2, 2);
  still(new THREE.CylinderGeometry(3.7, 3.85, .34, 56).translate(0, -2.9, 0), lambert({ map: plank }), false);

  // Leaves drifting down
  const drift = add(scatter(new THREE.PlaneGeometry(.13, .13), cutout(leafMap), 16, () => pick(['#ffd36b', '#ffb45e', '#e6ff9a'])));
  drift.frustumCulled = false;
  const flakes = Array.from({ length: 16 }, () => ({ x: between(-.9, 2.2), z: between(-1.2, .6), p: rnd() * 9, s: between(.6, 1.2) }));

  // Weather
  const drops = [];
  for (let i = 0; i < 260; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 2.6, x = Math.sin(a) * r, z = Math.cos(a) * r, y = rnd() * 4.2, s = between(.8, 1.3); drops.push(x, y, z, s, x, y + .17, z, s); }
  const rainGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Float32Array(drops), 4), 3, 0));
  rainGeo.setAttribute('speed', new THREE.InterleavedBufferAttribute(rainGeo.attributes.position.data, 1, 3));
  const rain = add(new THREE.LineSegments(rainGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime: time, uAmount: { value: 0 } },
    vertexShader: 'attribute float speed; uniform float uTime; void main(){ vec3 p=position; float o=mod(float(gl_VertexID),2.)*.17; p.y=mod(position.y-o-uTime*4.2*speed,4.2)+o; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }',
    fragmentShader: 'uniform float uAmount; void main(){ gl_FragColor=vec4(.8,.94,1.,.62*uAmount); }',
  })));
  rain.frustumCulled = false; rain.renderOrder = 4;
  const cloudMat = lambert({ color: '#dfe9ee', transparent: true, opacity: 0, emissive: '#5d6f78', emissiveIntensity: .5 });
  const cloud = add(new THREE.Mesh(mergeGeometries([[-1.2, 4.1, .3, .55], [-.4, 4.25, -.4, .7], [.5, 4.2, .3, .72], [1.3, 4.1, -.2, .55], [0, 4.15, .9, .55], [.6, 4.15, -1.1, .5], [-1, 4.15, -1, .5]]
    .map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, 2).scale(1, .55, 1).translate(x, y, z))), cloudMat));
  const mist = Array.from({ length: 16 }, (_, i) => {
    const s = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: puffMap, transparent: true, depthWrite: false, opacity: 0, color: '#dcf3ec' })));
    const a = i / 16 * 6.28, r = i % 2 ? 1.5 : .9; s.userData = { a, r, y: between(.25, 1.5) }; s.scale.set(2.3, 1.15, 1); s.renderOrder = 5; return s;
  });
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uAmount: { value: 0 }, uColor: { value: new THREE.Color('#fff0b0') } },
    vertexShader: 'varying vec2 q; void main(){ q=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec2 q; uniform float uTime,uAmount; uniform vec3 uColor; void main(){ float e=sin(q.x*3.1416); gl_FragColor=vec4(uColor,uAmount*e*e*q.y*(1.1-q.y)*(.8+.2*sin(uTime*.6+q.x*4.))); }',
  });
  const beams = add(new THREE.Group());
  for (const [x, w, z] of [[-1.6, .5, .3], [-.8, .8, -.3], [.1, .45, .5]]) { const b = add(new THREE.Mesh(new THREE.PlaneGeometry(w, 5.4), beamMat), beams); b.position.set(x, 1.9, z); b.rotation.z = -.42; b.renderOrder = 6; }

  const specks = 70, sp = new Float32Array(specks * 3), so = new Float32Array(specks);
  for (let i = 0; i < specks; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 2.5; sp.set([Math.sin(a) * r, between(.3, 3.6), Math.cos(a) * r], i * 3); so[i] = rnd() * 10; }
  const flyGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(sp, 3)).setAttribute('o', new THREE.BufferAttribute(so, 1));
  const flies = add(new THREE.Points(flyGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uAmount: { value: 0 }, uSize: { value: 60 } },
    vertexShader: 'attribute float o; varying float g; uniform float uTime,uSize; void main(){ vec3 p=position+vec3(sin(uTime*.4+o),sin(uTime*.6+o*2.)*.5,cos(uTime*.35+o))*.3; g=.35+.65*pow(.5+.5*sin(uTime*1.7+o*5.),2.); vec4 m=modelViewMatrix*vec4(p,1.); gl_PointSize=uSize/-m.z; gl_Position=projectionMatrix*m; }',
    fragmentShader: 'varying float g; uniform float uAmount; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=exp(-d*d*5.)+step(d,.28); gl_FragColor=vec4(1.,.92,.5,a*g*uAmount*step(d,1.)); }',
  })));
  flies.frustumCulled = false; flies.renderOrder = 7;

  /* Backdrop */
  const backdrop = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { hi: { value: new THREE.Color() }, lo: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() } },
    vertexShader: 'varying vec3 d; void main(){ d=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 hi,lo,uGlow; float h(vec2 p){ return fract(sin(dot(p,vec2(12.98,78.23)))*43758.5); }
      void main(){ vec3 n=normalize(d); vec3 c=mix(lo,hi,smoothstep(-.35,.5,n.y)); vec2 u=vec2(atan(n.x,n.z)*3.5,n.y*5.);
        for(int i=0;i<2;i++){ vec2 q=u*(1.+float(i)*.7)+float(i)*3.7, id=floor(q); float r=h(id); vec2 o=vec2(h(id+3.),h(id+7.))*.4+.3; float s=.12+.17*r;
          c+=uGlow*smoothstep(s,s*.25,length((fract(q)-o)*vec2(1.,.72)))*step(.5,r)*.11*r; }
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
  const dome = add(new THREE.Mesh(new THREE.SphereGeometry(40, 32, 20), backdrop)); dome.renderOrder = -1;

  /* Light */
  const sun = add(new THREE.DirectionalLight()); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -.001; sun.shadow.normalBias = .03;
  Object.assign(sun.shadow.camera, { left: -4.2, right: 4.2, top: 5, bottom: -4, near: 1, far: 22 });
  const hemi = add(new THREE.HemisphereLight());
  const front = add(new THREE.DirectionalLight('#ffe0bd', .9)); front.position.set(.5, -.4, 8);
  const lamp = add(new THREE.PointLight('#ffb765', 5, 3.2, 1.6)); lamp.position.set(0, -1.0, 2.55);
  const violet = add(new THREE.PointLight('#8d5cff', 3, 1.8, 1.5)); violet.position.copy(onWall(-1.2, -1.55, .55));

  const moods = {
    day: { sun: '#fff0c8', power: 2.7, sky: '#d9f5ff', earth: '#7a8a4c', fill: 1.5, hi: '#8fd3c2', lo: '#1f5a49', glow: '#e9ffb8', tint: '#ffffff', water: '#ffffff', beam: .34, front: .75, at: [-5, 9, 4] },
    dusk: { sun: '#ff9a52', power: 2.9, sky: '#ffb9a0', earth: '#6b4a4a', fill: 1.05, hi: '#f28b63', lo: '#4a2440', glow: '#ffd08a', tint: '#ffdcc0', water: '#ffc3a0', beam: .3, front: .6, at: [-8, 5, 3] },
    night: { sun: '#9fc0ff', power: 1.25, sky: '#6c8fd0', earth: '#20304a', fill: .75, hi: '#1c3c5e', lo: '#081420', glow: '#7fb4e8', tint: '#a9bbe0', water: '#7ea2d6', beam: 0, front: .35, at: [4, 9, 4] },
  };
  const tint = new THREE.Color(1, 1, 1);
  const now = { rain: 0, mist: 0, beam: 0, fly: 0, bloom: 0, lush: 0, size: .72 };
  const sunAt = V(-5, 9, 4), c = new THREE.Color(), m4 = new THREE.Matrix4();
  let shadowsStale = true;

  function update(dt, state, instant, sprites) {
    const m = moods[state.light], k = instant ? 1 : 1 - Math.exp(-dt * 2.4);
    const wet = state.sky === 'rain', fog = state.sky === 'mist', dim = wet ? .55 : fog ? .7 : 1;
    const to = (color, hex) => color.lerp(c.set(hex), k), near = (o, key, v) => { o[key] += (v - o[key]) * k; };
    to(sun.color, m.sun); near(sun, 'intensity', m.power * dim); to(hemi.color, m.sky); to(hemi.groundColor, m.earth); near(hemi, 'intensity', m.fill * (wet || fog ? 1.15 : 1));
    near(front, 'intensity', m.front); to(tint, m.tint); to(water.material.uniforms.uLight.value, m.water);
    to(backdrop.uniforms.hi.value, m.hi); to(backdrop.uniforms.lo.value, m.lo); to(backdrop.uniforms.uGlow.value, m.glow); to(beamMat.uniforms.uColor.value, m.sun);
    if (sunAt.distanceTo(V(...m.at)) > .02) { sunAt.lerp(V(...m.at), k); shadowsStale = true; }
    sun.position.copy(sunAt);
    const old = now.size;
    near(now, 'rain', +wet); near(now, 'mist', +fog); near(now, 'beam', state.sky === 'clear' ? m.beam : 0);
    near(now, 'fly', state.light === 'night' ? 1 : state.growth === 'ancient' ? .7 : 0);
    near(now, 'bloom', state.growth === 'young' ? 0 : 1); near(now, 'lush', +(state.growth === 'ancient')); near(now, 'size', { young: .74, bloom: .88, ancient: 1 }[state.growth]);
    if (Math.abs(old - now.size) > 1e-4) shadowsStale = true;
    tree.scale.setScalar(now.size); bloom.value = now.bloom; lush.value = now.lush;
    rain.material.uniforms.uAmount.value = now.rain; rain.visible = now.rain > .02; cloudMat.opacity = now.rain * .95; cloud.visible = now.rain > .02;
    cloud.position.x = Math.sin(time.value * .2) * .12;
    beamMat.uniforms.uAmount.value = now.beam; beams.visible = now.beam > .01; flies.material.uniforms.uAmount.value = now.fly; flies.visible = now.fly > .02;
    for (const s of mist) { const u = s.userData, a = u.a + time.value * .05; s.position.set(Math.sin(a) * u.r, u.y + Math.sin(time.value * .3 + u.a) * .1, Math.cos(a) * u.r); s.material.opacity = now.mist * .5; s.visible = now.mist > .02; }
    fallMap.offset.y = time.value * .55;
    const beat = state.composting ? 1 : 0;
    for (let i = 0; i < sap.count; i++) {
      const path = paths[i % paths.length], t = 1 - ((time.value * .16 + i * .137) % 1), p = path.getPoint(t), s = beat * (.6 + .5 * Math.sin(t * 3.14));
      sap.setMatrixAt(i, m4.makeScale(s, s, s).setPosition(p.x * 1.022, p.y, p.z * 1.022));
    }
    sap.instanceMatrix.needsUpdate = true;
    flakes.forEach((f, i) => {
      const t = (time.value * .09 * f.s + f.p) % 1, x = f.x + Math.sin(t * 9 + f.p) * .25;
      dummy.position.set(x, Math.max(ground(x, f.z), WATER) + .03 + (1 - Math.min(1, t * 1.25)) * 2.5 * now.size, f.z);
      dummy.rotation.set(t * 11, f.p, t < .8 ? Math.sin(t * 14) : 1.5); dummy.scale.setScalar(t > .92 ? (1 - t) / .08 : 1); dummy.updateMatrix(); drift.setMatrixAt(i, dummy.matrix);
    });
    drift.instanceMatrix.needsUpdate = true;
    crystal.emissiveIntensity = .8 + Math.sin(time.value * 1.4) * .2;
    if (shadowsStale) { sprites.shadowMap.needsUpdate = true; shadowsStale = false; }
  }
  return { update, tint, flies };
}
