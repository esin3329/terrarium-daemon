// Loading and small helpers shared by the 3D scene.
import * as THREE from '../vendor/three.js';
import { GLTFLoader } from '../vendor/three.js';
import { modelUrl, sceneryUrl } from '../assets.js';

export const time = { value: 0 };
/** Phones and small-memory devices get thinner planting and a smaller shadow map. */
export const lite = matchMedia('(pointer: coarse)').matches || (navigator.deviceMemory ?? 8) <= 4;
export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
/** Value noise in -1..1. */
export function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = smooth(0, 1, x - i), v = smooth(0, 1, y - j);
  return 2 * ((hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v) - 1;
}

const loader = new GLTFLoader(), files = new Map();
function load(url) {
  if (!files.has(url)) files.set(url, loader.loadAsync(url).catch(error => { files.delete(url); throw error; }));
  return files.get(url);
}
export const loadCreature = (role, tier) => load(modelUrl(role, tier));
/** Scenery pieces by name, each a list of { geometry, material }. */
export async function loadScenery() {
  const { scene } = await load(sceneryUrl), kit = {};
  for (const child of scene.children) {
    const parts = kit[child.name] = [];
    child.traverse(o => { if (o.isMesh) parts.push({ geometry: o.geometry, material: o.material }); });
  }
  return kit;
}

/** Soft mottling that keeps large painted surfaces from looking like plastic. */
export function grain(size = 128, low = 196) {
  const c = document.createElement('canvas'), rnd = random(3);
  c.width = c.height = size;
  const g = c.getContext('2d'), px = g.createImageData(size, size);
  const cells = [8, 16, 32].map(n => ({ n, v: Array.from({ length: n * n }, rnd) }));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let sum = 0;
    for (const { n, v } of cells) {
      const fx = x / size * n, fy = y / size * n, i = Math.floor(fx), j = Math.floor(fy), u = smooth(0, 1, fx - i), w = smooth(0, 1, fy - j);
      const at = (a, b) => v[(b % n) * n + a % n];
      sum += (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w;
    }
    const k = low + (255 - low) * (sum / 3 * .75 + rnd() * .25), p = (y * size + x) * 4;
    px.data[p] = px.data[p + 1] = px.data[p + 2] = k; px.data[p + 3] = 255;
  }
  g.putImageData(px, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
/** A parametric sheet; at(u, v) returns { p, uv, color }. */
export function sheet(cols, rows, at) {
  const pos = [], uv = [], col = [], idx = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const s = at(i / cols, j / rows);
    pos.push(...s.p); uv.push(...(s.uv ?? [i / cols, j / rows])); if (s.color) col.push(s.color.r, s.color.g, s.color.b);
    if (i < cols && j < rows) { const n = j * (cols + 1) + i; idx.push(n, n + cols + 1, n + 1, n + 1, n + cols + 1, n + cols + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** A tapering tube through points. */
export function taper(points, r0, r1, steps = 18, sides = 6) {
  const path = new THREE.CatmullRomCurve3(points), f = path.computeFrenetFrames(steps);
  return sheet(sides, steps, (u, t) => {
    const i = Math.round(t * steps), a = -u * Math.PI * 2, r = r0 + (r1 - r0) * t;
    return { p: path.getPointAt(t).addScaledVector(f.normals[i], Math.cos(a) * r).addScaledVector(f.binormals[i], Math.sin(a) * r).toArray(), uv: [u, t * 4] };
  });
}
/** Leaves and grass lean in a shared breeze; `grow` raises a whole planting out of the ground. */
export function breezy(source, amount, grow = { value: 1 }) {
  const material = source.clone();
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = time; shader.uniforms.uGrow = grow;
    shader.vertexShader = 'uniform float uTime, uGrow;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed *= uGrow;
      vec2 root = instanceMatrix[3].xz;
      float gust = sin(uTime * 1.3 + root.x * .9 + root.y * .7) + .5 * sin(uTime * 2.9 + root.x * 2.3);
      transformed.xz += vec2(1., .45) * gust * ${amount.toFixed(3)} * max(position.y, 0.);`);
  };
  material.customProgramCacheKey = () => 'breezy' + amount;
  return material;
}
const dummy = new THREE.Object3D(), tint = new THREE.Color();
/** Many copies of one piece. place(object, i) sets the transform and may return a tint. */
export function scatter(parent, parts, count, place, { sway, grow, shadow = false } = {}) {
  const matrices = [], colors = [];
  for (let i = 0; i < count; i++) {
    dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1);
    const color = place(dummy, i);
    if (color === false) continue;
    dummy.updateMatrix(); matrices.push(dummy.matrix.clone()); colors.push(color ?? '#ffffff');
  }
  return parts.map(({ geometry, material }) => {
    const mesh = new THREE.InstancedMesh(geometry, sway || grow ? breezy(material, sway ?? 0, grow) : material, matrices.length);
    matrices.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, tint.set(colors[i])); });
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    parent.add(mesh);
    return mesh;
  });
}
