import type {
  AsyncBattleOutcome,
  BattleLogEntry,
  BattleSide,
  OfflineYield,
  TerrariumBoard,
  TerrariumUnit,
} from './types.js';
import { MAX_UNIT_LEVEL, MIN_UNIT_LEVEL } from './units.js';

/**
 * Shared, deterministic game rules. This file must stay free of I/O, Date.now() and Math.random()
 * so that the server and the desktop client compute byte-identical results.
 */

export const ENGINE_VERSION = 2;
export const GRID_COLS = 6;
export const GRID_ROWS = 4;
export const MAX_UNITS = GRID_COLS * GRID_ROWS;
export const MAX_OFFLINE_SECONDS = 24 * 60 * 60; // 24h cap for offline idle accrual
export const MAX_TICKS = 60;

export const GUARDIAN_DAMAGE_REDUCTION = 0.2; // guardians absorb 20% of incoming damage
export const GUARDIAN_REFLECT_RATIO = 0.25; // and reflect 25% of the damage they take
export const PREDATOR_UPKEEP_BIOMASS_PER_LEVEL_MIN = 1;

export const REWARDS = {
  win: { biomass: 180, spores: 25 },
  loss: { biomass: 45, spores: 5 },
} as const;

const ROLE_POWER_MULT: Record<TerrariumUnit['role'], number> = {
  PREDATOR: 1.25,
  GUARDIAN: 1.15,
  PRODUCER: 0.8,
};

/** Returns a list of human-readable problems; empty means the board is valid. */
export function validateBoard(board: TerrariumBoard): string[] {
  const errors: string[] = [];
  if (board.units.length === 0) errors.push('board has no units');
  if (board.units.length > MAX_UNITS) errors.push(`board has more than ${MAX_UNITS} units`);
  const ids = new Set<string>();
  const cells = new Set<string>();
  for (const u of board.units) {
    if (typeof u.id !== 'string' || !u.id.length || u.id.length > 32) errors.push('unit id must be a string of 1..32 characters');
    if (u.role !== 'PRODUCER' && u.role !== 'PREDATOR' && u.role !== 'GUARDIAN') errors.push('invalid unit role');
    if (!Number.isInteger(u.level) || u.level < MIN_UNIT_LEVEL || u.level > MAX_UNIT_LEVEL) errors.push('invalid unit level');
    if (ids.has(u.id)) errors.push(`duplicate unit id "${u.id}"`);
    ids.add(u.id);
    if (!Number.isInteger(u.x) || u.x < 0 || u.x >= GRID_COLS || !Number.isInteger(u.y) || u.y < 0 || u.y >= GRID_ROWS) {
      errors.push(`unit "${u.id}" is outside the ${GRID_COLS}x${GRID_ROWS} grid`);
      continue;
    }
    const cell = `${u.x},${u.y}`;
    if (cells.has(cell)) errors.push(`cell (${cell}) is occupied twice`);
    cells.add(cell);
  }
  return errors;
}

/** Grid-aware power rating used for ±15% matchmaking. */
export function computePowerRating(board: TerrariumBoard): number {
  return Math.round(
    board.units.reduce((sum, u) => {
      // Guardians standing on the two front columns actually protect the line.
      const positionMult = u.role === 'GUARDIAN' && u.x <= 1 ? 1.1 : 1;
      return sum + (u.hp * 0.4 + u.atk * 2.2) * (1 + u.level * 0.12) * ROLE_POWER_MULT[u.role] * positionMult;
    }, 0)
  );
}

/**
 * Server-authoritative idle production. Elapsed time comes only from server timestamps
 * (now - last_synced_at), clamped to [0, 24h], so a client clock skip changes nothing.
 */
export function calculateOfflineYield(board: TerrariumBoard, lastSyncedAtSec: number, nowSec: number, colonyLevel = 1): OfflineYield {
  const elapsed = Math.max(0, Math.min(MAX_OFFLINE_SECONDS, nowSec - lastSyncedAtSec));
  const minutes = elapsed / 60;
  const producers = board.units.filter((u) => u.role === 'PRODUCER');
  const predators = board.units.filter((u) => u.role === 'PREDATOR');

  const biomassPerMin = 4 + producers.reduce((sum, u) => sum + 3 * u.level, 0) + nutrientRate(board)
    + forestBalance(board, colonyLevel).bonus;
  const sporesPerMin = 1 + producers.reduce((sum, u) => sum + 0.5 * u.level, 0);
  const upkeepPerMin = predators.reduce((sum, u) => sum + PREDATOR_UPKEEP_BIOMASS_PER_LEVEL_MIN * u.level, 0);

  const gross = Math.floor(minutes * biomassPerMin);
  const upkeep = Math.min(gross, Math.floor(minutes * upkeepPerMin)); // never drives income below zero
  return {
    elapsedSeconds: elapsed,
    biomassEarned: gross - upkeep,
    sporesEarned: Math.floor(minutes * sporesPerMin),
    biomassUpkeep: upkeep,
  };
}

