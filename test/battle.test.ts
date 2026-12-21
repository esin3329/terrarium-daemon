import { describe, expect, it } from 'vitest';
import {
  MAX_OFFLINE_SECONDS,
  MAX_TICKS,
  REWARDS,
  calculateOfflineYield,
  foodChain,
  forestBalance,
  nutrientRate,
  advanceSoil,
  estimateOfflineYield,
  idleClockOrigin,
  computePowerRating,
  createRng,
  resolveAsyncBattle,
  validateBoard,
} from '../src/shared/battle.js';
import type { TerrariumBoard } from '../src/shared/types.js';
import {
  STARTER_BUDGET,
  createStarterBoard,
  moveUnit,
  createUnit,
  getBoardCost,
  getUnitStats,
  getUnitTotalCost,
  hydrateBoard,
} from '../src/shared/units.js';
import { boardA, boardB, boardHuge } from './fixtures.js';

describe('unit rules', () => {
  it.each([
    ['PRODUCER', 1, 38, 3, 40, 0],
    ['PREDATOR', 1, 62, 14, 70, 10],
    ['GUARDIAN', 1, 110, 6, 60, 5],
    ['PRODUCER', 10, 110, 12, 1390, 225],
    ['PREDATOR', 10, 170, 50, 2320, 460],
    ['GUARDIAN', 10, 290, 24, 2085, 365],
  ] as const)('computes %s stats and cumulative cost at level %i', (role, level, hp, atk, biomass, spores) => {
    expect(getUnitStats(role, level)).toEqual({ hp, atk });
    expect(getUnitTotalCost(role, level)).toEqual({ biomass, spores });
  });

  it('hydrates independent copies and preserves identity and position', () => {
    const before = structuredClone(boardA);
    const hydrated = hydrateBoard(boardA);
    expect(hydrated).toEqual({
      biomeId: boardA.biomeId,
      units: [
        { ...before.units[0], hp: 150, atk: 10 },
        { ...before.units[1], hp: 86, atk: 22 },
        { ...before.units[2], hp: 46, atk: 4 },
      ],
    });
    hydrated.units.forEach((unit, i) => expect(unit).not.toBe(boardA.units[i]));
    expect(boardA).toEqual(before);
  });

  it('creates a valid starter formation within both budget limits', () => {
    const board = createStarterBoard();
    expect(board.biomeId).toBe('moss-cave');
    expect(board.units).toEqual([
      createUnit('GUARDIAN', 2, 0, 1, 'u01'),
      createUnit('GUARDIAN', 2, 0, 2, 'u02'),
      createUnit('PREDATOR', 2, 1, 1, 'u11'),
      createUnit('PRODUCER', 2, 3, 0, 'u30'),
      createUnit('PRODUCER', 2, 3, 3, 'u33'),
    ]);
    expect(validateBoard(board)).toEqual([]);
    const cost = getBoardCost(board);
    expect(cost).toEqual({ biomass: 470, spores: 56 });
    expect(cost.biomass).toBeLessThanOrEqual(STARTER_BUDGET.biomass);
    expect(cost.spores).toBeLessThanOrEqual(STARTER_BUDGET.spores);
  });
});

it('moves and swaps residents while preserving order, identity and total cost', () => {
  const board = createStarterBoard();
  const first = board.units[0];
  const moved = moveUnit(board, first.id, 5, 0);
  const swapped = moveUnit(moved, first.id, 1, 1);
  expect(first).toMatchObject({ x: 0, y: 1 });
  expect(moved.units[0]).toMatchObject({ x: 5, y: 0 });
  expect(swapped.units[2]).toMatchObject({ x: 5, y: 0 });
  expect(swapped.units.map(u => u.id)).toEqual(board.units.map(u => u.id));
  expect(getBoardCost(swapped)).toEqual(getBoardCost(board));
  expect(validateBoard(swapped)).toEqual([]);
});

