import type { BattleLogEntry, TerrariumBoard } from './types.js';

function roster(board: TerrariumBoard) {
  return new Map(board.units.map(unit => [unit.id, {
    unit, hp: unit.hp, dealt: 0, taken: 0, blocked: 0, fellAt: null as number | null,
    lossIndex: Infinity,
  }]));
}

export function battleReport(attacker: TerrariumBoard, defender: TerrariumBoard, log: BattleLogEntry[]) {
  const teams = { ATTACKER: roster(attacker), DEFENDER: roster(defender) };
  for (const [index, step] of log.entries()) {
    const other = step.actorSide === 'ATTACKER' ? 'DEFENDER' : 'ATTACKER';
    const actor = teams[step.actorSide].get(step.actorId)!;
    const target = teams[other].get(step.targetId)!;
    target.blocked += step.blocked ?? 0;
    // HP deltas exclude overkill, including reflected damage.
    actor.dealt += target.hp - step.targetRemainingHp;
    target.dealt += actor.hp - step.actorRemainingHp;
    actor.hp = step.actorRemainingHp;
    target.hp = step.targetRemainingHp;
    if (!actor.hp) {
      actor.fellAt = step.tick;
      actor.lossIndex = index;
    }
    if (!target.hp) {
      target.fellAt = step.tick;
      target.lossIndex = index;
    }
    actor.taken = actor.unit.hp - actor.hp;
    target.taken = target.unit.hp - target.hp;
  }
  return teams;
}

export function highlights(team: ReturnType<typeof battleReport>['ATTACKER']) {
  const rows = [...team.values()];
  const mvp = rows.reduce((best, row) => row.dealt > best.dealt ? row : best);
  const blocker = rows.reduce((best, row) => row.blocked > best.blocked ? row : best);
  const firstLoss = rows.filter(row => row.fellAt !== null)
    .sort((a, b) => a.lossIndex - b.lossIndex)[0];
  return { mvp, blocker, firstLoss };
}