/** Rates per minute. GUARDIAN remains the saved and combat role of herbivores.
 * Hunting measures available prey, never removing a player's units. */
export function foodChain(board: TerrariumBoard) {
  let fruit = 0, appetite = 0, hunters = 0;
  for (const unit of board.units) {
    if (unit.role === 'PRODUCER') fruit += unit.level;
    if (unit.role === 'GUARDIAN') appetite += unit.level;
    if (unit.role === 'PREDATOR') hunters += unit.level;
  }
  const grazed = Math.min(fruit, appetite);
  const prey = Math.floor(grazed / 2);
  const hunted = Math.min(prey, hunters);
  // Carnivore remains are still funded by the existing biomass upkeep.
  return { fruit, appetite, hunters, grazed, prey, hunted, leaves: fruit, organic: grazed + hunters };
}

export function nutrientRate(board: TerrariumBoard): number {
  const { leaves, organic } = foodChain(board);
  return Math.min(5, Math.floor(leaves / 2), organic);
}

export function litterRates(board: TerrariumBoard) {
  const { leaves, organic } = foodChain(board);
  return { leaves, organic };
}

// Store sixtieths rather than rounding on each sync. A saturated store
// stops decomposition and keeps surplus substrate for the next interval.
export type Soil = { leaves: number; organic: number; nutrients: number };
export const SOIL_SCALE = 60;
export const SOIL_LIMIT = 120;
export const FOOD_COST = 2;
export const FEED_REWARDS = {
  PRODUCER: { biomass: 12, spores: 0 },
  PREDATOR: { biomass: 0, spores: 3 },
  GUARDIAN: { biomass: 6, spores: 1 },
  DECOMPOSER: { biomass: 0, spores: 0 },
} as const;
export const compostLimit = (level: number) => level >= 8 ? 7 : level >= 4 ? 6 : 5;
// The weakest link sets stability. Missing links never earn the bonus.
export const STABLE_AT = 80;
export function forestBalance(board: TerrariumBoard, colonyLevel = 1) {
  const chain = foodChain(board);
  const { fruit, appetite, prey, hunters, leaves, organic } = chain;
  const capacity = compostLimit(colonyLevel);
  const load = leaves >= 2 ? Math.min(leaves / 2, organic) : 0;
  const fit = (a: number, b: number) => a && b ? Math.min(a, b) / Math.max(a, b) : 0;
  const foodFit = fit(fruit, appetite);
  const preyFit = fit(prey, hunters);
  const soilFit = load ? Math.min(1, capacity / load) : 0;
  const weakest = Math.min(foodFit, preyFit, soilFit);
  const score = Math.floor(100 * weakest);
  const limit = score === 100 ? 'none' : !fruit ? 'plants' : !appetite ? 'grazers'
    : !prey ? 'prey' : !hunters ? 'hunters'
    : weakest === soilFit ? 'soil' : weakest === foodFit ? (fruit < appetite ? 'plants' : 'grazers')
    : prey < hunters ? 'prey' : 'hunters';
  return { ...chain, capacity, load, score, limit, bonus: score >= STABLE_AT ? 1 : 0 };
}

export function advanceSoil(board: TerrariumBoard, soil: Soil, elapsedSeconds: number, colonyLevel = 1): Soil {
  const seconds = Math.max(0, Math.min(MAX_OFFLINE_SECONDS, Math.floor(elapsedSeconds)));
  const rate = litterRates(board);
  const capacity = SOIL_LIMIT * SOIL_SCALE;
  const leaves = soil.leaves + rate.leaves * seconds;
  const organic = soil.organic + rate.organic * seconds;
  const active = rate.leaves >= 2 && rate.organic > 0;
  const converted = active ? Math.min(Math.floor(leaves / 2), organic, compostLimit(colonyLevel) * seconds, capacity - soil.nutrients) : 0;
  return {
    leaves: Math.min(capacity, leaves - 2 * converted),
    organic: Math.min(capacity, organic - converted),
    nutrients: soil.nutrients + converted,
  };
}

/** Device time corresponding to the start of the last credited server second.
 * Project the next sync at the same latency: half an RTT for the previous
 * reply, half for the next request. Don't extrapolate from a stalled sync.
 */
export function idleClockOrigin(
  receivedAtMs: number, roundTripMs: number, syncedAt: number, syncedAtMs?: number,
): number {
  if (syncedAtMs == null || !Number.isSafeInteger(syncedAtMs) || Math.floor(syncedAtMs / 1000) !== syncedAt) {
    return receivedAtMs;
  }
  const phaseMs = syncedAtMs - syncedAt * 1000;
  const latencyMs = roundTripMs >= 0 && roundTripMs < 2000 ? Math.round(roundTripMs) : 0;
  return receivedAtMs - phaseMs - latencyMs;
}

