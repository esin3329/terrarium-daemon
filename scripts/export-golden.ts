/**
 * Writes golden cases computed by the TypeScript engine (the source of truth) so other
 * implementations (the Unity C# client) can prove they produce byte-identical results.
 *   npx tsx scripts/export-golden.ts > golden.json
 */
import {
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
      level: 1 + Math.floor(rng() * 12),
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
  yields.push({ board, lastSyncedAt: last, now, expected: calculateOfflineYield(board, last, now) });
}

const powers = [];
for (let i = 0; i < 100; i++) {
  const board = randomBoard(gen, 'p');
  powers.push({ board, expected: computePowerRating(board) });
}

process.stdout.write(JSON.stringify({ engineVersion: 1, battles, yields, powers }));
