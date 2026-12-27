// Shows every creature side by side, scrubs clips, and renders the portraits used by the UI.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const q = new URLSearchParams(location.search), only = q.get('only') ?? '';
const names = ['producer', 'predator', 'guardian', 'decomposer'].flatMap(r => [1, 2, 3].map(t => r + '-' + t)).filter(n => n.startsWith(only));
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, .1, 100);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
scene.environmentIntensity = .55;
const sun = new THREE.DirectionalLight('#fff0d0', 2.6); sun.position.set(-3, 6, 5); sun.castShadow = true;
Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5 }); sun.shadow.mapSize.set(2048, 2048); sun.shadow.normalBias = .02;
scene.add(sun, new THREE.HemisphereLight('#dff3ff', '#5a6b3a', .8));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: .28 })); floor.receiveShadow = true; scene.add(floor);
const cols = Number(q.get('cols') ?? (names.length > 4 ? 6 : names.length)), actors = [];
for (const [i, name] of names.entries()) {
  const g = await new GLTFLoader().loadAsync('/public/assets/models/' + name + '.glb?' + Math.random());
  const row = Math.floor(i / cols), count = Math.min(cols, names.length);
  g.scene.position.set((i % cols - (count - 1) / 2) * 1.45, 0, row * 1.9);
  g.scene.rotation.y = Number(q.get('yaw') ?? -35) * Math.PI / 180;
  g.scene.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; } });
  scene.add(g.scene);
  const mixer = new THREE.AnimationMixer(g.scene);
  actors.push({ name, g, mixer });
}
const controls = new OrbitControls(camera, renderer.domElement);
window.play = (clip, t) => { for (const a of actors) { const c = a.g.animations.find(x => x.name === clip) ?? a.g.animations[0]; a.mixer.stopAllAction(); a.mixer.clipAction(c).play(); a.mixer.setTime(t == null ? 0 : c.duration * t * .999); } };
const fixed = q.get('t');
window.play(q.get('clip') ?? 'idle', fixed);
function resize() { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const rows = Math.ceil(names.length / cols), w = Math.min(cols, names.length) * 1.45 + .1;
const dist = Math.max(w / camera.aspect, rows * 1.55) / 2 / Math.tan(12 * Math.PI / 180) + 1;
controls.target.set(0, .38, (rows - 1) * .95); camera.position.set(0, .38 + dist * Number(q.get('up') ?? .3), controls.target.z + dist); controls.update();
let last = performance.now();
renderer.setAnimationLoop(now => { if (fixed == null) for (const a of actors) a.mixer.update((now - last) / 1000); last = now; controls.update(); renderer.render(scene, camera); });

// Portraits: one square picture per creature, same light and angle for all.
window.portraits = async () => {
  renderer.setAnimationLoop(null); floor.visible = false;
  renderer.setPixelRatio(1); renderer.setSize(512, 512); camera.fov = 18; camera.aspect = 1;
  for (const a of actors) {
    for (const b of actors) b.g.scene.visible = b === a;
    window.play('idle', .1);
    a.g.scene.position.set(0, 0, 0); a.g.scene.rotation.y = (a.name.startsWith('predator') ? -58 : a.name.startsWith('producer') ? -20 : a.name.startsWith("decomposer") ? -30 : -40) * Math.PI / 180;
    renderer.render(scene, camera); // poses the skeleton before it is measured
    const box = new THREE.Box3().setFromObject(a.g.scene, true), c = box.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3(0, .2, 1).normalize();
    camera.position.copy(c).addScaledVector(dir, 10); camera.lookAt(c); camera.updateMatrixWorld();
    let reach = 0; const p = new THREE.Vector3(), v = new THREE.Vector3(), inv = camera.matrixWorldInverse;
    a.g.scene.traverse(o => { if (o.isMesh) for (let i = 0; i < o.geometry.attributes.position.count; i += 3) { o.getVertexPosition(i, p).applyMatrix4(o.matrixWorld); v.copy(p).applyMatrix4(inv); reach = Math.max(reach, Math.abs(v.x), Math.abs(v.y)); } });
    camera.position.copy(c).addScaledVector(dir, reach * 1.06 / Math.tan(9 * Math.PI / 180) + .4); camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    const small = document.createElement('canvas'); small.width = small.height = 256;
    const g = small.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(renderer.domElement, 0, 0, 256, 256);
    const blob = await new Promise(done => small.toBlob(done, 'image/webp', .86));
    await fetch('/save/' + a.name, { method: 'POST', body: blob });
  }
  return 'saved ' + actors.length;
};
window.ready = true;
// Scenery sheet: ?scenery
if (q.has('scenery')) {
  for (const a of actors) a.g.scene.visible = false;
  const { scene: kit } = await new GLTFLoader().loadAsync('/public/assets/models/scenery.glb?' + Math.random());
  let x = -9.5, z = -3; scene.add(kit);
  for (const o of [...kit.children]) { const b = new THREE.Box3().setFromObject(o), w = Math.max(.5, b.max.x - b.min.x); if (x + w > 9.5) { x = -9.5; z += 3.2; } o.position.set(x + w / 2, 0, z); x += w + .4; o.traverse(m => { m.castShadow = m.receiveShadow = true; }); }
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11 }); sun.shadow.camera.updateProjectionMatrix();
  controls.target.set(0, 1, 0); camera.position.set(0, 9, 28);
}