describe('forest balance', () => {
  const starter = createStarterBoard();
  it('rewards balanced chains without penalizing a missing role', () => {
    expect(forestBalance(starter)).toMatchObject({ score: 100, bonus: 1 });
    expect(calculateOfflineYield(starter, 0, 60).biomassEarned).toBe(17);
    for (const role of ['GUARDIAN', 'PRODUCER', 'PREDATOR']) {
      const partial = { ...starter, units: starter.units.filter(u => u.role !== role) };
      expect(forestBalance(partial)).toMatchObject({ score: 0, bonus: 0 });
    }
    const extra = structuredClone(starter);
    extra.units.find(u => u.role === 'PRODUCER')!.level++;
    expect(forestBalance(extra)).toMatchObject({ score: 80, bonus: 1, limit: 'grazers' });
    expect(forestBalance(boardA)).toMatchObject({ limit: 'prey', bonus: 0 });
  });

  it('uses the saved colony for the same preview and payout when compost is limiting', () => {
    const board = { ...starter, units: starter.units.map(u => ({ ...u, level: 7 })) };
    expect(forestBalance(board)).toMatchObject({ score: 71, bonus: 0, limit: 'soil' });
    expect(forestBalance(board, 4)).toMatchObject({ score: 85, bonus: 1 });
    const cached = { board, care: { level: 4 }, receivedAtMs: 0 };
    expect(estimateOfflineYield(cached, 60000)).toEqual(calculateOfflineYield(board, 0, 60, 4));
    expect(calculateOfflineYield(board, 0, 60, 4).biomassEarned)
      .toBe(calculateOfflineYield(board, 0, 60, 1).biomassEarned + 1);
  });
});

describe('offline income preview', () => {
  const board = createStarterBoard();
  const syncedAt = 1_797_750_000;

  it.each([-3600000, 0, 5000])('projects the next server cutoff with a %i ms clock offset', offset => {
    // Server sample at .700, 50 ms each way. After 72.213 local seconds
    // the next request arrives at .700 + .050 + 72.213 + .050 = 73.013.
    const serverMs = syncedAt * 1000 + 700;
    const receivedAtMs = serverMs + offset + 50;
    const idleOriginMs = idleClockOrigin(receivedAtMs, 100, syncedAt, serverMs);
    const cached = JSON.parse(JSON.stringify({ board, receivedAtMs, idleOriginMs }));
    expect(estimateOfflineYield(cached, receivedAtMs + 72199)?.biomassEarned).toBe(20);
    expect(estimateOfflineYield(cached, receivedAtMs + 72213)).toEqual(
      calculateOfflineYield(board, syncedAt, syncedAt + 73));
  });

  it('ignores stalled requests and falls back for older or inconsistent responses', () => {
    const ms = syncedAt * 1000;
    expect(idleClockOrigin(5000, 12000, syncedAt, ms + 900)).toBe(4100);
    expect(idleClockOrigin(5000, 100, syncedAt)).toBe(5000);
    expect(idleClockOrigin(5000, 100, syncedAt, ms + 1000)).toBe(5000);
  });

  it.each([1000, -60000, 3600000])('ignores a fixed device offset of %i ms across reloads', offset => {
    const receivedAtMs = syncedAt * 1000 + offset + 900;
    const cached = JSON.parse(JSON.stringify({ board, syncedAt, receivedAtMs }));
    const paid = calculateOfflineYield(board, syncedAt, syncedAt + 72);
    expect(paid.biomassEarned).toBe(20);
    expect(estimateOfflineYield(cached, receivedAtMs + 72999)).toEqual(paid);
    expect(estimateOfflineYield(cached, receivedAtMs + 73000)?.biomassEarned).toBe(21);
  });

  it('requires a local anchor and respects rollback and the payout cap', () => {
    expect(estimateOfflineYield(null, 1000)).toBeNull();
    expect(estimateOfflineYield({ board }, 1000)).toBeNull();
    const snapshot = { board, receivedAtMs: 2000 };
    expect(estimateOfflineYield(snapshot, 1000)?.elapsedSeconds).toBe(0);
    expect(estimateOfflineYield(snapshot, 90000000)?.elapsedSeconds).toBe(MAX_OFFLINE_SECONDS);
  });
});

