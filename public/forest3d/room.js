// The conservatory around the terrarium: light, weather, table and the glass case itself.
import * as THREE from '../vendor/three.js';
import { mergeGeometries } from '../vendor/three.js';
import { V, lite, random, sheet, time } from './kit.js';
import { outline } from './island.js';

const moods = {
  day: { sun: '#fff1d2', power: 3.1, sky: '#dff3f4', earth: '#8a8f5c', fill: .75, env: .5, hi: '#cfe5dd', lo: '#7fa99c', pane: '#f7fff6', leaf: '#4f8370', table: '#e2d6c2', lamp: '#ffffff', beam: .2, at: [-5.5, 9, 5] },
  dusk: { sun: '#ff9d5c', power: 3.2, sky: '#ffc3ad', earth: '#6b4b4b', fill: .6, env: .32, hi: '#e79a78', lo: '#5b3a52', pane: '#ffd7a0', leaf: '#4b2f49', table: '#bfaaa6', lamp: '#ffd0b4', beam: .26, at: [-8, 5, 3.5] },
  night: { sun: '#a9c4ff', power: 2.3, sky: '#6f8fd0', earth: '#1d2c44', fill: .95, env: .2, hi: '#1f3d58', lo: '#0c1a2b', pane: '#5f8fbd', leaf: '#0a1826', table: '#8d99b4', lamp: '#90a9da', beam: 0, at: [4.5, 9, 4.5] },
};

/** Warm boards for the table top, painted once. */
function planks() {
  const c = document.createElement('canvas'), rnd = random(5); c.width = c.height = 1024;
  const g = c.getContext('2d'), tall = 128;
  for (let y = 0; y < 1024; y += tall) {
    const base = 26 + rnd() * 8; g.fillStyle = `hsl(${base} 20% ${52 + rnd() * 9}%)`; g.fillRect(0, y, 1024, tall);
    for (let i = 0; i < 46; i++) { const at = y + rnd() * tall, w = 3 + rnd() * 9; g.strokeStyle = `hsla(${base - 4} 28% ${30 + rnd() * 22}% / ${.05 + rnd() * .13})`; g.lineWidth = .6 + rnd() * 1.8; g.beginPath(); for (let x = 0; x <= 1024; x += 64) g.lineTo(x, at + Math.sin(x * Math.PI / 512 + i) * w * .4); g.stroke(); }
    g.fillStyle = '#3a2413aa'; g.fillRect(0, y, 1024, 2.5);
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  return map;
}
function metalCase() {
  const [x, z0, z1, low, eave, ridge] = [4.22, -4.28, 2.56, -2.2, 3.5, 5.1], mid = (z0 + z1) / 2;
  const bar = (a, b, r = .045) => { const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r, r, d.length(), 8); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.clone().normalize())); return g.translate(...a.clone().add(b).multiplyScalar(.5).toArray()); };
  const corners = [[-x, z1], [x, z1], [x, z0], [-x, z0]], bars = [];
  corners.forEach(([a, b], i) => {
    const [c, d] = corners[(i + 1) % 4];
    bars.push(bar(V(a, low, b), V(a, eave, b), .06), bar(V(a, eave, b), V(c, eave, d), .055), bar(V(a, eave, b), V(a, ridge, mid)), new THREE.SphereGeometry(.1, 12, 8).translate(a, eave, b));
  });
  bars.push(bar(V(-x, ridge, mid), V(x, ridge, mid), .055));
  for (const a of [-x / 3, x / 3]) bars.push(bar(V(a, eave, z1), V(a, ridge, mid), .028), bar(V(a, eave, z0), V(a, ridge, mid), .028));
  // Cresting and finials along the ridge, as on the old plant cases.
  for (let i = 0; i <= 14; i++) bars.push(new THREE.ConeGeometry(.045, .2, 8).translate(-x + i / 14 * 2 * x, ridge + .13, mid));
  for (const a of [-x, x]) bars.push(new THREE.SphereGeometry(.11, 12, 8).translate(a, ridge + .1, mid), new THREE.ConeGeometry(.06, .34, 10).translate(a, ridge + .34, mid));
  const pane = (a, b, c, d) => sheet(1, 1, (u, v) => ({ p: a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), v).toArray() }));
  const top = y => [V(-x, y, z1), V(x, y, z1), V(x, y, z0), V(-x, y, z0)], [a, b, c, d] = top(eave), [e, f, g, h] = top(low), [l, r] = [V(-x, ridge, mid), V(x, ridge, mid)];
  return { bars: mergeGeometries(bars.map(q => q.toNonIndexed())), glass: mergeGeometries([pane(a, b, f, e), pane(b, c, g, f), pane(c, d, h, g), pane(d, a, e, h), pane(l, r, b, a), pane(r, l, d, c)]) };
}

