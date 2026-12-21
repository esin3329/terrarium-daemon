export type CreatureRole = 'PRODUCER' | 'PREDATOR' | 'GUARDIAN';
export type BattleSide = 'ATTACKER' | 'DEFENDER';

export interface UnitStats {
  hp: number;
  atk: number;
}

export interface ResourceCost {
  biomass: number;
  spores: number;
}

export interface TerrariumUnit extends UnitStats {
  id: string;
  role: CreatureRole;
  level: number;
  /** Column 0..5. Column 0 is the front line that faces the enemy. */
  x: number;
  /** Row 0..3. */
  y: number;
}

export interface TerrariumBoard {
  biomeId: string;
  units: TerrariumUnit[];
}

export interface OfflineYield {
  elapsedSeconds: number;
  biomassEarned: number;
  sporesEarned: number;
  /** Biomass consumed by PREDATOR upkeep during the elapsed window (already subtracted). */
  biomassUpkeep: number;
}

export interface BattleLogEntry {
  tick: number;
  actorSide: BattleSide;
  actorId: string;
  targetId: string;
  damage: number;
  /** Replay-only damage prevented by guardian armour before the HP cap. */
  blocked?: number;
  targetRemainingHp: number;
  /** Damage a GUARDIAN target reflected back to the actor (0 if none). */
  reflected: number;
  actorRemainingHp: number;
}

export interface AsyncBattleOutcome {
  rngSeed: number;
  winnerSide: BattleSide;
  totalTicks: number;
  rewardBiomass: number;
  rewardSpores: number;
  attackerSurvivors: number;
  defenderSurvivors: number;
  log: BattleLogEntry[];
}
