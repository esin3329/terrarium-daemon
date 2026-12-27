// Switches the stage between the flat screens and the 3D world.
// The flat screens stay underneath and keep working whenever 3D cannot.
const habitat = document.getElementById('habitat');
let wanted = false;
let forest = null;
let loading = false;
let latest = null;
let options = {};
let scene = 'observe';
let exhibit = null;
let fight = null; // Enough of the current battle to rebuild it if 3D starts late.

const ready = () => habitat.clientWidth > 0 && !document.hidden;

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
  if (!wanted || forest || loading || !latest || !ready()) return;
  loading = true;
  try {
    const { createForest } = await import('./forest3d/scene.js');
    const made = await createForest(habitat, { pick: options.pick, lost: fail });
    if (!wanted) return made.destroy();
    forest = made;
    forest.sync(...latest);
    if (exhibit) forest.exhibit(...exhibit);
    if (fight) replayFight();
    forest.show(scene);
  } catch {
    fail();
  } finally {
    loading = false;
  }
}

function replayFight() {
  for (const [side, board] of fight.teams) forest.battle('deploy', side, board);
  for (const [side, id, share] of fight.health.values()) forest.battle('health', side, id, share);
  forest.battle('viewer', fight.viewer);
  forest.battle('pause', fight.paused);
  if (fight.winner) forest.battle('finish', fight.winner);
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
export function showScene(name) {
  scene = name;
  forest?.show(name);
}
export function showExhibit(role, tiers) {
  exhibit = [role, tiers];
  forest?.exhibit(role, tiers);
}
export const focusCreature = (role, id) => forest?.focus(role, id);
export const cheerCreatures = role => forest?.celebrate(role);

/** Battle events, forwarded to the arena when it is there. */
export const battle3d = {
  clear() { fight = null; forest?.battle('clear'); },
  viewer(side) { fight ??= { teams: [], health: new Map() }; fight.viewer = side; forest?.battle('viewer', side); },
  deploy(side, board) { fight ??= { teams: [], health: new Map() }; fight.teams.push([side, board]); forest?.battle('deploy', side, board); },
  strike(...args) { forest?.battle('strike', ...args); },
  health(side, id, share) { fight?.health.set(side + id, [side, id, share]); forest?.battle('health', side, id, share); },
  pause(value) { if (fight) fight.paused = value; forest?.battle('pause', value); },
  finish(winner) { if (fight) { fight.winner = winner; fight.paused = false; } forest?.battle('pause', false); forest?.battle('finish', winner); },
};
