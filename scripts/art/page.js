// The studio for every still picture. Uses the game's own island, room and creatures, so a change
// there only needs `npm run art` to reach the pictures.
import * as THREE from '/public/vendor/three.js';
import { Creature } from '/public/forest3d/creature.js';
import { cave, createIsland } from '/public/forest3d/island.js';
import { V, loadScenery, random, time } from '/public/forest3d/kit.js';
import { createRoom } from '/public/forest3d/room.js';

Math.random = random(7); // The game rolls poses and pauses; pictures must come out the same every time.
const kit = await loadScenery();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.NeutralToneMapping; renderer.shadowMap.enabled = true;
const biomes = ['moss-cave', 'amber-marsh', 'titan-grove'], lights = ['day', 'dusk', 'night'];
time.value = 3.2;

function set() {
  const scene = new THREE.Scene(), room = createRoom(scene, renderer), home = new THREE.Group();
  scene.add(home); room.setTable(9);
  return { scene, room, home, light(name, open = 1, sky = 'clear') { room.jump = true; room.update({ light: name, sky, growth: 'young' }, 1, open); room.update({ light: name, sky, growth: 'young' }, 1, open); } };
}
const camera = new THREE.PerspectiveCamera(20, 2, .3, 160);
function aim(eye, target, fov, w, h) { camera.fov = fov; camera.aspect = w / h; camera.updateProjectionMatrix(); camera.position.set(...eye); camera.lookAt(...target); camera.updateMatrixWorld(); }
/** Renders at twice the size and scales down, for clean edges. */
function shoot(scene, w, h) {
  renderer.setPixelRatio(1); renderer.setSize(w * 2, h * 2, false); renderer.setClearColor('#000000', 0); renderer.render(scene, camera);
  return shrink(renderer.domElement, w, h);
}
function shrink(source, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(source, 0, 0, w, h);
  return c;
}
async function pack(canvas, type, quality) {
  const bytes = new Uint8Array(await (await new Promise(done => canvas.toBlob(done, 'image/' + type, quality))).arrayBuffer());
  let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
async function cast(parent, height, list) {
  const out = [];
  for (const [role, level, x, z, turn = 0, clip = 'idle', at = .3, size = 1] of list) {
    const c = new Creature(parent, role, { height });
    Object.assign(c, { roam: 0, look: turn, yaw: turn, size }); c.place(x, z, true); await c.setLevel(level);
    c.shown = 1; c.current = null; c.play(clip, 0); c.mixer.setTime(c.actions[clip].getClip().duration * at); c.update(0); c.shown = 1; c.rig.scale.setScalar(.96 * size); c.rig.visible = true;
    out.push(c);
  }
  return out;
}

const art = {};
/* ---------- flat terrarium: one straight-on view per biome, light by light ---------- */
const flat = { w: 1600, h: 800, eye: [0, 5.4, 24], target: [0, .02, 0], fov: 13 };
for (const biome of biomes) {
  let made;
  const stage = () => made ??= (() => { const s = set(); s.room.tray(s.home); const island = createIsland(kit, biome); s.home.add(island.group); return { ...s, island }; })();
  const pose = light => {
    const s = stage(); s.light(light); s.room.weather.visible = light !== 'night';
    s.island.update({ growth: 'young', lamp: s.room.lampTint, composting: true }, 1);
    aim(flat.eye, flat.target, flat.fov, flat.w, flat.h); return s;
  };
  for (const light of lights) art[`assets/bg/${biome}-${light}.webp`] = () => pack(shoot(pose(light).scene, flat.w, flat.h), 'webp', .8);
  // Flowers alone: everything else still hides what stands behind it, but leaves no colour.
  art[`assets/bg/${biome}-flowers.webp`] = () => {
    const s = pose('day'); s.island.update({ growth: 'ancient', lamp: s.room.lampTint, composting: false }, 1); s.island.update({ growth: 'young', lamp: s.room.lampTint, composting: false }, 0);
    const petals = new Set(kit.flower.map(p => p.geometry)), hidden = [];
    s.scene.traverse(o => {
      if (!o.material || petals.has(o.geometry)) return;
      if (o.material.transparent || o.material.depthWrite === false) { hidden.push([o, o.visible]); o.visible = false; }
      else o.material.colorWrite = false;
    });
    const picture = pack(shoot(s.scene, flat.w, flat.h), 'webp', .8);
    s.scene.traverse(o => { if (o.material) o.material.colorWrite = true; }); for (const [o, v] of hidden) o.visible = v;
    return picture;
  };
}
/* ---------- flat battlefield: the two empty terrariums of the 3D arena ---------- */
let duel;
for (const light of lights) art[`assets/bg/arena-${light}.webp`] = () => {
  duel ??= (() => { const s = set(); s.room.setTable(14); s.room.shadowArea(9.5); const islands = [-4.35, 4.35].map(x => { const g = new THREE.Group(), i = createIsland(kit, 'moss-cave'); g.position.x = x; g.add(i.group); s.room.tray(g); s.home.add(g); return i; }); return { ...s, islands }; })();
  duel.light(light); duel.room.weather.visible = false;
  for (const i of duel.islands) i.update({ growth: 'bloom', lamp: duel.room.lampTint }, 1);
  aim([0, 23, 17], [0, 0, -1.15], 18.2, 1600, 1000); return pack(shoot(duel.scene, 1600, 1000), 'webp', .78);
};
/* ---------- hits on the flat battlefield, in the colours of the 3D projectiles ---------- */
function paint(draw) { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.scale(2, 2); draw(g); return shrink(c, 256, 256); }
art['assets/fx/slash.webp'] = () => pack(paint(g => {
  // Three claw marks: each a crescent that tapers at both ends, hot in the middle.
  for (const [dx, reach, wide] of [[-40, 78, 13], [0, 100, 18], [40, 74, 12]]) {
    const cut = k => { g.beginPath(); g.moveTo(128 + dx + reach * .52, 128 - reach); g.quadraticCurveTo(128 + dx + 14 + wide * k, 128 + 4, 128 + dx - reach * .52, 128 + reach); g.quadraticCurveTo(128 + dx + 14 - wide * k, 128 - 6, 128 + dx + reach * .52, 128 - reach); };
    g.shadowColor = '#ff7a1f'; g.shadowBlur = 26; g.fillStyle = '#e8641e'; cut(1.25); g.fill();
    const f = g.createLinearGradient(0, 40, 0, 216); f.addColorStop(0, '#ffd27a'); f.addColorStop(.5, '#ffa53d'); f.addColorStop(1, '#ff7f2a');
    g.shadowBlur = 0; g.fillStyle = f; cut(.9); g.fill(); g.fillStyle = '#fff6d8'; cut(.36); g.fill();
  }
  const rnd = random(4); g.shadowColor = '#ff8a2a'; g.shadowBlur = 8; g.fillStyle = '#ffd98a';
  for (let i = 0; i < 14; i++) { const a = rnd() * 7, r = 70 + rnd() * 42, q = 1.5 + rnd() * 3.5, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r; g.beginPath(); g.moveTo(x, y - q * 1.6); g.lineTo(x + q, y); g.lineTo(x, y + q * 1.6); g.lineTo(x - q, y); g.fill(); }
}), 'webp', .86);
art['assets/fx/reflect.webp'] = () => pack(paint(g => {
  // A cut-glass shield, faceted like the guardian's crystals.
  const at = (i, r) => [128 + Math.sin(i * Math.PI / 3) * r, 128 - Math.cos(i * Math.PI / 3) * r], ring = r => { g.beginPath(); for (let i = 0; i < 6; i++) g.lineTo(...at(i, r)); g.closePath(); };
  g.shadowColor = '#4fc4ff'; g.shadowBlur = 24; g.fillStyle = '#7fdcff66'; ring(98); g.fill(); g.shadowBlur = 0;
  ['#d9f7ff', '#8fdcff', '#4faee6', '#3f93d4', '#5bbdf0', '#b4ecff'].forEach((color, i) => { g.beginPath(); for (const [k, r] of [[i, 98], [i + 1, 98], [i + 1, 66], [i, 66]]) g.lineTo(...at(k, r)); g.closePath(); g.globalAlpha = .88; g.fillStyle = color; g.fill(); });
  ['#ffffff', '#b9efff', '#7fd0f7', '#62bdec', '#93dcfa', '#e6fbff'].forEach((color, i) => { g.beginPath(); g.moveTo(128, 128); g.lineTo(...at(i, 63)); g.lineTo(...at(i + 1, 63)); g.closePath(); g.globalAlpha = .4; g.fillStyle = color; g.fill(); });
  g.globalAlpha = 1; g.lineJoin = 'round'; g.strokeStyle = '#f4fdff'; g.lineWidth = 3; ring(98); g.stroke(); g.lineWidth = 1.6; g.strokeStyle = '#ffffffb0'; ring(65); g.stroke();
  for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(...at(i, 66)); g.lineTo(...at(i, 98)); g.stroke(); }
  for (const [x, y, r] of [[82, 78, 17], [178, 170, 10], [186, 88, 7]]) { g.fillStyle = '#ffffff'; g.beginPath(); for (let i = 0; i < 8; i++) { const q = i % 2 ? r * .2 : r; g.lineTo(x + Math.sin(i * Math.PI / 4) * q, y - Math.cos(i * Math.PI / 4) * q); } g.closePath(); g.fill(); }
}), 'webp', .86);

