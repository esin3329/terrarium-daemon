import { expect, it } from 'vitest';
import { battleReport } from '../src/shared/report.js';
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
});
