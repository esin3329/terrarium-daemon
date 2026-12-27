// A living creature: a rigged model that walks, eats, fights and faints.
import * as THREE from '../vendor/three.js';
import { cloneRig } from '../vendor/three.js';
import { tierOf } from '../assets.js';
import { V, loadCreature } from './kit.js';

const kinds = {
  PRODUCER: { pace: .34, home: .5, rest: [2, 6] }, GUARDIAN: { pace: .16, home: 0, rest: [3, 8] },
  PREDATOR: { pace: .55, home: 0, rest: [1.5, 5] }, DECOMPOSER: { pace: .2, home: 0, rest: [2, 5] },
};
const SCALE = .96;
const blob = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), f = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  f.addColorStop(0, '#000000b0'); f.addColorStop(.6, '#00000050'); f.addColorStop(1, '#00000000'); g.fillStyle = f; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const veil = new THREE.MeshStandardMaterial({ color: '#16302f', roughness: .7 });
const flat = new THREE.PlaneGeometry(1.15, 1.15).rotateX(-Math.PI / 2), halo = new THREE.RingGeometry(.5, .56, 48).rotateX(-Math.PI / 2);
const turnTo = (from, to, t) => { let d = (to - from) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return from + d * t; };

export class Creature {
  constructor(parent, role, { height, redraw = () => {}, shadows = true }) {
    Object.assign(this, { role, kind: kinds[role], height, redraw, shadows, yaw: 0, look: 0, wait: Math.random() * 3, home: V(0, 0, 0), goal: null, roam: .3, size: 1, shown: 0, alive: true });
    this.group = new THREE.Group();
    this.shade = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ map: blob, color: '#0c1a10', transparent: true, opacity: .5, depthWrite: false }));
    this.mark = new THREE.Mesh(halo, new THREE.MeshBasicMaterial({ color: '#fff3c0', transparent: true, opacity: .95, depthWrite: false }));
    // An unseen, generous target: small creatures stay easy to tap.
    this.hit = new THREE.Mesh(new THREE.CylinderGeometry(.46, .5, .95, 10).translate(0, .45, 0), new THREE.MeshBasicMaterial());
    this.hit.visible = false; this.hit.userData.creature = this;
    this.shade.position.y = .03; this.mark.position.y = .045; this.mark.visible = false; this.shade.renderOrder = 1; this.mark.renderOrder = 3;
    this.group.add(this.shade, this.mark, this.hit);
    parent.add(this.group);
  }
  async setLevel(level) {
    const tier = tierOf(level), grew = this.level && level > this.level;
    this.level = level;
    if (this.tier === tier) { if (grew) this.cheer(); return; }
    this.tier = tier;
    let file;
    try { file = await loadCreature(this.role, tier); }
    catch { if (this.tier === tier) this.tier = undefined; return; } // Try again on the next sync.
    if (this.tier !== tier || this.gone) return;
    this.rig?.removeFromParent();
    this.rig = cloneRig(file.scene);
    this.rig.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = this.shadows; o.frustumCulled = false; if (this.veiled) o.material = veil; } });
    this.mixer = new THREE.AnimationMixer(this.rig);
    this.actions = Object.fromEntries(file.animations.map(clip => {
      const action = this.mixer.clipAction(clip);
      if (['attack', 'hit', 'faint'].includes(clip.name)) { action.setLoop(THREE.LoopOnce); action.clampWhenFinished = true; }
      return [clip.name, action];
    }));
    this.current = null; this.group.add(this.rig); this.shown = grew ? .5 : 0;
    this.play(this.alive ? 'idle' : 'faint', 0);
    this.mixer.update(Math.random() * 2);
    if (grew) this.cheer();
    this.redraw();
  }
  play(name, fade = .18, speed = 1) {
    const next = this.actions?.[name] ?? this.actions?.idle;
    if (!next) return;
    next.timeScale = speed;
    if (next === this.current && next.loop !== THREE.LoopOnce) return;
    next.reset().setEffectiveWeight(1);
    if (this.current && this.current !== next) next.crossFadeFrom(this.current, fade);
    next.play(); this.current = next;
  }
  /** A single gesture, then back to standing. */
  gesture(name, speed = 1) {
    const clip = this.actions?.[name]?.getClip();
    if (!clip || !this.alive) return;
    this.current = this.current === this.actions[name] ? null : this.current;
    this.play(name, .08, speed); this.busy = clip.duration / speed * (name === 'cheer' ? 2 : 1); this.goal = null;
  }
  cheer() { this.gesture('cheer'); }
  faint() { this.alive = false; this.busy = 0; this.goal = null; this.play('faint', .1); this.fade = 1.6; }
  get focus() { return this.group.localToWorld(V(0, .38, 0)); }
  place(x, z, instant) {
    this.home.set(x, 0, z);
    if (instant || !this.placed) { this.group.position.set(x, this.height(x, z), z); this.placed = true; this.goal = null; }
    else this.goal = { x, z, brisk: true };
  }
  update(dt, life = {}) {
    if (!this.placed) return;
    const p = this.group.position, still = !dt;
    if (still && this.goal?.brisk) { p.set(this.goal.x, this.height(this.goal.x, this.goal.z), this.goal.z); this.goal = null; }
    if (still && !this.alive) this.shown = 0;
    if (this.busy > 0 && (this.busy -= dt) <= 0) this.play('idle', .25);
    const asleep = this.role === 'DECOMPOSER' && life.composting === false;
    if (dt && this.alive && !(this.busy > 0)) {
      if (asleep) this.play('sleep', .6);
      else if (this.goal) {
        const dx = this.goal.x - p.x, dz = this.goal.z - p.z, d = Math.hypot(dx, dz), pace = this.kind.pace * (this.goal.brisk ? Math.max(5, d * 3) : 1) * (this.role === 'PREDATOR' && life.hunting ? 1.35 : 1), step = pace * dt;
        if (d <= step) {
          p.x = this.goal.x; p.z = this.goal.z; this.goal = null; this.look = null; this.wait = this.kind.rest[0] + Math.random() * this.kind.rest[1];
          if (this.role === 'GUARDIAN' && life.grazing && this.roam || this.role === 'DECOMPOSER') this.gesture('eat'); else this.play('idle');
        } else { p.x += dx / d * step; p.z += dz / d * step; this.look = Math.atan2(dx, dz); this.play('walk', .2, Math.min(2.4, pace / this.kind.pace)); }
      } else if (this.roam && (this.wait -= dt) <= 0) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * this.roam;
        this.goal = { x: this.home.x + Math.sin(a) * r * (this.under ? 2.2 : 1), z: this.home.z + Math.cos(a) * r * (this.under ? .5 : 1) };
      } else this.play('idle');
    }
    this.up = dt ? (this.up ?? 0) + ((this.lifted ? .38 : 0) - (this.up ?? 0)) * Math.min(1, dt * 10) : this.lifted ? .38 : 0;
    p.y = this.height(p.x, p.z) + this.up;
    const face = this.look ?? this.rest ?? 0;
    this.yaw = dt ? turnTo(this.yaw, face, Math.min(1, dt * 7)) : face;
    if (this.fade > 0 && (this.fade -= dt) <= 0) this.fade = 0;
    const wanted = this.alive || this.fade > .35 ? 1 : 0;
    this.shown = dt ? this.shown + (wanted - this.shown) * Math.min(1, dt * 6) : wanted;
    if (this.rig) { this.rig.rotation.y = this.yaw; this.rig.scale.setScalar(Math.max(.0001, SCALE * this.size * this.shown)); this.rig.visible = this.shown > .02; if (dt) this.mixer.update(dt); }
    this.shade.material.opacity = .5 * this.shown;
  }
  remove() {
    this.gone = true; this.group.removeFromParent(); this.mixer?.stopAllAction();
    for (const part of [this.shade, this.mark, this.hit]) part.material.dispose();
    this.hit.geometry.dispose();
  }
}