/* ---------- icons: the first creature everyone meets, inside its glass house ---------- */
let spirit;
async function badge(size, { fill, round = 0 }) {
  if (!spirit) {
    const s = set(); s.light('day'); s.scene.traverse(o => { if (o.isMesh || o.isPoints || o.isSprite) o.visible = false; });
    const g = new THREE.Group(); s.scene.add(g); const [one] = await cast(g, () => 0, [['PRODUCER', 1, 0, 0, -.12, 'cheer', .02]]);
    one.shade.visible = false; aim([0, .75, 6], [0, .47, 0], 11.5, 1, 1); spirit = shoot(s.scene, 768, 768);
  }
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d');
  if (round) { g.beginPath(); g.roundRect(0, 0, 1024, 1024, round); g.clip(); }
  const sky = g.createRadialGradient(512, 400, 60, 512, 520, 800); sky.addColorStop(0, '#d8efe4'); sky.addColorStop(.45, '#6fb3a0'); sky.addColorStop(1, '#134f4a'); g.fillStyle = sky; g.fillRect(0, 0, 1024, 1024);
  g.translate(512, 512); g.scale(fill, fill); g.translate(-512, -512);
  const house = () => { g.beginPath(); g.moveTo(150, 850); g.lineTo(150, 380); g.lineTo(512, 96); g.lineTo(874, 380); g.lineTo(874, 850); };
  house(); g.closePath(); g.fillStyle = '#f2fff826'; g.fill();
  g.lineJoin = g.lineCap = 'round'; const brass = g.createLinearGradient(0, 90, 0, 900); brass.addColorStop(0, '#f6d98c'); brass.addColorStop(.5, '#c9963f'); brass.addColorStop(1, '#94651f');
  g.strokeStyle = '#0d3b3866'; g.lineWidth = 50; house(); g.stroke(); g.strokeStyle = brass; g.lineWidth = 34; house(); g.stroke(); g.lineWidth = 16; g.beginPath(); g.moveTo(150, 380); g.lineTo(874, 380); g.stroke();
  const soil = g.createLinearGradient(0, 760, 0, 930); soil.addColorStop(0, '#7d5236'); soil.addColorStop(1, '#46291c');
  g.fillStyle = soil; g.beginPath(); g.roundRect(112, 790, 800, 140, 46); g.fill();
  g.fillStyle = '#7fb23f'; g.beginPath(); g.moveTo(112, 836); g.lineTo(112, 800); g.quadraticCurveTo(300, 742, 512, 752); g.quadraticCurveTo(724, 742, 912, 800); g.lineTo(912, 836); for (let x = 912, i = 0; x > 112; x -= 80, i++) g.quadraticCurveTo(x - 40, i % 2 ? 846 : 872, x - 80, 836); g.fill();
  g.fillStyle = '#1f3d1540'; g.beginPath(); g.ellipse(512, 800, 220, 30, 0, 0, 7); g.fill();
  g.drawImage(spirit, 512 - 385, 104, 770, 770);
  return shrink(c, size, size);
}
for (const size of [192, 512]) art[`icons/icon-${size}.png`] = async () => pack(await badge(size, { fill: 1, round: 230 }), 'png');
art['icons/icon-maskable-512.png'] = async () => pack(await badge(512, { fill: .72 }), 'png');
art['icons/apple-touch-icon.png'] = async () => pack(await badge(180, { fill: .88 }), 'png');