describe('offline yield (server timestamps)', () => {
  it('caps elapsed time at 24h', () => {
    const res = calculateOfflineYield(boardA, 1000, 1000 + 200_000);
    expect(res.elapsedSeconds).toBe(MAX_OFFLINE_SECONDS);
    expect(res).toEqual(calculateOfflineYield(boardA, 1000, 1000 + MAX_OFFLINE_SECONDS));
  });

  it('gives nothing when the client clock is ahead of the server (negative elapsed)', () => {
    const res = calculateOfflineYield(boardA, 5000, 1000);
    expect(res).toEqual({ elapsedSeconds: 0, biomassEarned: 0, sporesEarned: 0, biomassUpkeep: 0 });
  });

  it('computes producer income and subtracts predator upkeep', () => {
    // base 4 + producer 6 + decomposer 1; upkeep 3/min; spores 2/min
    const res = calculateOfflineYield(boardA, 0, 600); // 10 minutes
    expect(res.biomassUpkeep).toBe(30);
    expect(res.biomassEarned).toBe(110 - 30);
    expect(res.sporesEarned).toBe(20);
  });

  it('routes grazed fruit into soil and limits hunting without consuming units', () => {
    const board = createStarterBoard();
    const before = structuredClone(board);
    expect(foodChain(board)).toMatchObject({ fruit: 4, grazed: 4, prey: 2, hunted: 2, organic: 6 });
    expect(foodChain(boardA)).toMatchObject({ grazed: 2, hunted: 1, organic: 5 });
    const grazers = { ...board, units: board.units.filter(u => u.role !== 'PREDATOR') };
    expect(nutrientRate(grazers)).toBe(2);
    expect(foodChain({ ...board, units: board.units.filter(u => u.role !== 'PRODUCER') }))
      .toMatchObject({ grazed: 0, hunted: 0, organic: 2 });
    expect(board).toEqual(before);
  });

  it('limits recycling by both inputs and caps it at five', () => {
    const rate = (producer: number, predator: number) => nutrientRate({
      ...boardA, units: boardA.units.filter(u => u.role !== 'GUARDIAN').map(u => ({
        ...u, level: u.role === 'PRODUCER' ? producer : predator,
      })),
    });
    expect(nutrientRate({ ...boardA, units: [] })).toBe(0);
    expect(rate(1, 3)).toBe(0);
    expect(rate(5, 3)).toBe(2);
    expect(rate(10, 1)).toBe(1);
    expect(rate(10, 10)).toBe(5);
  });

  it('stores litter while dormant, catches up at five per minute and stops at capacity', () => {
    const starter = createStarterBoard();
    const dormant = { ...starter, units: starter.units.filter(u => u.role === 'PRODUCER') };
    const empty = { leaves: 0, organic: 0, nutrients: 0 };
    const leaves = advanceSoil(dormant, empty, 120);
    expect(leaves).toEqual({ ...empty, leaves: 480 });
    const stock = { ...leaves, organic: 240 };
    expect(advanceSoil(starter, stock, 60, 4).nutrients).toBe(360);
    expect(advanceSoil(starter, { ...stock, leaves: 600, organic: 300 }, 60, 8).nutrients).toBe(420);
    const active = advanceSoil(starter, stock, 60);
    expect(active).toEqual({ leaves: 120, organic: 300, nutrients: 300 });
    expect(advanceSoil(starter, advanceSoil(starter, stock, 23), 37)).toEqual(active);
    expect(advanceSoil(starter, empty, -1)).toEqual(empty);
    expect(advanceSoil(starter, empty, 999999)).toEqual({ leaves: 7200, organic: 7200, nutrients: 7200 });
  });

  it('never lets upkeep make income negative', () => {
    const res = calculateOfflineYield(boardHuge, 0, 3600);
    expect(res.biomassEarned).toBe(0);
  });
});

describe('board validation & power rating', () => {
  it.each([
    { level: 0 }, { level: 11 }, { level: 1.5 }, { id: '' }, { id: 'a'.repeat(33) }, { id: 1 }, { role: 'UNKNOWN' },
  ])('rejects invalid unit data %j', (patch) => {
    const board = { ...boardA, units: [{ ...boardA.units[0], ...patch }] } as TerrariumBoard;
    expect(validateBoard(board)).not.toEqual([]);
  });

  it('accepts a valid board', () => {
    expect(validateBoard(boardA)).toEqual([]);
  });

  it('rejects out-of-grid, duplicate cells and duplicate ids', () => {
    const bad: TerrariumBoard = {
      biomeId: 'x',
      units: [
        { id: 'a', role: 'PRODUCER', level: 1, hp: 10, atk: 1, x: 6, y: 0 },
        { id: 'b', role: 'PRODUCER', level: 1, hp: 10, atk: 1, x: 0, y: 0 },
        { id: 'b', role: 'PRODUCER', level: 1, hp: 10, atk: 1, x: 0, y: 0 },
      ],
    };
    const errors = validateBoard(bad).join('\n');
    expect(errors).toMatch(/outside the 6x4 grid/);
    expect(errors).toMatch(/duplicate unit id "b"/);
    expect(errors).toMatch(/occupied twice/);
  });

  it('rewards guardians on the front line', () => {
    const front = computePowerRating(boardA);
    const back = computePowerRating({
      ...boardA,
      units: boardA.units.map((u) => (u.id === 'g1' ? { ...u, x: 5 } : u)),
    });
    expect(front).toBeGreaterThan(back);
  });
});

