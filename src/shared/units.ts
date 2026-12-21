import type { CreatureRole, ResourceCost, TerrariumBoard, TerrariumUnit, UnitStats } from './types.js';

export const MIN_UNIT_LEVEL = 1;
export const MAX_UNIT_LEVEL = 10;
export const STARTER_BUDGET = { biomass: 500, spores: 80 } as const;

export function getUnitStats(role: CreatureRole, level: number): UnitStats {
  switch (role) {
    case 'PRODUCER': return { hp: 30 + 8 * level, atk: 2 + level };
    case 'PREDATOR': return { hp: 50 + 12 * level, atk: 10 + 4 * level };
    case 'GUARDIAN': return { hp: 90 + 20 * level, atk: 4 + 2 * level };
    default: throw new Error('Unknown unit role: ' + role);
  }
}

export function getUnitTotalCost(role: CreatureRole, level: number): ResourceCost {
  const tri = (level * (level - 1)) / 2;
  switch (role) {
    case 'PRODUCER': return { biomass: 40 + 30 * tri, spores: 5 * tri };
    case 'PREDATOR': return { biomass: 70 + 50 * tri, spores: 10 + 10 * tri };
    case 'GUARDIAN': return { biomass: 60 + 45 * tri, spores: 5 + 8 * tri };
    default: throw new Error('Unknown unit role: ' + role);
  }
}

export function getBoardCost(board: TerrariumBoard): ResourceCost {
  const total = { biomass: 0, spores: 0 };
  for (const unit of board.units) {
    const cost = getUnitTotalCost(unit.role, unit.level);
    total.biomass += cost.biomass;
    total.spores += cost.spores;
  }
  return total;
}

export function hydrateUnit(unit: TerrariumUnit): TerrariumUnit {
  return { ...unit, ...getUnitStats(unit.role, unit.level) };
}

export function hydrateBoard(board: TerrariumBoard): TerrariumBoard {
  return { ...board, units: board.units.map(hydrateUnit) };
}

export function createUnit(role: CreatureRole, level: number, x: number, y: number, id = 'u' + x + y): TerrariumUnit {
  return { id, role, level, x, y, ...getUnitStats(role, level) };
}

/** Move or swap without changing identity, level or combat tie-break order. */
export function moveUnit(board: TerrariumBoard, id: string, x: number, y: number): TerrariumBoard {
  const from = board.units.find(u => u.id === id);
  if (!from || (from.x === x && from.y === y)) return board;
  return { ...board, units: board.units.map(u => {
    if (u === from) return { ...u, x, y };
    if (u.x === x && u.y === y) return { ...u, x: from.x, y: from.y };
    return u;
  }) };
}

export function createStarterBoard(): TerrariumBoard {
  return {
    biomeId: 'moss-cave',
    units: [
      createUnit('GUARDIAN', 2, 0, 1),
      createUnit('GUARDIAN', 2, 0, 2),
      createUnit('PREDATOR', 2, 1, 1),
      createUnit('PRODUCER', 2, 3, 0),
      createUnit('PRODUCER', 2, 3, 3),
    ],
  };
}