export function createRoom(scene, renderer) {
  const rnd = random(9), between = (a, b) => a + (b - a) * rnd(), group = new THREE.Group();
  scene.add(group);
  scene.fog = new THREE.Fog('#8fb5a8', 26, 60);

  /* backdrop: out-of-focus panes and leaves */
  const backdrop = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { hi: { value: new THREE.Color() }, lo: { value: new THREE.Color() }, pane: { value: new THREE.Color() }, leaf: { value: new THREE.Color() } },
    vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 hi,lo,pane,leaf;
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.98,78.23)))*43758.5); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y); }
      void main(){ vec3 v=normalize(d); float az=atan(v.x,-v.z); vec3 c=mix(lo,hi,smoothstep(-.3,.4,v.y));
        vec2 u=vec2(az*2.6,v.y*3.2); vec2 f=abs(fract(u+vec2(.5,.12))-.5); float arch=smoothstep(.95,.55,v.y*1.35+f.x*f.x*1.4);
        float w=smoothstep(.49,.30,f.x)*smoothstep(.49,.36,f.y)*smoothstep(-.32,.1,v.y)*arch; c=mix(c,pane,w*.42);
        float g=n(vec2(az*6.,v.y*5.))*.6+n(vec2(az*13.,v.y*11.+4.))*.4; float bush=smoothstep(.10,-.16,v.y-(g-.5)*.5-.02); c=mix(c,leaf,bush*.6);
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(70, 48, 24), backdrop); dome.renderOrder = -2; group.add(dome);

  /* reflections come from a tiny studio of bright windows */
  const studio = new THREE.Scene(), box = (color, power, p, s) => { const m = new THREE.Mesh(new THREE.BoxGeometry(...s), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) })); m.position.set(...p); studio.add(m); };
  studio.add(new THREE.Mesh(new THREE.SphereGeometry(20, 24, 12), new THREE.MeshBasicMaterial({ color: '#8aa39a', side: THREE.BackSide })));
  box('#ffffff', 7, [-8, 9, 6], [5, .2, 5]); box('#eaf6ff', 3, [9, 5, 2], [.2, 6, 5]); box('#fff2dd', 3, [0, 4, 11], [7, 4, .2]); box('#4d5a40', 1, [0, -8, 0], [30, .2, 30]);
  const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(studio, .03);
  scene.environment = env.texture; pmrem.dispose();

  /* table, tray and case */
  const table = new THREE.Group(), top = new THREE.MeshStandardMaterial({ map: planks(), roughness: .5 }), edge = new THREE.MeshStandardMaterial({ color: '#8a6240', roughness: .55 });
  const board = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), top), lip = new THREE.Mesh(new THREE.TorusGeometry(1, .017, 10, 120).rotateX(Math.PI / 2).translate(0, -.017, 0), edge);
  table.position.y = -2.62; board.receiveShadow = true; table.add(board, lip); group.add(table);
  const holders = []; // one tray per island, so the arena can show two
  const trayGeo = (() => {
    const rows = [[.02, -2.12], [.2, -2.08], [.27, -2.13], [.27, -2.24], [.2, -2.5], [.1, -2.6]], n = 120, ring = rows.map(([o]) => outline(n, o));
    return sheet(n, rows.length - 1, (u, v) => { const j = Math.round(v * (rows.length - 1)), [x, z] = ring[j][Math.round(u * n) % n]; return { p: [x, rows[j][1], z] }; });
  })(), glaze = new THREE.MeshStandardMaterial({ color: '#2c6e6a', roughness: .22, side: THREE.DoubleSide });
  function tray(parent) { const m = new THREE.Mesh(trayGeo, glaze); m.castShadow = m.receiveShadow = true; parent.add(m); holders.push(m); return m; }
  const { bars, glass } = metalCase(), brass = new THREE.MeshStandardMaterial({ color: '#c79a4a', metalness: .8, roughness: .32, transparent: true });
  const panes = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uFade: { value: 1 }, uTint: { value: new THREE.Color('#eafff8') } },
    vertexShader: 'varying vec3 w; varying vec3 e; varying vec2 q; void main(){ q=uv; w=position; vec4 p=modelMatrix*vec4(position,1.); e=cameraPosition-p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }',
    fragmentShader: `varying vec3 w,e; varying vec2 q; uniform float uFade; uniform vec3 uTint;
      void main(){ vec3 v=normalize(e); float s=(w.x+w.z)*.42+w.y*.5+v.x*2.2; float a=.018+.05*smoothstep(.72,.9,sin(s*1.7))+.03*smoothstep(.93,.97,sin(s*1.7+.9));
        float edge=min(min(q.x,1.-q.x),min(q.y,1.-q.y)); a+=.05*smoothstep(.05,0.,edge); gl_FragColor=vec4(uTint,a*uFade);
        #include <colorspace_fragment>
      }`,
  });
  const shell = new THREE.Group(), frame = new THREE.Mesh(bars, brass), sheetGlass = new THREE.Mesh(glass, panes);
  frame.castShadow = true; sheetGlass.renderOrder = 12; shell.add(frame, sheetGlass); group.add(shell);

  /* light */
  const sun = new THREE.DirectionalLight(); sun.castShadow = true; sun.shadow.mapSize.setScalar(lite ? 1024 : 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .035; sun.shadow.radius = 3;
  const hemi = new THREE.HemisphereLight(), front = new THREE.DirectionalLight('#ffe6c9', .5), lamp = new THREE.PointLight('#ffbe78', 9, 4.4, 1.5);
  front.position.set(1, 1.5, 9); lamp.position.set(0, -.95, 2.15); group.add(sun, sun.target, hemi, front, lamp);
  function shadowArea(reach) { Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach * .85, bottom: -reach * .85, near: 1, far: 30 + reach }); sun.shadow.camera.updateProjectionMatrix(); }
  shadowArea(6.4);

  /* weather, kept inside the footprint */
  const drops = [], weather = new THREE.Group(); group.add(weather);
  for (let i = 0; i < 300; i++) { const x = between(-3.8, 3.8), z = between(-3.8, 2.2), y = rnd() * 4.4, s = between(.8, 1.3); drops.push(x, y, z, s, 0, x, y, z, s, 1); }
  const rainData = new THREE.InterleavedBuffer(new Float32Array(drops), 5), rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.InterleavedBufferAttribute(rainData, 3, 0)); rainGeo.setAttribute('info', new THREE.InterleavedBufferAttribute(rainData, 2, 3));
  const rain = new THREE.LineSegments(rainGeo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: time, uAmount: { value: 0 } },
    vertexShader: 'attribute vec2 info; uniform float uTime; void main(){ vec3 p=position; p.y=mod(position.y-uTime*4.6*info.x,4.4)+info.y*.2; p.x+=info.y*.02; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }',
    fragmentShader: 'uniform float uAmount; void main(){ gl_FragColor=vec4(.82,.93,1.,.5*uAmount); }' }));
  rain.frustumCulled = false; rain.renderOrder = 6; weather.add(rain);
  const puff = document.createElement('canvas'); puff.width = puff.height = 64;
  const g = puff.getContext('2d'), f = g.createRadialGradient(32, 32, 0, 32, 32, 32); f.addColorStop(0, '#ffffffcc'); f.addColorStop(.5, '#ffffff55'); f.addColorStop(1, '#ffffff00'); g.fillStyle = f; g.fillRect(0, 0, 64, 64);
  const puffMap = new THREE.CanvasTexture(puff), mist = Array.from({ length: 16 }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffMap, transparent: true, depthWrite: false, opacity: 0, color: '#e8f6f0' }));
    s.userData = { x: between(-3, 3), z: between(-3.2, 1.4), y: between(.2, 1.1), p: i * 1.7 }; s.scale.set(between(2.6, 3.8), between(1, 1.6), 1); s.renderOrder = 7; weather.add(s); return s;
  });
  const beamMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uAmount: { value: 0 }, uColor: { value: new THREE.Color() } },
    vertexShader: 'varying vec2 q; void main(){ q=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec2 q; uniform float uTime,uAmount; uniform vec3 uColor; void main(){ float e=sin(q.x*3.1416); gl_FragColor=vec4(uColor,uAmount*e*e*q.y*(1.08-q.y)*(.8+.2*sin(uTime*.5+q.x*4.))); }' });
  const beams = [[-2.2, .9, -.6], [-.6, 1.3, -1.6], [1.2, .7, -.2]].map(([x, w, z]) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 6.2), beamMat); m.position.set(x, 2, z); m.rotation.z = -.46; m.renderOrder = 8; weather.add(m); return m; });
  const n = 80, at = new Float32Array(n * 3), phase = new Float32Array(n);
  for (let i = 0; i < n; i++) { at.set([between(-3.6, 3.6), between(.3, 3.2), between(-3.6, 1.9)], i * 3); phase[i] = rnd() * 10; }
  const fly = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3)).setAttribute('o', new THREE.BufferAttribute(phase, 1)), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uAmount: { value: 0 }, uSize: { value: 60 } },
    vertexShader: 'attribute float o; varying float g; uniform float uTime,uSize; void main(){ vec3 p=position+vec3(sin(uTime*.4+o),sin(uTime*.6+o*2.)*.5,cos(uTime*.35+o))*.35; g=.3+.7*pow(.5+.5*sin(uTime*1.7+o*5.),2.); vec4 m=modelViewMatrix*vec4(p,1.); gl_PointSize=uSize/-m.z; gl_Position=projectionMatrix*m; }',
    fragmentShader: 'varying float g; uniform float uAmount; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(1.,.9,.5,(exp(-d*d*5.)+step(d,.25))*g*uAmount*step(d,1.)); }' }));
  fly.frustumCulled = false; fly.renderOrder = 9; weather.add(fly);

  const now = { rain: 0, mist: 0, beam: 0, fly: 0, lift: 0 }, sunAt = V(-5, 9, 5), c = new THREE.Color(), lampTint = new THREE.Color(1, 1, 1);
  return {
    tray, weather,
    /** Room for one terrarium or two. */
    setTable(radius) { table.scale.setScalar(radius); }, shadowArea, sun, lamp, lampTint,
    pointSize(px) { fly.material.uniforms.uSize.value = px; },
    /** open 0..1 lifts the case away. Returns true when shadows moved. */
    update(state, ease, open) {
      const m = moods[state.light], wet = state.sky === 'rain', fog = state.sky === 'mist', dim = wet ? .55 : fog ? .7 : 1;
      const to = (color, hex) => color.lerp(c.set(hex), ease), near = (o, k, v) => { o[k] += (v - o[k]) * ease; };
      to(sun.color, m.sun); near(sun, 'intensity', m.power * dim); to(hemi.color, m.sky); to(hemi.groundColor, m.earth); near(hemi, 'intensity', m.fill * (wet || fog ? 1.2 : 1));
      near(scene, 'environmentIntensity', m.env); near(front, 'intensity', m.fill * 1.5); to(lampTint, m.lamp); to(top.color, m.table); edge.color.copy(top.color).multiplyScalar(.6); to(scene.fog.color, m.lo);
      for (const k of ['hi', 'lo', 'pane', 'leaf']) to(backdrop.uniforms[k].value, m[k]);
      to(beamMat.uniforms.uColor.value, m.sun);
      near(now, 'rain', +wet); near(now, 'mist', +fog); near(now, 'beam', state.sky === 'clear' ? m.beam : 0); near(now, 'fly', state.light === 'night' ? 1 : state.growth === 'ancient' ? .65 : 0);
      rain.material.uniforms.uAmount.value = now.rain; rain.visible = now.rain > .02;
      beamMat.uniforms.uAmount.value = now.beam; for (const b of beams) b.visible = now.beam > .01;
      fly.material.uniforms.uAmount.value = now.fly; fly.visible = now.fly > .02;
      for (const s of mist) { const u = s.userData; s.position.set(u.x + Math.sin(time.value * .12 + u.p) * .7, u.y + Math.sin(time.value * .3 + u.p) * .1, u.z); s.material.opacity = now.mist * .42; s.visible = now.mist > .02; }
      const lift = now.lift; near(now, 'lift', open);
      shell.position.y = now.lift ** 2 * 7; shell.visible = now.lift < .97; brass.opacity = panes.uniforms.uFade.value = Math.max(0, 1 - now.lift * 1.25); frame.castShadow = now.lift < .5;
      let moved = Math.abs(lift - now.lift) > .002;
      const target = V(...m.at); if (sunAt.distanceTo(target) > .02) { sunAt.lerp(target, ease); moved = true; }
      sun.position.copy(sun.target.position).add(sunAt).addScaledVector(sunAt, .4);
      return moved;
    },
    destroy() { env.dispose(); },
  };
}