describe('deterministic battle engine', () => {
  it('starts both sides at canonical index zero on tick one', () => {
    const reversed = { ...boardA, units: [...boardA.units].reverse() };
    const { log } = resolveAsyncBattle(reversed, boardB, 42);
    expect(log.slice(0, 2)).toMatchObject([
      { tick: 1, actorSide: 'ATTACKER', actorId: 'g1' },
      { tick: 1, actorSide: 'DEFENDER', actorId: 'g2' },
    ]);
  });

  it('continues at the next canonical slot after the first actor dies', () => {
    const team = { ...boardA, units: [{ ...boardA.units[0], hp: 1 }, ...boardA.units.slice(1)] };
    const enemy = { ...boardB, units: [{ ...boardB.units[1], hp: 1000, atk: 5 }] };
    const { log } = resolveAsyncBattle(team, enemy, 7);
    expect(log[1]).toMatchObject({ targetId: 'g1', targetRemainingHp: 0 });
    expect(log.filter(e => e.actorSide === 'ATTACKER').slice(0, 5).map(e => e.actorId))
      .toEqual(['g1', 'p1', 'r1', 'p1', 'r1']);
  });

  it('skips the damage roll and reflection at zero attack', () => {
    const attacker = { ...boardA, units: [{ ...boardA.units[1], atk: 0 }] };
    const defender = { ...boardB, units: [{ ...boardB.units[0], atk: 100 }] };
    const { log } = resolveAsyncBattle(attacker, defender, 42);
    expect(log[0]).toMatchObject({ targetId: 'g2', damage: 0, reflected: 0, targetRemainingHp: 115, actorRemainingHp: 70 });
    const rng = createRng(42);
    rng(); // attacker target
    rng(); // defender target
    expect(log[1].damage).toBe(Math.round(100 * (0.9 + rng() * 0.25)));
  });

  it('rng is reproducible and in [0,1)', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 1000; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('produces an identical replay for the same seed', () => {
    const r1 = resolveAsyncBattle(boardA, boardB, 987654);
    const r2 = resolveAsyncBattle(boardA, boardB, 987654);
    expect(r1).toEqual(r2);
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
  });

  it('does not depend on the order units were sent in', () => {
    const shuffled = { ...boardA, units: [...boardA.units].reverse() };
    expect(resolveAsyncBattle(shuffled, boardB, 1234)).toEqual(resolveAsyncBattle(boardA, boardB, 1234));
  });

  it('different seeds produce different fights', () => {
    const logs = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => JSON.stringify(resolveAsyncBattle(boardA, boardB, s).log)));
    expect(logs.size).toBeGreaterThan(1);
  });

  it('never mutates the input snapshots (Zero-Griefing)', () => {
    const before = JSON.stringify([boardA, boardB]);
    resolveAsyncBattle(boardA, boardB, 55);
    expect(JSON.stringify([boardA, boardB])).toBe(before);
  });

  it('guardians are targeted first and reflect damage', () => {
    const r = resolveAsyncBattle(boardA, boardB, 7);
    const firstHit = r.log[0];
    expect(firstHit.targetId).toBe('g2');
    expect(firstHit.reflected).toBeGreaterThan(0);
    expect(r.log.some((e) => e.reflected > 0)).toBe(true);
  });

  it('ends within MAX_TICKS and pays rewards by winner', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const r = resolveAsyncBattle(boardA, boardB, seed);
      expect(r.totalTicks).toBeLessThanOrEqual(MAX_TICKS);
      const reward = r.winnerSide === 'ATTACKER' ? REWARDS.win : REWARDS.loss;
      expect([r.rewardBiomass, r.rewardSpores]).toEqual([reward.biomass, reward.spores]);
      if (r.winnerSide === 'ATTACKER') expect(r.defenderSurvivors).toBe(0);
    }
  });

  it('an overwhelming attacker wins', () => {
    const r = resolveAsyncBattle(boardHuge, boardA, 3);
    expect(r.winnerSide).toBe('ATTACKER');
  });

  it('a stalemate counts as a successful defence', () => {
    const wall: TerrariumBoard = {
      biomeId: 'w',
      units: [{ id: 'w', role: 'GUARDIAN', level: 1, hp: 10000, atk: 0, x: 0, y: 0 }],
    };
    const r = resolveAsyncBattle(wall, wall, 9);
    expect(r.totalTicks).toBe(MAX_TICKS);
    expect(r.winnerSide).toBe('DEFENDER');
  });

  it('matches a golden snapshot so engine changes are deliberate', () => {
    const r = resolveAsyncBattle(boardA, boardB, 20261215);
    expect({
      winner: r.winnerSide,
      ticks: r.totalTicks,
      entries: r.log.length,
      actors: r.log.map(entry => entry.actorId).join(' '),
    }).toMatchSnapshot();
  });
});
