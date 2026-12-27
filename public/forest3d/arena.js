// Two terrariums set face to face. Units stand on their real cells and every logged hit is played out.
import * as THREE from '../vendor/three.js';
import { COLS, ROWS, createIsland } from './island.js';
import { Creature } from './creature.js';
import { V } from './kit.js';

const GAP = 4.35; // half the distance between island centres
const shots = { PRODUCER: '#c9f27a', PREDATOR: '#ffa53d', GUARDIAN: '#b9e6ff', counter: '#7fdcff' };

export function createArena(scene, kit, room, { redraw, pop, shadows }) {
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const sides = {}, team = { left: new Map(), right: new Map() }, ball = new THREE.IcosahedronGeometry(1, 2);
  let flying = [], paused = false, running = false;

  /* health bars: one draw call for both teams */
  const most = COLS * ROWS * 2, quad = new THREE.InstancedBufferGeometry(); quad.index = new THREE.PlaneGeometry(1, 1).index;
  quad.attributes.position = new THREE.PlaneGeometry(1, 1).attributes.position; quad.attributes.uv = new THREE.PlaneGeometry(1, 1).attributes.uv;
  const barAt = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3), barInfo = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3);
  quad.setAttribute('at', barAt); quad.setAttribute('info', barInfo); quad.instanceCount = 0;
  const bars = new THREE.Mesh(quad, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false,
    vertexShader: 'attribute vec3 at,info; varying vec2 q; varying vec3 k; void main(){ q=uv; k=info; vec4 m=viewMatrix*modelMatrix*vec4(at,1.); m.xy+=position.xy*vec2(.74,.115)*step(.001,info.x); gl_Position=projectionMatrix*m; }',
    fragmentShader: `varying vec2 q; varying vec3 k; void main(){ vec2 p=(q-.5)*vec2(.74,.115); vec2 d=abs(p)-vec2(.3125,0.); float r=length(max(d,0.)); if(r>.0575) discard;
      vec3 fill=k.z<.5?vec3(.32,.78,.5):vec3(.93,.45,.25); float x=(q.x-.5)*.74/.7+.5; vec3 c=r>.041?vec3(.05,.1,.1):x<k.x?fill*(.85+.4*q.y):x<k.y?vec3(1.,.93,.75):vec3(.16,.22,.22); gl_FragColor=vec4(c,.95);
      #include <colorspace_fragment>
    }` }));
  bars.frustumCulled = false; bars.renderOrder = 20; group.add(bars);

  /* sparks */
  const many = 160, sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(.05), new THREE.MeshBasicMaterial({ toneMapped: false }), many), bits = Array.from({ length: many }, () => ({ t: 0, p: V(0, 0, 0), v: V(0, 0, 0) }));
  sparks.frustumCulled = false; group.add(sparks); for (let i = 0; i < many; i++) sparks.setColorAt(i, new THREE.Color());
  let next = 0; const m4 = new THREE.Matrix4(), tint = new THREE.Color();
  function burst(at, color, n, force = 1.6) { for (let i = 0; i < n; i++) { const b = bits[next]; b.t = .5 + Math.random() * .35; b.p.copy(at); b.v.set((Math.random() - .5) * 2, Math.random() * 1.6 + .4, (Math.random() - .5) * 2).multiplyScalar(force); sparks.setColorAt(next, tint.set(color)); next = (next + 1) % many; } sparks.instanceColor.needsUpdate = true; }

  function clear() {
    for (const side of ['left', 'right']) { for (const u of team[side].values()) u.creature.remove(); team[side].clear(); }
    for (const s of flying) s.mesh.removeFromParent();
    flying = []; running = paused = false; quad.instanceCount = 0; for (const b of bits) b.t = 0;
  }
  function deploy(side, board) {
    const mirror = side === 'left' ? -1 : 1, at = side === 'left' ? -GAP : GAP;
    if (sides[side]?.island.biome !== board.biomeId) {
      sides[side]?.holder.removeFromParent();
      const holder = new THREE.Group(), island = createIsland(kit, board.biomeId);
      holder.position.x = at; holder.add(island.group); room.tray(holder); group.add(holder); sides[side] = { holder, island };
      island.tiles.visible = true; island.tiles.material.uniforms.uShow.value = .5;
    }
    const { holder, island } = sides[side], tone = side === 'left' ? '#a5e8c5' : '#ffc39a', { uTone, uFill } = island.tiles.material.uniforms;
    uTone.value.forEach(c => c.set(tone)); uFill.value.fill(.03);
    for (const unit of board.units) {
      const p = island.point(unit.x, unit.y, mirror), cell = unit.y * COLS + (mirror < 0 ? COLS - 1 - unit.x : unit.x);
      uFill.value[cell] = .28;
      const creature = new Creature(holder, unit.role, { height: island.height, redraw, shadows: shadows() });
      Object.assign(creature, { roam: 0, rest: (Math.PI / 2 - .5) * -mirror, look: null }); creature.yaw = creature.rest;
      creature.place(p.x, p.z, true); creature.setLevel(unit.level);
      team[side].set(unit.id, { creature, hp: 1, seen: 1, tall: unit.level >= 8 ? 1.32 : unit.level >= 4 ? 1.08 : .92 });
    }
    running = true; redraw();
  }
  function strike(from, to, damage, reflected, speed) {
    const a = team[from.side].get(from.id), b = team[to.side].get(to.id);
    if (!a || !b) return;
    const role = a.creature.role;
    a.creature.gesture('attack', Math.min(3, 1.1 * speed));
    launch(a, b, shots[role], .16 / speed, .3 / speed, role === 'PREDATOR' ? .1 : .08, () => {
      if (b.creature.alive) b.creature.gesture('hit', Math.min(3, 1.2 * speed));
      burst(b.creature.focus, shots[role], 9); pop(b.creature.focus.add(V(0, .55, 0)), '−' + damage, 'hit');
      if (reflected > 0) launch(b, a, shots.counter, 0, .26 / speed, .07, () => { burst(a.creature.focus, shots.counter, 7); pop(a.creature.focus.add(V(0, .55, 0)), '반사 −' + reflected, 'counter'); });
    });
  }
  function launch(a, b, color, delay, span, r, land) {
    const mesh = new THREE.Mesh(ball, new THREE.MeshBasicMaterial({ color, toneMapped: false })); mesh.scale.setScalar(r); mesh.visible = false; group.add(mesh);
    flying.push({ mesh, a, b, t: -delay, span, land, r });
  }
  function health(side, id, share) {
    const u = team[side].get(id); if (!u) return;
    u.hp = share; if (share <= 0 && u.creature.alive) { burst(u.creature.focus, '#fff0c0', 16, 2); u.creature.faint(); }
    redraw();
  }
  function finish(winner) { for (const u of team[winner].values()) if (u.creature.alive) { u.creature.busy = 0; u.creature.gesture('cheer'); u.creature.busy = 6; } }

  const from = V(0, 0, 0), to = V(0, 0, 0);
  function update(dt, state, ease) {
    if (!group.visible) return false;
    const step = paused ? 0 : dt; let moved = false, n = 0;
    for (const { island } of Object.values(sides)) moved = island.update({ ...state, growth: 'bloom' }, ease) || moved;
    for (const side of ['left', 'right']) for (const u of team[side].values()) {
      if (!paused || !dt) u.creature.update(step);
      u.seen = dt ? Math.max(u.hp, u.seen - step * .9) : u.hp;
      const p = u.creature.focus; barAt.setXYZ(n, p.x, p.y - .38 + u.tall, p.z); barInfo.setXYZ(n++, u.creature.alive ? u.hp : 0, u.seen, side === 'left' ? 0 : 1);
    }
    quad.instanceCount = n; barAt.needsUpdate = barInfo.needsUpdate = true;
    flying = flying.filter(s => {
      s.t += step; if (s.t < 0) return true;
      const k = Math.min(1, s.t / s.span); from.copy(s.a.creature.focus); to.copy(s.b.creature.focus);
      s.mesh.visible = true; s.mesh.position.lerpVectors(from, to, k); s.mesh.position.y += Math.sin(k * Math.PI) * Math.min(1.5, from.distanceTo(to) * .16); s.mesh.scale.setScalar(s.r * (1 + .35 * Math.sin(k * 20)));
      if (step && Math.random() < .7) burst(s.mesh.position, s.mesh.material.color, 1, .25);
      if (k < 1) return true;
      s.mesh.removeFromParent(); s.mesh.material.dispose(); s.land(); return false;
    });
    bits.forEach((b, i) => { if (b.t > 0) { b.t -= step; b.v.y -= step * 4.5; b.p.addScaledVector(b.v, step); } const k = Math.max(0, b.t) * 1.7; sparks.setMatrixAt(i, m4.makeScale(k, k, k).setPosition(b.p)); });
    sparks.instanceMatrix.needsUpdate = true;
    return moved;
  }
  return {
    group, clear, deploy, strike, health, finish, update,
    pause(value) { paused = value; }, get running() { return running; }, get busy() { return running && !paused; },
    /** Everyone's cells and a little air, or both whole boards while nobody is there. */
    bounds() {
      const homes = ['left', 'right'].flatMap(side => [...team[side].values()].map(u => ({ x: u.creature.home.x + (side === 'left' ? -GAP : GAP), z: u.creature.home.z })));
      if (!homes.length) return [-1, 1].flatMap(s => [-2.3, 2.3].flatMap(z => [V(s * (GAP + 3.5), 0, z), V(s * (GAP + 3.5), 1.2, z)]));
      return homes.flatMap(({ x, z }) => [-.75, .75].flatMap(a => [V(x + a, 0, z + .7), V(x + a, 1.45, z - .5)]));
    },
  };
}