/* ---------- the picture shown when a link is shared ---------- */
art['og-image.jpg'] = async () => {
  const s = set(), island = createIsland(kit, 'moss-cave'), state = { growth: 'ancient', composting: true };
  s.room.tray(s.home); s.home.add(island.group); s.light('day'); island.update({ ...state, lamp: s.room.lampTint }, 1);
  await cast(s.home, island.height, [['PRODUCER', 9, 2.45, .1, -.15, 'idle', .3, 1.25], ['PRODUCER', 1, -.55, 1.5, .3, 'cheer', .3, 1.45], ['GUARDIAN', 5, -2.35, 1.0, .8, 'idle', .3, 1.45], ['PREDATOR', 9, .95, .95, -.5, 'idle', .3, 1.35], ['PRODUCER', 5, -1.75, -.75, .3, 'idle', .3, 1.3]]);
  await cast(s.home, () => cave.y, [['DECOMPOSER', 5, .05, 1.75, .3]]);
  aim([3.4, 5.2, 17.2], [-2.7, .5, -.2], 21, 1200, 630);
  const c = shoot(s.scene, 1200, 630), g = c.getContext('2d');
  const veil = g.createLinearGradient(0, 0, 620, 0); veil.addColorStop(0, '#0f3b38e8'); veil.addColorStop(.6, '#0f3b38a0'); veil.addColorStop(1, '#0f3b3800'); g.fillStyle = veil; g.fillRect(0, 0, 620, 630);
  g.fillStyle = '#f6fff8'; g.font = '800 84px "Pretendard Variable", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif'; g.letterSpacing = '-3px'; g.fillText('테라리움', 64, 270); g.fillText('데몬', 64, 366);
  g.font = '600 27px "Pretendard Variable", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif'; g.letterSpacing = '-.6px'; g.fillStyle = '#d5efe2'; g.fillText('작은 생태계에 유닛을 배치하고', 66, 430); g.fillText('다른 테라리움에 침공하세요', 66, 468);
  return pack(c, 'jpeg', .86);
};
Object.assign(window, { art });
