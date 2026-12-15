import type { TerrariumBoard } from '../src/shared/types.js';

export const boardA: TerrariumBoard = {
  biomeId: 'moss-cave',
  units: [
    { id: 'g1', role: 'GUARDIAN', level: 3, hp: 120, atk: 12, x: 0, y: 0 },
    { id: 'p1', role: 'PREDATOR', level: 3, hp: 70, atk: 28, x: 1, y: 0 },
    { id: 'r1', role: 'PRODUCER', level: 2, hp: 40, atk: 4, x: 2, y: 0 },
  ],
};

export const boardB: TerrariumBoard = {
  biomeId: 'amber-marsh',
  units: [
    { id: 'g2', role: 'GUARDIAN', level: 3, hp: 115, atk: 11, x: 0, y: 1 },
    { id: 'p2', role: 'PREDATOR', level: 3, hp: 72, atk: 27, x: 1, y: 1 },
    { id: 'r2', role: 'PRODUCER', level: 2, hp: 40, atk: 4, x: 3, y: 2 },
  ],
};

/** Roughly 10x the power of boardA: far outside ±15%. */
export const boardHuge: TerrariumBoard = {
  biomeId: 'titan-grove',
  units: Array.from({ length: 12 }, (_, i) => ({
    id: `t${i}`,
    role: 'PREDATOR' as const,
    level: 10,
    hp: 400,
    atk: 90,
    x: i % 6,
    y: Math.floor(i / 6),
  })),
};
