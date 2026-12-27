// Bundle only the parts of three.js that public/forest3d uses. Run again after changing either.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'public/forest3d');
const names = new Set();
for (const file of readdirSync(dir)) {
  for (const [, name] of readFileSync(join(dir, file), 'utf8').matchAll(/\bTHREE\.(\w+)/g)) names.add(name);
}
const { version } = JSON.parse(readFileSync(join(root, 'node_modules/three/package.json'), 'utf8'));
await build({
  stdin: {
    resolveDir: root,
    contents: `export { ${[...names].sort().join(', ')} } from 'three';
      export { OrbitControls } from 'three/addons/controls/OrbitControls.js';
      export { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
      export { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
      export { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';`,
  },
  bundle: true, minify: true, format: 'esm', target: 'es2022', legalComments: 'none',
  banner: { js: `/* three.js ${version} | Copyright 2010-2026 Three.js Authors | SPDX-License-Identifier: MIT | https://threejs.org/license */` },
  outfile: join(root, 'public/vendor/three.js'),
});
