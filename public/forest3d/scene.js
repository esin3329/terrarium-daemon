// The observation screen in 3D. Loaded on demand by ../forest3d.js.
import * as THREE from '../vendor/three.js';
import { OrbitControls } from '../vendor/three.js';
import { Creature } from './creatures.js';
import { buildWorld, time } from './world.js';

const views = {
  whole: { label: '전체', at: [0, 1.2, 0], dir: [.12, .16, 1], w: 7.4, h: 10.6 },
  forest: { label: '숲', at: [0, 1.15, 0], dir: [-.1, .3, 1], w: 5.6, h: 4.4 },
  soil: { label: '땅속', at: [0, -1.25, 1.5], dir: [.08, .1, 1], w: 4.7, h: 2.9 },
};
const FRAME_MS = 1000 / 30; // Enough for wandering creatures, and kind to batteries.

/** Reads light, sky, growth and food-chain state from the habitat element the 2D scene already maintains. */
export function createForest(habitat, { pick, lost }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  const canvas = renderer.domElement;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  canvas.style.display = ''; // three.js sets it inline; the stylesheet decides when the canvas shows.
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '유리병 속 숲. 끌어서 돌려 볼 수 있어요.');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, .5, 90);
  const world = buildWorld(scene);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, {
    enableDamping: true, dampingFactor: .1, enablePan: false, minDistance: 4.6, maxDistance: 34,
    minPolarAngle: .5, maxPolarAngle: 1.75, rotateSpeed: .7,
  });
  // The page still scrolls: vertical swipes and a plain wheel belong to it.
  canvas.style.touchAction = 'pan-y';
  const pageWheel = e => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); };
  habitat.addEventListener('wheel', pageWheel, { capture: true, passive: true });

  const buttons = document.createElement('div');
  buttons.id = 'forest-views';
  buttons.setAttribute('role', 'group');
  buttons.setAttribute('aria-label', '보는 위치');
  for (const [name, { label }] of Object.entries(views)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = name;
    button.textContent = label;
    button.addEventListener('click', () => look(name));
    buttons.append(button);
  }
  habitat.prepend(canvas);
  habitat.append(buttons);

  let creatures = [], view = 'whole', trip = null, follow = null, dirty = true;
  let busyUntil = 0; // Full frame rate while a hand is on the jar.
  const redraw = () => { dirty = true; };
  const still = () => habitat.classList.contains('still');
  const mark = name => { for (const b of buttons.children) b.setAttribute('aria-pressed', String(b.dataset.view === name)); };
  const fit = ({ w, h }) => {
    const t = Math.tan(camera.fov * Math.PI / 360);
    return Math.max(h / 2 / t, w / 2 / (t * camera.aspect));
  };
  function fly(target, dir, distance, instant) {
    const reach = Math.max(controls.minDistance, Math.min(controls.maxDistance, distance));
    const end = target.clone().addScaledVector(dir.normalize(), reach);
    dirty = true;
    if (instant || still()) {
      controls.target.copy(target);
      camera.position.copy(end);
      trip = null;
    } else trip = { t: 0, a: controls.target.clone(), b: target, p: camera.position.clone(), q: end };
  }
  function look(name, instant) {
    view = name;
    follow = null;
    mark(name);
    for (const c of creatures) c.mark.visible = false;
    fly(new THREE.Vector3(...views[name].at), new THREE.Vector3(...views[name].dir), fit(views[name]), instant);
  }
  function focus(role, id) {
    const target = creatures.find(c => c.role === role && c.id === id) ?? creatures.find(c => c.role === role);
    if (!target) return;
    follow = target;
    view = null;
    mark();
    if (!still()) target.squash = 1;
    for (const c of creatures) c.mark.visible = c === target;
    const at = target.focus;
    fly(at, target.under ? new THREE.Vector3(.1, .12, 1) : new THREE.Vector3(at.x * .16, .3, 1), fit({ w: 3.2, h: 3.2 }));
  }
  controls.addEventListener('start', () => { trip = null; view = null; mark(); busyUntil = Infinity; });
  controls.addEventListener('end', () => { busyUntil = performance.now() + 600; });
  controls.addEventListener('change', redraw);

  const ray = new THREE.Raycaster(), at = new THREE.Vector2();
  let down = null;
  const hit = e => {
    const r = canvas.getBoundingClientRect();
    at.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2);
    ray.setFromCamera(at, camera);
    return ray.intersectObjects(creatures.map(c => c.body).filter(b => b.visible))[0]?.object.userData.creature;
  };
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointercancel', () => { down = null; });
  canvas.addEventListener('pointerup', e => {
    const tapped = down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 7 && hit(e);
    down = null;
    if (tapped) pick(tapped.role, tapped.id);
  });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && !e.buttons) canvas.classList.toggle('over-creature', !!hit(e));
  });

  function sync(board, colonyLevel) {
    const wanted = [...board.units, { id: '', role: 'DECOMPOSER', level: colonyLevel }];
    const spare = new Set(creatures);
    const take = test => { for (const c of spare) if (test(c)) { spare.delete(c); return c; } };
    // Coordinates are part of an id, so a moved unit is the leftover one of its kind.
    const kept = wanted.map(u => take(c => c.role === u.role && c.id === u.id));
    const placed = kept.filter(Boolean);
    creatures = wanted.map((u, i) => {
      const c = kept[i] ?? take(o => o.role === u.role) ?? new Creature(scene, u.role, world.tint, redraw, placed);
      if (!placed.includes(c)) placed.push(c);
      c.id = u.id;
      c.crowd = u.role === 'DECOMPOSER' ? 1 : Math.max(.6, 1 - Math.max(0, wanted.length - 6) * .024);
      c.setLevel(u.level);
      return c;
    });
    for (const c of spare) {
      if (follow === c) follow = null;
      c.remove();
    }
    dirty = true;
  }

  let ratio = Math.min(devicePixelRatio, 2);
  function resize() {
    const { clientWidth: w, clientHeight: h } = habitat;
    if (!w || !h || habitat.classList.contains('editing')) return;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    world.flies.material.uniforms.uSize.value = h * ratio * .13;
    if (view) look(view, true);
    dirty = true;
  }

  let onScreen = true, gone = false;
  const visible = () => onScreen && !document.hidden && !habitat.classList.contains('editing') && habitat.clientWidth > 0;
  let frame, last = 0, drawn = 0, spent = 0, samples = 0, first = true, seen = '';
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (!visible()) { last = 0; return; }
    if (now - drawn < FRAME_MS - 3 && now > busyUntil && !trip) return;
    const { light = 'day', sky = 'clear', growth = 'young' } = habitat.dataset;
    const life = {
      light, sky, growth,
      grazing: habitat.classList.contains('grazing'),
      hunting: habitat.classList.contains('hunting'),
      composting: !habitat.querySelector('[data-role=DECOMPOSER]').classList.contains('dormant'),
    };
    const paused = still(), signature = JSON.stringify([life, paused]);
    // With motion off, draw only when something changed.
    if (signature !== seen) { seen = signature; dirty = true; }
    if (paused && !dirty) { controls.update(); drawn = now; return; }
    dirty = false;
    const gap = last ? Math.min(.1, (now - last) / 1000) : 0;
    adapt(last ? now - last : 0, paused);
    last = drawn = now;
    const dt = paused ? 0 : gap;
    time.value += dt;
    world.update(gap, life, first || paused, renderer);
    for (const c of creatures) c.update(dt, camera, life, creatures);
    if (trip) {
      trip.t = Math.min(1, trip.t + gap / .9);
      const e = 1 - (1 - trip.t) ** 3;
      if (follow) {
        const f = follow.focus;
        trip.q.add(f.clone().sub(trip.b));
        trip.b = f;
      }
      controls.target.lerpVectors(trip.a, trip.b, e);
      camera.position.lerpVectors(trip.p, trip.q, e);
      if (trip.t === 1) trip = null;
    } else if (follow) {
      const move = follow.focus.sub(controls.target);
      controls.target.add(move);
      camera.position.add(move);
    }
    controls.update();
    renderer.render(scene, camera);
    if (first) {
      first = false;
      habitat.classList.add('forest3d');
      resize();
    }
  }
  // Trade sharpness for smoothness on weaker phones. Very long gaps mean the browser is throttling, not the GPU.
  function adapt(ms, paused) {
    if (paused || !ms || ms > 200) return;
    spent += ms;
    if (++samples < 90) return;
    if (spent / samples > 45 && ratio > 1) {
      ratio = Math.max(1, ratio - .35);
      renderer.setPixelRatio(ratio);
      world.flies.material.uniforms.uSize.value = habitat.clientHeight * ratio * .13;
    }
    spent = samples = 0;
  }

  const sizes = new ResizeObserver(resize);
  sizes.observe(habitat);
  const sight = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; });
  sight.observe(habitat);
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    if (!gone) lost(); // destroy() releases the context too.
  });
  resize();
  look('whole', true);
  frame = requestAnimationFrame(tick);

  return {
    sync, focus,
    celebrate(role) { for (const c of creatures) if (!role || c.role === role) c.squash = 1; },
    destroy() {
      gone = true;
      cancelAnimationFrame(frame);
      sizes.disconnect();
      sight.disconnect();
      controls.dispose();
      habitat.removeEventListener('wheel', pageWheel, { capture: true });
      habitat.classList.remove('forest3d');
      canvas.remove();
      buttons.remove();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
