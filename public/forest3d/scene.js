// The whole game world in 3D. Loaded on demand by ../forest3d.js.
// One room, three sets: the home terrarium (observe and edit), the arena and the codex cabinet.
import * as THREE from '../vendor/three.js';
import { OrbitControls } from '../vendor/three.js';
import { createArena } from './arena.js';
import { Creature } from './creature.js';
import { createExhibit } from './exhibit.js';
import { COLS, ROWS, cave, cellAt, createIsland } from './island.js';
import { V, lite, loadScenery, time } from './kit.js';
import { createRoom } from './room.js';

const FRAME_MS = 1000 / 30; // Enough for wandering creatures, and kind to batteries.
const box = (x, y0, y1, z0, z1) => [-x, x].flatMap(a => [y0, y1].flatMap(b => [z0, z1].map(c => V(a, b, c))));
const boardBox = box(3.35, 0, .55, -2.1, 2.1);
const views = {
  whole: { label: '전체', dir: [.5, .3, 1], tall: [.2, .3, 1], points: [...box(4.3, -2.5, 3.5, -4.3, 2.6), V(-4.3, 5.2, -.86), V(4.3, 5.2, -.86)] },
  forest: { label: '숲', dir: [-.22, .52, 1], tall: [-.12, .62, 1], points: box(3.1, 0, 2.1, -2.9, 1.9) },
  soil: { label: '땅속', dir: [.16, .1, 1], tall: [.1, .1, 1], points: box(1.95, -2.1, -.4, 2, 2.3) },
};
const tones = { PRODUCER: '#a4e37c', PREDATOR: '#ffab6b', GUARDIAN: '#9fd2ff', front: '#f2cf7a', empty: '#f4ffee' };

