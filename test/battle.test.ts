import { describe, expect, it } from 'vitest';
import {
  MAX_OFFLINE_SECONDS,
  MAX_TICKS,
  REWARDS,
  calculateOfflineYield,
  computePowerRating,
  createRng,
  resolveAsyncBattle,
  validateBoard,
} from '../src/shared/battle.js';
import type { TerrariumBoard } from '../src/shared/types.js';
import { boardA, boardB, boardHuge } from './fixtures.js';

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
    // boardA: base 4 + producer lvl2*3 = 10 biomass/min; upkeep predator lvl3 = 3/min; spores 1 + 1 = 2/min
    const res = calculateOfflineYield(boardA, 0, 600); // 10 minutes
    expect(res.biomassUpkeep).toBe(30);
    expect(res.biomassEarned).toBe(100 - 30);
    expect(res.sporesEarned).toBe(20);
  });

  it('never lets upkeep make income negative', () => {
    const res = calculateOfflineYield(boardHuge, 0, 3600);
    expect(res.biomassEarned).toBe(0);
  });
});

describe('board validation & power rating', () => {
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
    expect({ winner: r.winnerSide, ticks: r.totalTicks, entries: r.log.length }).toMatchSnapshot();
  });
});
