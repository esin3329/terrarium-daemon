// The game's own creature art, standing up inside the jar and always turned to the camera.
import * as THREE from '../vendor/three.js';
import { blocked, caveFloor, ground, rnd } from './world.js';

const kinds = {
  PRODUCER: { size: .8, speed: .22, hop: .05 },
  GUARDIAN: { size: .95, speed: .13, hop: .015 },
  PREDATOR: { size: 1, speed: .4, hop: .03 },
  DECOMPOSER: { size: .72, speed: .12, hop: .015 },
};
const tierOf = level => level >= 8 ? 3 : level >= 4 ? 2 : 1;

const cache = new Map();
function art(url) {
  if (!cache.has(url)) cache.set(url, new THREE.TextureLoader().loadAsync(url).then(map => {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    // Trim to the drawn pixels so feet touch the ground.
    const { width: w, height: h } = map.image, c = document.createElement('canvas'), s = 128;
    c.width = c.height = s;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(map.image, 0, 0, s, s);
    const px = g.getImageData(0, 0, s, s).data;
    let x0 = s, x1 = 0, y0 = s, y1 = 0;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (px[(y * s + x) * 4 + 3] > 100) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
    }
    const box = { u: x0 / s, v: 1 - y1 / s, w: (x1 - x0) / s, h: (y1 - y0) / s };
    return { map, box, ratio: box.w * w / (box.h * h) };
  }).catch(error => { cache.delete(url); throw error; }));
  return cache.get(url);
}

const plane = new THREE.PlaneGeometry(1, 1).translate(0, .5, 0);
const disc = new THREE.CircleGeometry(.5, 20).rotateX(-Math.PI / 2);
const ring = new THREE.RingGeometry(.52, .6, 32).rotateX(-Math.PI / 2);
const fruit = new THREE.IcosahedronGeometry(.055, 1);
const lamplight = new THREE.Color('#ffe9d2');
const asleep = new THREE.Color('#6f6a78');