/** Old cached snapshots only have the uncorrected receipt time. */
export function estimateOfflineYield(
  snapshot: { board: TerrariumBoard; care?: { level: number }; receivedAtMs?: number; idleOriginMs?: number } | null,
  nowMs: number,
): OfflineYield | null {
  const start = snapshot?.idleOriginMs ?? snapshot?.receivedAtMs;
  if (!snapshot || typeof start !== 'number' || !Number.isSafeInteger(start)) return null;
  return calculateOfflineYield(snapshot.board, 0, Math.floor((nowMs - start) / 1000), snapshot.care?.level);
}

/** mulberry32 — tiny, fast, identical across JS engines. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Canonical order so the result never depends on how the client serialised the array. */
function canonicalTeam(board: TerrariumBoard): TerrariumUnit[] {
  return board.units
    .map((u) => ({ ...u }))
    .sort((a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function nextAliveIndex(team: TerrariumUnit[], startIdx: number): number {
  for (let offset = 0; offset < team.length; offset++) {
    const idx = (startIdx + offset) % team.length;
    if (team[idx].hp > 0) return idx;
  }
  return -1;
}

/** Guardians taunt; without guardians the front-most occupied column is exposed. */
function pickTarget(candidates: TerrariumUnit[], rng: () => number): TerrariumUnit {
  const guardians = candidates.filter((u) => u.role === 'GUARDIAN');
  let pool = guardians;
  if (pool.length === 0) {
    const frontX = Math.min(...candidates.map((u) => u.x));
    pool = candidates.filter((u) => u.x === frontX);
  }
  return pool[Math.floor(rng() * pool.length)];
}

function strike(
  tick: number,
  side: BattleSide,
  actor: TerrariumUnit,
  target: TerrariumUnit,
  rng: () => number,
  includeBlocks: boolean
): BattleLogEntry {
  const roll = actor.atk <= 0 ? 0 : Math.max(1, Math.round(actor.atk * (0.9 + rng() * 0.25)));
  let damage = roll;
  let reflected = 0;
  if (roll > 0 && target.role === 'GUARDIAN') {
    damage = Math.max(1, Math.round(roll * (1 - GUARDIAN_DAMAGE_REDUCTION)));
    reflected = Math.round(damage * GUARDIAN_REFLECT_RATIO);
  }
  target.hp = Math.max(0, target.hp - damage);
  actor.hp = Math.max(0, actor.hp - reflected);
  return {
    tick,
    actorSide: side,
    actorId: actor.id,
    targetId: target.id,
    damage,
    ...(includeBlocks ? { blocked: roll - damage } : {}),
    targetRemainingHp: target.hp,
    reflected,
    actorRemainingHp: actor.hp,
  };
}

/**
 * Deterministic async snapshot PvP resolver shared between the server and the client's 30s replay viewer.
 * Same boards + same seed => identical outcome and log. Inputs are never mutated (Zero-Griefing:
 * the defender's real snapshot is untouched; only clones fight).
 */
export function resolveAsyncBattle(
  attackerBoard: TerrariumBoard,
  defenderBoard: TerrariumBoard,
  rngSeed: number,
  includeBlocks = false
): AsyncBattleOutcome {
  if (!Number.isInteger(rngSeed)) throw new Error('rngSeed must be an integer');
  const rng = createRng(rngSeed);
  const atkTeam = canonicalTeam(attackerBoard);
  const defTeam = canonicalTeam(defenderBoard);
  const alive = (team: TerrariumUnit[]) => team.filter((u) => u.hp > 0);
  const log: BattleLogEntry[] = [];

  let atkCursor = 0;
  let defCursor = 0;
  let tick = 0;
  while (tick < MAX_TICKS) {
    if (alive(atkTeam).length === 0 || alive(defTeam).length === 0) break;
    tick += 1;

    for (const side of ['ATTACKER', 'DEFENDER'] as const) {
      const attacking = side === 'ATTACKER';
      const actors = attacking ? atkTeam : defTeam;
      const actorIdx = nextAliveIndex(actors, attacking ? atkCursor : defCursor);
      const targets = alive(attacking ? defTeam : atkTeam);
      if (actorIdx === -1 || targets.length === 0) break;
      if (attacking) atkCursor = (actorIdx + 1) % atkTeam.length;
      else defCursor = (actorIdx + 1) % defTeam.length;
      const actor = actors[actorIdx];
      log.push(strike(tick, side, actor, pickTarget(targets, rng), rng, includeBlocks));
    }
  }

  const attackerSurvivors = alive(atkTeam).length;
  const defenderSurvivors = alive(defTeam).length;
  // A timeout or mutual wipe counts as a successful defence.
  const winnerSide: BattleSide = attackerSurvivors > 0 && defenderSurvivors === 0 ? 'ATTACKER' : 'DEFENDER';
  const reward = winnerSide === 'ATTACKER' ? REWARDS.win : REWARDS.loss;

  return {
    rngSeed,
    winnerSide,
    totalTicks: tick,
    rewardBiomass: reward.biomass,
    rewardSpores: reward.spores,
    attackerSurvivors,
    defenderSurvivors,
    log,
  };
}
