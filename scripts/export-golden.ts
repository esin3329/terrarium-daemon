/**
 * Writes golden cases computed by the TypeScript engine (the source of truth) so other
 * implementations (the Unity C# client) can prove they produce byte-identical results.
 *   npx tsx scripts/export-golden.ts > golden.json
 */
import fs from 'node:fs';
import { createStarterBoard, getUnitStats, getUnitTotalCost, MAX_UNIT_LEVEL, MIN_UNIT_LEVEL } from '../src/shared/units.js';
import {
  ENGINE_VERSION,
  GRID_COLS,
  GRID_ROWS,
  calculateOfflineYield,
  computePowerRating,
  createRng,
  resolveAsyncBattle,
} from '../src/shared/battle.js';
import type { CreatureRole, TerrariumBoard } from '../src/shared/types.js';

const ROLES: CreatureRole[] = ['PRODUCER', 'PREDATOR', 'GUARDIAN'];

function randomBoard(rng: () => number, tag: string, opts: { noGuardians?: boolean } = {}): TerrariumBoard {
  const count = 1 + Math.floor(rng() * 10);
  const cells = Array.from({ length: GRID_COLS * GRID_ROWS }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const roles = opts.noGuardians ? ROLES.slice(0, 2) : ROLES;
  return {
    biomeId: `biome-${tag}`,
    units: cells.slice(0, count).map((cell, i) => ({
      id: `${tag}${i}`,
      role: roles[Math.floor(rng() * roles.length)],
      level: MIN_UNIT_LEVEL + Math.floor(rng() * (MAX_UNIT_LEVEL - MIN_UNIT_LEVEL + 1)),
      hp: 20 + Math.floor(rng() * 300),
      atk: Math.floor(rng() * 60),
      x: cell % GRID_COLS,
      y: Math.floor(cell / GRID_COLS),
    })),
  };
}

const gen = createRng(20261215);
const battles = [];
for (let i = 0; i < 300; i++) {
  const attacker = randomBoard(gen, 'a', { noGuardians: i % 5 === 0 });
  const defender = randomBoard(gen, 'd', { noGuardians: i % 7 === 0 });
  const seed = 1 + Math.floor(gen() * 2_147_483_646);
  battles.push({ attacker, defender, seed, expected: resolveAsyncBattle(attacker, defender, seed) });
}

const yields = [];
for (let i = 0; i < 100; i++) {
  const board = randomBoard(gen, 'y');
  const last = Math.floor(gen() * 1_000_000);
  const now = last + Math.floor(gen() * 200_000) - 10_000;
  yields.push({ board, lastSyncedAt: last, now, colonyLevel: 1, expected: calculateOfflineYield(board, last, now) });
}

// Force coverage of the balance threshold across compost capacity tiers.
const dense = createStarterBoard();
for (const unit of dense.units) unit.level = 7;
for (const colonyLevel of [1, 4, 8]) {
  yields.push({ board: dense, lastSyncedAt: 0, now: 600, colonyLevel,
    expected: calculateOfflineYield(dense, 0, 600, colonyLevel) });
}

const powers = [];
for (let i = 0; i < 100; i++) {
  const board = randomBoard(gen, 'p');
  powers.push({ board, expected: computePowerRating(board) });
}

const unitRules = [];
for (const role of ROLES) {
  for (let level = MIN_UNIT_LEVEL; level <= MAX_UNIT_LEVEL; level++) {
    unitRules.push({ role, level, ...getUnitStats(role, level), ...getUnitTotalCost(role, level) });
  }
}

const payload = JSON.stringify({ engineVersion: ENGINE_VERSION, battles, yields, powers, unitRules });
const outIndex = process.argv.indexOf('--out');
if (outIndex === -1) {
  process.stdout.write(payload);
} else {
  const outPath = process.argv[outIndex + 1];
  if (!outPath) throw new Error('--out requires a file path');
  fs.writeFileSync(outPath, payload, 'utf8');
}