export class Creature {
  constructor(scene, role, tint, redraw, others) {
    Object.assign(this, { role, kind: kinds[role], tint, redraw, under: role === 'DECOMPOSER', wait: rnd() * 3,
      face: 1, turn: 1, step: rnd() * 9, squash: 0, crowd: 1, w: 1, h: 1, x: 0, z: 2.3 });
    this.group = new THREE.Group();
    this.body = new THREE.Mesh(plane.clone(), new THREE.MeshBasicMaterial({ alphaTest: .4, side: THREE.DoubleSide, toneMapped: false }));
    this.body.visible = false;
    this.body.userData.creature = this;
    this.shade = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ color: '#0a1a08', transparent: true, opacity: .34, depthWrite: false }));
    this.mark = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: '#fff3a6', transparent: true, opacity: .95, depthWrite: false }));
    this.mark.visible = false;
    this.group.add(this.body, this.shade, this.mark);
    if (role === 'GUARDIAN') {
      this.berry = new THREE.Mesh(fruit, new THREE.MeshBasicMaterial({ color: '#ff5a5f' }));
      this.berry.visible = false;
      scene.add(this.berry);
    }
    // Settle on the emptiest of a few free spots.
    let best = -1;
    for (let i = 0; i < 80 && !this.under; i++) {
      const x = (rnd() - .5) * 5, z = rnd() * 3.4 - 1;
      if (!this.allowed(x, z)) continue;
      const space = Math.min(9, ...others.filter(o => !o.under).map(o => Math.hypot(o.x - x, (o.z - z) * .6)));
      if (space > best) [best, this.x, this.z] = [space, x, z];
    }
    scene.add(this.group);
  }

  async setLevel(level) {
    const tier = tierOf(level);
    const grew = this.level && level > this.level;
    this.level = level;
    if (grew) this.squash = 1;
    if (this.tier === tier) return;
    this.tier = tier;
    let look;
    try {
      look = await art('assets/creatures/' + this.role.toLowerCase() + (tier > 1 ? '-' + tier : '') + '.webp');
    } catch {
      if (this.tier === tier) this.tier = undefined; // Try again on the next sync.
      return;
    }
    if (this.tier !== tier) return;
    const { map, box, ratio } = look;
    this.body.material.map = map;
    this.body.material.needsUpdate = true;
    const uv = this.body.geometry.attributes.uv;
    [[0, 1], [1, 1], [0, 0], [1, 0]].forEach(([u, v], i) => uv.setXY(i, box.u + u * box.w, box.v + v * box.h));
    uv.needsUpdate = true;
    this.height = this.kind.size * (1 + (tier - 1) * .2) / Math.max(1, ratio / 1.25);
    this.ratio = ratio;
    this.body.visible = true;
    this.redraw();
  }

  get focus() { return new THREE.Vector3(this.x, this.group.position.y + this.h * .5, this.z); }
  floor(x, z) { return this.under ? caveFloor(Math.min(2.7, Math.hypot(x, z))) + .02 : ground(x, z); }
  // Keep wide wings and tails inside the glass.
  get reach() { return 2.95 - this.w * .45; }
  allowed(x, z) {
    return this.under ? Math.abs(x) < .62 && z > 2.12 && Math.hypot(x, z) < 2.62 :
      !blocked(x, z) && Math.hypot(x, z) < this.reach;
  }
  choose(others) {
    for (let i = 0; i < 12; i++) {
      const x = this.under ? (rnd() - .5) * 1.2 : this.x + (rnd() - .5) * 3;
      const z = this.under ? 2.15 + rnd() * .4 : this.z + (rnd() - .5) * 2.2;
      let clear = this.under || others.every(o => o === this || o.under || Math.hypot(o.x - x, o.z - z) > (o.w + this.w) * .42);
      for (let t = .1; t <= 1; t += .1) clear &&= this.allowed(this.x + (x - this.x) * t, this.z + (z - this.z) * t);
      if (clear) return { x, z };
    }
    return null;
  }

  // Neighbours drift apart so nobody stands hidden behind somebody else.
  makeRoom(dt, others) {
    for (const o of others) {
      if (o === this || o.under) continue;
      const dx = this.x - o.x, dz = this.z - o.z, d = Math.hypot(dx, dz) || .01, gap = (this.w + o.w) * .42;
      if (d >= gap) continue;
      const push = Math.min(.5, gap - d) * dt / d, x = this.x + (dx || .01) * push, z = this.z + dz * push;
      if (this.allowed(x, z)) [this.x, this.z] = [x, z];
    }
  }

  update(dt, camera, life, others) {
    const resting = this.under && !life.composting;
    if (dt && !this.under) this.makeRoom(dt, others);
    let moving = false;
    if (dt && !resting && (this.wait -= dt) <= 0) {
      this.goal ??= this.choose(others);
      if (!this.goal) this.wait = 1;
      else {
        const dx = this.goal.x - this.x, dz = this.goal.z - this.z, d = Math.hypot(dx, dz);
        const pace = this.role === 'PREDATOR' && !life.hunting ? .4 : 1;
        const s = this.kind.speed * pace * dt;
        if (d <= Math.max(s, this.berry?.visible ? this.w * .4 : 0)) {
          if (this.berry?.visible) this.squash = .7;
          this.goal = null;
          this.wait = 1.5 + rnd() * 4;
        } else {
          this.x += dx / d * s; this.z += dz / d * s; moving = true;
          const e = camera.matrixWorld.elements, across = dx * e[0] + dz * e[2];
          if (Math.abs(across) > .08 * d) this.face = Math.sign(across);
        }
      }
    }
    if (this.berry) {
      this.berry.visible = !!this.goal && life.grazing;
      if (this.goal) this.berry.position.set(this.goal.x, ground(this.goal.x, this.goal.z) + .06, this.goal.z);
    }
    this.h = (this.height ?? 1) * this.crowd;
    this.w = this.h * (this.ratio ?? 1);
    const far = Math.hypot(this.x, this.z);
    if (!this.under && far > this.reach) { this.x *= this.reach / far; this.z *= this.reach / far; }
    this.step += dt * (moving ? 7 : 2);
    this.squash = dt ? Math.max(0, this.squash - dt * 2.2) : 0;
    const bounce = Math.sin(this.squash * 9) * this.squash * .16;
    const breath = moving || resting ? 0 : Math.sin(this.step) * .015;
    this.group.position.set(this.x, this.floor(this.x, this.z), this.z);
    this.body.rotation.y = Math.atan2(camera.position.x - this.x, camera.position.z - this.z);
    this.body.position.y = (moving ? Math.abs(Math.sin(this.step)) * this.kind.hop : 0) - .02;
    this.turn = dt ? this.turn + (this.face - this.turn) * Math.min(1, dt * 9) : this.face;
    const flip = Math.abs(this.turn) < .12 ? .12 : this.turn;
    this.body.scale.set(this.w * (1 - bounce) * flip, this.h * (1 + bounce + breath), 1);
    this.shade.position.y = .035;
    this.shade.scale.set(this.w * .85, 1, this.w * .45);
    this.mark.position.y = .05;
    this.mark.scale.setScalar(this.w * .95);
    const color = this.body.material.color.copy(this.tint);
    if (this.under) color.lerp(lamplight, .8);
    if (resting) color.multiply(asleep);
  }

  remove() {
    this.group.removeFromParent();
    this.berry?.removeFromParent();
    this.berry?.material.dispose();
    this.body.geometry.dispose();
    for (const part of [this.body, this.shade, this.mark]) part.material.dispose();
  }
}
