import { expect, it } from 'vitest';
import { battleReport, highlights } from '../src/shared/report.js';
import { resolveAsyncBattle } from '../src/shared/battle.js';
import { createStarterBoard } from '../src/shared/units.js';

it('separates matching IDs, caps overkill and credits reflected kills to the defender', () => {
  const board = createStarterBoard();
  const unit = { ...board.units[0], hp: 2 };
  const attacker = { ...board, units: [unit] };
  const defender = { ...board, units: [{ ...unit, role: 'GUARDIAN' as const, hp: 5 }] };
  const teams = battleReport(attacker, defender, [{
    tick: 3, actorSide: 'ATTACKER', actorId: unit.id, targetId: unit.id,
    damage: 12, reflected: 3, actorRemainingHp: 0, targetRemainingHp: 0,
  }]);
  expect(teams.ATTACKER.get(unit.id)).toMatchObject({ dealt: 5, taken: 2, fellAt: 3 });
  expect(teams.DEFENDER.get(unit.id)).toMatchObject({ dealt: 2, taken: 5, fellAt: 3 });
  expect(unit.hp).toBe(2);
  expect(highlights(teams.DEFENDER).firstLoss?.fellAt).toBe(3);
  expect(highlights(teams.DEFENDER).mvp.dealt).toBe(2);
});

it('uses log order when a hit and a reflection eliminate two defenders on the same turn', () => {
  const board = createStarterBoard();
  const { log } = resolveAsyncBattle(board, board, 5918, true);
  const { DEFENDER } = battleReport(board, board, log);
  expect([...DEFENDER.values()].filter(row => row.fellAt === 36)).toHaveLength(2);
  expect(highlights(DEFENDER).firstLoss?.unit.id).toBe('u02');
});

it('adds armour details only to local replays without changing the fight', () => {
  const board = createStarterBoard();
  const normal = resolveAsyncBattle(board, board, 42);
  const replay = resolveAsyncBattle(board, board, 42, true);
  expect({ ...replay, log: replay.log.map(({ blocked, ...step }) => step) }).toEqual(normal);
  const teams = battleReport(board, board, replay.log);
  for (const team of [teams.ATTACKER, teams.DEFENDER]) {
    const { mvp, blocker } = highlights(team);
    expect(blocker.unit.role).toBe('GUARDIAN');
    expect(blocker.blocked).toBeGreaterThan(0);
    expect(mvp.dealt).toBe(Math.max(...[...team.values()].map(row => row.dealt)));
  }
});
