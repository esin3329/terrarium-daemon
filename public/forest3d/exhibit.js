// The codex cabinet: one species, three growth forms, each on its own plinth.
import * as THREE from '../vendor/three.js';
import { Creature } from './creature.js';
import { V, sheet } from './kit.js';

const LEVELS = [1, 4, 8], AT = [-1.75, 0, 1.85], FLOOR = -2.62;
export function createExhibit(scene, { redraw }) {
  const group = new THREE.Group(), wood = new THREE.MeshStandardMaterial({ color: '#6a4632', roughness: .55 }), brass = new THREE.MeshStandardMaterial({ color: '#c79a4a', metalness: .8, roughness: .32 }), moss = new THREE.MeshStandardMaterial({ color: '#6f8f45', roughness: 1 });
  group.visible = false; scene.add(group);
  const tops = AT.map((x, i) => {
    const h = .7 + i * .22, r = .72 + i * .07;
    const turned = [[r * 1.16, 0], [r * 1.16, .1], [r * 1.02, .16], [r * .86, .3], [r * .84, h - .22], [r * 1.02, h - .1], [r * 1.02, h]];
    const body = new THREE.Mesh(sheet(40, turned.length - 1, (u, v) => { const [w, y] = turned[Math.round(v * (turned.length - 1))], a = -u * Math.PI * 2; return { p: [Math.cos(a) * w, y, Math.sin(a) * w] }; }), wood);
    wood.side = THREE.DoubleSide;
    const band = new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, .025, 8, 48).rotateX(Math.PI / 2).translate(0, h - .05, 0), brass);
    const top = new THREE.Mesh(new THREE.SphereGeometry(r, 36, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .1, 1).translate(0, h - .01, 0), moss);
    const plinth = new THREE.Group(); plinth.position.set(x, FLOOR, 0); plinth.add(body, band, top);
    for (const m of plinth.children) m.castShadow = m.receiveShadow = true;
    group.add(plinth);
    return FLOOR + h + r * .1 - .02;
  });
  let forms = [];
  return {
    group,
    show(role, found) {
      forms.forEach(c => c.remove());
      forms = LEVELS.map((level, i) => {
        const c = new Creature(group, role, { height: () => tops[i], redraw });
        Object.assign(c, { roam: 0, rest: AT[i] * -.12 + .12, veiled: !found.has(i + 1), size: 1.05 });
        c.place(AT[i], 0, true); c.setLevel(level);
        return c;
      });
      redraw();
    },
    update(dt) { for (const c of forms) c.update(dt); },
    tap(creature) { if (!creature.veiled) creature.cheer(); },
    get creatures() { return forms; },
    bounds: () => [-1, 1].flatMap(s => [V(s * 2.75, FLOOR, .6), V(s * 2.75, FLOOR + 2.7, 0)]),
  };
}