/** Reads light, sky, growth and food-chain state from the habitat element the flat scene also uses. */
export async function createForest(habitat, { pick, lost }) {
  const kit = await loadScenery();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  const canvas = renderer.domElement, frameBox = document.getElementById('frame'), board = document.getElementById('board');
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false;
  canvas.style.display = ''; // three.js sets it inline; the stylesheet decides when the canvas shows.
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', '3D 테라리움. 끌거나 화살표 키로 돌리고, 휠이나 더하기·빼기 키로 확대해요.');

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, .3, 160);
  const room = createRoom(scene, renderer), home = new THREE.Group();
  scene.add(home); room.tray(home);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: .1, enablePan: false, minPolarAngle: .25, maxPolarAngle: 1.62, rotateSpeed: .7 });

  const buttons = document.createElement('div'), pops = document.createElement('div');
  buttons.id = 'forest-views'; pops.id = 'pops'; pops.setAttribute('aria-hidden', 'true');
  buttons.setAttribute('role', 'group'); buttons.setAttribute('aria-label', '보는 위치');
  for (const [name, { label }] of Object.entries(views)) {
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.view = name; button.textContent = label;
    button.addEventListener('click', () => look(name));
    buttons.append(button);
  }
  habitat.prepend(canvas); habitat.append(pops, buttons);

  let mode = 'observe', island = null, residents = [], view = 'whole', trip = null, follow = null, dirty = true, stale = true, mine = 'left';
  let busyUntil = 0, casting = true; // Full frame rate while a hand is on the glass.
  const still = () => habitat.classList.contains('still'), redraw = () => { dirty = stale = true; };
  const arena = createArena(scene, kit, room, { redraw, shadows: () => casting, pop }), exhibit = createExhibit(scene, { redraw });

  /* ---------- camera ---------- */
  const free = { x: 0, y: 0, w: 1, h: 1 }, shift = { x: 0, y: 0 };
  function measure() {
    const outer = habitat.getBoundingClientRect(), r = frameBox.getBoundingClientRect();
    Object.assign(free, { x: r.left - outer.left, y: r.top - outer.top, w: Math.max(80, r.width), h: Math.max(80, r.height) });
  }
  const offset = () => { const w = habitat.clientWidth, h = habitat.clientHeight; camera.setViewOffset(w, h, shift.x, shift.y, w, h); };
  const wantedShift = () => ({ x: habitat.clientWidth / 2 - free.x - free.w / 2, y: habitat.clientHeight / 2 - free.y - free.h / 2 });
  /** The nearest camera along `dir` that keeps every point inside the free part of the screen. */
  function fit(points, dir, margin = 1.05) {
    const back = V(...dir).normalize(), right = V(0, 1, 0).cross(back).normalize(), up = back.clone().cross(right);
    const t = Math.tan(camera.fov * Math.PI / 360) / margin, h = habitat.clientHeight || 1, axis = (a, k) => {
      let hi = -Infinity, lo = Infinity;
      for (const p of points) { const s = p.dot(a), d = -p.dot(back); hi = Math.max(hi, s - k * d); lo = Math.min(lo, s + k * d); }
      return [(hi + lo) / 2, (hi - lo) / 2 / k];
    };
    const [cx, dx] = axis(right, t * free.w / h), [cy, dy] = axis(up, t * free.h / h), reach = Math.max(dx, dy);
    const depth = points.reduce((sum, p) => sum + p.dot(back), 0) / points.length;
    const at = right.multiplyScalar(cx).addScaledVector(up, cy);
    return { target: at.clone().addScaledVector(back, depth), eye: at.addScaledVector(back, reach) };
  }
  function fly({ target, eye }, instant) {
    const reach = eye.distanceTo(target);
    controls.minDistance = Math.min(3.2, reach); controls.maxDistance = reach * 1.6;
    scene.fog.near = reach + 16; scene.fog.far = reach + 62;
    dirty = true;
    if (instant || still()) {
      controls.target.copy(target); camera.position.copy(eye); Object.assign(shift, wantedShift()); offset(); trip = null;
    } else trip = { t: 0, a: controls.target.clone(), b: target, p: camera.position.clone(), q: eye, s: { ...shift } };
  }
  const tall = () => free.w < free.h * .9;
  function frame(instant) {
    if (mode === 'arena') fly(fit(arena.bounds(), tall() ? [mine === 'right' ? 1 : -1, .95, .12] : [0, .72, 1]), instant);
    else if (mode === 'codex') fly(fit(exhibit.bounds(), [.12, .24, 1]), instant);
    else if (mode === 'editor') fly(fit(boardBox, tall() ? [0, 1.5, 1] : [0, 1.12, 1]), instant);
    else if (follow) aim(follow, instant);
    else { const v = views[view ?? 'whole']; fly(fit(v.points, tall() ? v.tall : v.dir), instant); }
  }
  const mark = name => { for (const b of buttons.children) b.setAttribute('aria-pressed', String(b.dataset.view === name)); };
  const single = creature => { for (const c of residents) c.mark.visible = c === creature; };
  function look(name, instant) { view = name; follow = null; mark(name); single(null); frame(instant); }
  function aim(c, instant) {
    const p = c.focus, r = .85 + c.tier * .16;
    fly(fit(box(r, -.5, r, -.4, .4).map(q => q.add(p)), c.under ? [.12, .1, 1] : [p.x * .1, .42, 1]), instant);
    controls.minDistance = 2;
  }
  function focus(role, id) {
    const c = residents.find(o => o.role === role && o.id === id) ?? residents.find(o => o.role === role);
    if (!c || mode !== 'observe') return;
    follow = c; view = null; mark(); single(c);
    if (!still() && !c.busy) c.gesture('cheer');
    aim(c);
  }
  const touched = () => { trip = null; view = null; mark(); };
  controls.addEventListener('start', () => { busyUntil = Infinity; });
  controls.addEventListener('end', () => { busyUntil = performance.now() + 700; });
  controls.addEventListener('change', () => { dirty = true; });
  canvas.addEventListener('keydown', e => {
    const turn = { ArrowLeft: [-.14, 0], ArrowRight: [.14, 0], ArrowUp: [0, -.1], ArrowDown: [0, .1] }[e.key], zoom = { '+': .88, '=': .88, '-': 1.14 }[e.key];
    if (!turn && !zoom) return;
    e.preventDefault(); touched();
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    if (turn) { s.theta += turn[0]; s.phi = Math.min(controls.maxPolarAngle, Math.max(controls.minPolarAngle, s.phi + turn[1])); }
    else s.radius = Math.min(controls.maxDistance, Math.max(controls.minDistance, s.radius * zoom));
    camera.position.setFromSpherical(s).add(controls.target); dirty = true; busyUntil = performance.now() + 500;
  });

  /* ---------- picking ---------- */
  const ray = new THREE.Raycaster(), at = new THREE.Vector2();
  let down = null;
  function hit(e) {
    const list = mode === 'observe' ? residents : mode === 'codex' ? exhibit.creatures : [];
    if (!list.length) return;
    const r = canvas.getBoundingClientRect();
    at.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2);
    ray.setFromCamera(at, camera);
    // Hidden meshes are still tested here: the raycaster looks at layers, not at `visible`.
    return ray.intersectObjects(list.map(c => c.hit), false)[0]?.object.userData.creature;
  }
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointercancel', () => { down = null; });
  canvas.addEventListener('pointerup', e => {
    const tapped = down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 7 && hit(e);
    down = null;
    if (!tapped) return;
    if (mode === 'codex') exhibit.tap(tapped); else pick(tapped.role, tapped.id);
  });
  // A tap must not stop the camera halfway; only a real drag or zoom takes over from it.
  canvas.addEventListener('pointermove', e => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) >= 7) touched(); });
  canvas.addEventListener('wheel', touched, { passive: true });
  canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !e.buttons) canvas.classList.toggle('over-creature', !!hit(e)); });

  /* ---------- content ---------- */
  function sync(next, colonyLevel) {
    if (island?.biome !== next.biomeId) {
      island?.group.removeFromParent();
      const old = island; island = createIsland(kit, next.biomeId); home.add(island.group);
      if (old) old.group.traverse(o => { if (o.isInstancedMesh) o.dispose(); });
      for (const c of residents) { c.group.removeFromParent(); if (!c.under) c.height = island.height; island.group.add(c.group); }
      island.group.add(room.lamp);
    }
    const wanted = [...next.units, { id: '', role: 'DECOMPOSER', level: colonyLevel }], spare = new Set(residents);
    const take = test => { for (const c of spare) if (test(c)) { spare.delete(c); return c; } };
    // Coordinates are part of an id, so a moved unit is the leftover one of its kind.
    const kept = wanted.map(u => take(c => c.role === u.role && c.id === u.id));
    residents = wanted.map((u, i) => {
      const under = u.role === 'DECOMPOSER', c = kept[i] ?? take(o => o.role === u.role) ?? new Creature(island.group, u.role, { height: under ? () => cave.y : island.height, redraw, shadows: casting });
      c.id = u.id; c.under = under; c.cell = under ? -1 : u.y * COLS + u.x;
      const [x, z] = under ? [0, (cave.z[0] + cave.z[1]) / 2] : cellAt(u.x, u.y);
      if (c.home.x !== x || c.home.z !== z || !c.placed) c.place(x, z, !c.placed || still());
      c.setLevel(u.level);
      return c;
    });
    for (const c of spare) { if (follow === c) { follow = null; view = 'whole'; mark(view); if (mode === 'observe') frame(); } c.remove(); }
    calm(); redraw();
  }
  const calm = () => { for (const c of residents) { c.roam = mode === 'editor' ? 0 : .3; if (mode === 'editor') { c.look = 0; if (c.goal && !c.goal.brisk || Math.hypot(c.group.position.x - c.home.x, c.group.position.z - c.home.z) > .05) c.goal = { x: c.home.x, z: c.home.z, brisk: true }; } } };

  function show(next) {
    const to = ['editor', 'arena', 'codex'].includes(next) ? next : 'observe', cut = (to === 'arena' || to === 'codex' ? to : 'home') !== (mode === 'arena' || mode === 'codex' ? mode : 'home');
    const same = to === mode; mode = to;
    home.visible = room.weather.visible = to === 'observe' || to === 'editor'; arena.group.visible = to === 'arena'; exhibit.group.visible = to === 'codex';
    room.shadowArea(to === 'arena' ? 9.5 : to === 'codex' ? 5 : 6.4); room.setTable(to === 'arena' ? 14 : to === 'codex' ? 6.5 : 9);
    if (to !== 'observe') follow = null;
    buttons.hidden = to !== 'observe';
    calm(); pops.replaceChildren(); measure();
    if (cut) { room.jump = true; if (!still()) canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' }); }
    if (to !== 'editor') for (const cell of board.children) cell.removeAttribute('style');
    if (!same && to === 'observe') look('whole', cut); else frame(cut);
    redraw();
  }

  /* ---------- things drawn over the canvas ---------- */
  const spot = V(0, 0, 0);
  function project(p) { spot.copy(p).project(camera); return [(spot.x + 1) / 2 * habitat.clientWidth, (1 - spot.y) / 2 * habitat.clientHeight]; }
  function pop(p, text, kind) {
    if (still()) return;
    const el = document.createElement('span'), [x, y] = project(p);
    el.className = 'pop ' + kind; el.textContent = text; el.style.left = x + 'px'; el.style.top = y + 'px';
    pops.append(el);
    el.animate([{ opacity: 0, transform: 'translate(-50%,-20%) scale(.7)' }, { opacity: 1, transform: 'translate(-50%,-90%) scale(1.12)', offset: .2 }, { opacity: 1, transform: 'translate(-50%,-120%)', offset: .7 }, { opacity: 0, transform: 'translate(-50%,-170%)' }], { duration: 900 }).onfinish = () => el.remove();
  }
  /** The real board buttons sit exactly over the cells they stand for. */
  function layBoard() {
    const outer = habitat.getBoundingClientRect(), host = board.getBoundingClientRect(), ox = host.left - outer.left, oy = host.top - outer.top;
    [...board.children].forEach((cell, i) => {
      const [cx, cz] = cellAt(i % COLS, Math.floor(i / COLS)), q = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([a, b]) => { const x = cx + a * 1.06, z = cz + b; return project(V(x, island.height(x, z), z)); });
      const xs = q.map(p => p[0]), ys = q.map(p => p[1]), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
      Object.assign(cell.style, { left: x - ox + 'px', top: y - oy + 'px', width: w + 'px', height: h + 'px', zIndex: String(Math.floor(i / COLS)) });
    });
  }
  function tint() {
    const { uTone, uFill } = island.tiles.material.uniforms, by = new Map(residents.map(c => [c.cell, c]));
    [...board.children].forEach((cell, i) => {
      const c = by.get(i), has = name => cell.classList.contains(name), hot = has('drop') || cell.matches(':hover,:focus-visible');
      uTone.value[i].set(c ? tones[c.role] : i % COLS === 0 ? tones.front : tones.empty);
      uFill.value[i] = has('selected') ? .5 : hot ? .42 : c ? .24 : .07;
      if (c) c.lifted = has('moving');
    });
  }

  let ratio = Math.min(devicePixelRatio, lite ? 1.75 : 2);
  function resize() {
    const { clientWidth: w, clientHeight: h } = habitat;
    if (!w || !h) return;
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    camera.aspect = w / h; room.pointSize(h * ratio * .11);
    measure(); frame(true); dirty = true;
  }

  /* ---------- the loop ---------- */
  let gone = false, handle, last = 0, drawn = 0, spent = 0, samples = 0, first = true, seen = '', count = 0;
  const visible = () => !document.hidden && habitat.clientWidth > 0;
  function tick(now) {
    handle = requestAnimationFrame(tick);
    if (!visible() || !island) { last = 0; return; }
    const lively = now < busyUntil || trip || mode === 'arena' && arena.busy;
    if (now - drawn < FRAME_MS - 3 && !lively) return;
    const { light = 'day', sky = 'clear', growth = 'young' } = habitat.dataset, has = name => habitat.classList.contains(name);
    const state = { light, sky, growth, lamp: room.lampTint, grazing: has('grazing'), hunting: has('hunting'), composting: !habitat.querySelector('[data-role=DECOMPOSER]').classList.contains('dormant') };
    const paused = still(), signature = JSON.stringify([light, sky, growth, state.composting, paused, mode === 'editor' && [...board.children].map(c => c.className + c.matches(':hover,:focus-visible'))]);
    if (signature !== seen) { seen = signature; dirty = stale = true; }
    controls.update();
    if (paused && !dirty) { drawn = now; return; } // With motion off, draw only when something changed.
    dirty = false;
    const gap = last ? Math.min(.1, Math.max(0, (now - last) / 1000)) : 0;
    adapt(last ? now - last : 0, paused || lively);
    last = drawn = now;
    const dt = paused ? 0 : gap, ease = first || paused || room.jump ? 1 : 1 - Math.exp(-gap * 3.5);
    room.jump = false; time.value += dt;
    if (home.visible) {
      const u = island.tiles.material.uniforms.uShow; u.value += ((mode === 'editor' ? 1 : 0) - u.value) * ease; island.tiles.visible = u.value > .02;
      if (mode === 'editor') tint(); else for (const c of residents) c.lifted = false;
      stale = island.update(state, ease) || stale;
      for (const c of residents) c.update(dt, state);
    }
    stale = room.update(state, ease, mode === 'observe' ? 0 : 1) || stale;
    stale = arena.update(dt, state, ease) || stale;
    if (exhibit.group.visible) exhibit.update(dt);
    if (trip) {
      trip.t = Math.min(1, trip.t + gap / .95);
      const e = trip.t < .5 ? 4 * trip.t ** 3 : 1 - (2 - 2 * trip.t) ** 3 / 2, s = wantedShift();
      if (follow) { const f = follow.focus, move = f.clone().sub(trip.f ?? f); trip.f = f; trip.b.add(move); trip.q.add(move); }
      controls.target.lerpVectors(trip.a, trip.b, e); camera.position.lerpVectors(trip.p, trip.q, e);
      shift.x = trip.s.x + (s.x - trip.s.x) * e; shift.y = trip.s.y + (s.y - trip.s.y) * e; offset();
      if (trip.t === 1) trip = null;
      camera.lookAt(controls.target);
    } else if (follow) {
      const f = follow.focus, move = f.clone().sub(follow.seen ?? f); follow.seen = f;
      controls.target.add(move); camera.position.add(move);
    }
    if (follow) follow.seen = follow.focus;
    if (stale || casting && !paused && ++count % (lite ? 3 : 2) === 0) { renderer.shadowMap.needsUpdate = true; stale = false; }
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
    if (mode === 'editor') layBoard();
    if (first) { first = false; habitat.classList.add('forest3d'); document.body.classList.add('in3d'); requestAnimationFrame(resize); }
  }
  // Trade sharpness, then moving shadows, for smoothness. Very long gaps mean the browser is throttling, not the GPU.
  function adapt(ms, skip) {
    if (skip || !ms || ms > 200) return;
    spent += ms;
    if (++samples < 75) return;
    if (spent / samples > 44) {
      if (ratio > 1) { ratio = Math.max(1, ratio - .35); renderer.setPixelRatio(ratio); room.pointSize(habitat.clientHeight * ratio * .11); }
      else if (casting) { casting = false; for (const c of residents) { c.shadows = false; c.rig?.traverse(o => { if (o.isMesh) o.castShadow = false; }); } stale = true; }
    }
    spent = samples = 0;
  }

  const sizes = new ResizeObserver(resize); sizes.observe(habitat); sizes.observe(frameBox);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (!gone) lost(); }); // destroy() releases the context too.
  room.setTable(9); measure(); resize(); mark('whole');
  handle = requestAnimationFrame(tick);

  return {
    sync, focus, show,
    exhibit: (role, found) => exhibit.show(role, found),
    battle(event, ...args) {
      if (event === 'viewer') { mine = args[0]; if (mode === 'arena') frame(); return; }
      arena[event](...args); redraw();
      if (event === 'deploy' && mode === 'arena') frame(true);
    },
    celebrate(role) { if (!still()) for (const c of residents) if (!role || c.role === role) c.cheer(); },
    destroy() {
      gone = true;
      cancelAnimationFrame(handle); sizes.disconnect(); controls.dispose(); room.destroy();
      for (const cell of board.children) cell.removeAttribute('style');
      habitat.classList.remove('forest3d'); document.body.classList.remove('in3d');
      canvas.remove(); buttons.remove(); pops.remove();
      renderer.dispose(); renderer.forceContextLoss();
    },
  };
}
