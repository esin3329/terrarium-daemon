// Switches the observation screen between the 2D habitat and the 3D jar.
// The 2D habitat stays underneath and keeps working whenever 3D cannot.
const habitat = document.getElementById('habitat');
let wanted = false;
let forest = null;
let loading = false;
let latest = null;
let options = {};

const observing = () => habitat.clientWidth > 0 && !habitat.classList.contains('editing') && !document.hidden;

function stop() {
  const old = forest;
  forest = null;
  old?.destroy();
}

function fail() {
  wanted = false;
  stop();
  options.failed?.();
}

async function start() {
  if (!wanted || forest || loading || !latest || !observing()) return;
  loading = true;
  try {
    const { createForest } = await import('./forest3d/scene.js');
    if (wanted) {
      forest = createForest(habitat, { pick: options.pick, lost: fail });
      forest.sync(...latest);
    }
  } catch {
    fail();
  } finally {
    loading = false;
  }
}

export function initForest3d(settings) {
  options = settings;
  document.addEventListener('panelchange', start);
  document.addEventListener('visibilitychange', start);
}
export function setForest3d(enabled) {
  wanted = enabled;
  if (enabled) start();
  else stop();
}
export function showForest(board, colonyLevel = 1) {
  latest = [board, colonyLevel];
  if (forest) forest.sync(board, colonyLevel);
  else start();
}
export const focusCreature = (role, id) => forest?.focus(role, id);
export const cheerCreatures = role => forest?.celebrate(role);
