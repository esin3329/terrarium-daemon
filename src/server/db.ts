import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import type { TerrariumBoard } from '../shared/types.js';

export interface SnapshotRow {
  user_id: string;
  biome_id: string;
  power_rating: number;
  biomass: number;
  spores: number;
  board_json: string;
  last_synced_at: number;
}

export interface BattleRow {
  battle_id: string;
  attacker_id: string;
  defender_id: string;
  rng_seed: number;
  winner_side: 'ATTACKER' | 'DEFENDER';
  reward_biomass: number;
  reward_spores: number;
  reward_claimed: number;
  created_at: number;
  attacker_board_json: string;
  defender_board_json: string;
}

export const MATCH_RANGE = 0.15; // ±15% power_rating
const MATCH_CANDIDATES = 10;

export class TerrariumDb {
  readonly db: Database.Database;

  constructor(filename = process.env.DB_PATH || 'terrarium_daemon.sqlite') {
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS terrarium_snapshots (
        user_id        TEXT PRIMARY KEY,
        biome_id       TEXT NOT NULL,
        power_rating   INTEGER NOT NULL,
        biomass        INTEGER NOT NULL DEFAULT 0,
        spores         INTEGER NOT NULL DEFAULT 0,
        board_json     TEXT NOT NULL,
        last_synced_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_snapshots_power ON terrarium_snapshots(power_rating);

      CREATE TABLE IF NOT EXISTS async_battles (
        battle_id           TEXT PRIMARY KEY,
        attacker_id         TEXT NOT NULL,
        defender_id         TEXT NOT NULL,
        rng_seed            INTEGER NOT NULL,
        winner_side         TEXT NOT NULL CHECK (winner_side IN ('ATTACKER','DEFENDER')),
        reward_biomass      INTEGER NOT NULL,
        reward_spores       INTEGER NOT NULL,
        reward_claimed      INTEGER NOT NULL DEFAULT 0,
        created_at          INTEGER NOT NULL,
        -- Frozen copies of both boards so the client can replay the exact fight later,
        -- even after either player re-arranges their terrarium.
        attacker_board_json TEXT NOT NULL,
        defender_board_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_battles_attacker ON async_battles(attacker_id, reward_claimed);
      CREATE INDEX IF NOT EXISTS idx_battles_defender ON async_battles(defender_id, created_at);
    `);
  }

  close() {
    this.db.close();
  }

  getSnapshot(userId: string): SnapshotRow | undefined {
    return this.db.prepare('SELECT * FROM terrarium_snapshots WHERE user_id = ?').get(userId) as SnapshotRow | undefined;
  }

  /**
   * Settles offline production and stores the new snapshot in one transaction.
   * `settle` receives the previous row (if any) and returns the resources to add.
   */
  syncSnapshot(
    userId: string,
    board: TerrariumBoard,
    powerRating: number,
    nowSec: number,
    settle: (prev: SnapshotRow | undefined) => { biomass: number; spores: number }
  ): { prev: SnapshotRow | undefined; row: SnapshotRow } {
    const tx = this.db.transaction(() => {
      const prev = this.getSnapshot(userId);
      const add = settle(prev);
      this.db
        .prepare(
          `INSERT INTO terrarium_snapshots (user_id, biome_id, power_rating, biomass, spores, board_json, last_synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             biome_id = excluded.biome_id,
             power_rating = excluded.power_rating,
             biomass = terrarium_snapshots.biomass + excluded.biomass,
             spores = terrarium_snapshots.spores + excluded.spores,
             board_json = excluded.board_json,
             last_synced_at = excluded.last_synced_at`
        )
        .run(userId, board.biomeId, powerRating, add.biomass, add.spores, JSON.stringify(board), nowSec);
      return { prev, row: this.getSnapshot(userId)! };
    });
    return tx.immediate();
  }

  /** Picks a random opponent among the closest snapshots within ±15% power_rating. */
  findOpponent(attackerId: string, powerRating: number): SnapshotRow | undefined {
    const minP = Math.floor(powerRating * (1 - MATCH_RANGE));
    const maxP = Math.ceil(powerRating * (1 + MATCH_RANGE));
    const candidates = this.db
      .prepare(
        `SELECT * FROM terrarium_snapshots
         WHERE user_id != ? AND power_rating BETWEEN ? AND ?
         ORDER BY ABS(power_rating - ?) ASC LIMIT ?`
      )
      .all(attackerId, minP, maxP, powerRating, MATCH_CANDIDATES) as SnapshotRow[];
    if (candidates.length === 0) return undefined;
    return candidates[crypto.randomInt(candidates.length)];
  }

  saveBattle(row: Omit<BattleRow, 'reward_claimed'>) {
    this.db
      .prepare(
        `INSERT INTO async_battles
         (battle_id, attacker_id, defender_id, rng_seed, winner_side, reward_biomass, reward_spores,
          reward_claimed, created_at, attacker_board_json, defender_board_json)
         VALUES (@battle_id, @attacker_id, @defender_id, @rng_seed, @winner_side, @reward_biomass, @reward_spores,
          0, @created_at, @attacker_board_json, @defender_board_json)`
      )
      .run(row);
  }

  getUnclaimedRewards(userId: string, limit = 20): BattleRow[] {
    return this.db
      .prepare(
        `SELECT * FROM async_battles WHERE attacker_id = ? AND reward_claimed = 0
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(userId, limit) as BattleRow[];
  }

  getRecentDefenses(userId: string, sinceSec: number, limit = 20): BattleRow[] {
    return this.db
      .prepare(
        `SELECT * FROM async_battles WHERE defender_id = ? AND created_at >= ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(userId, sinceSec, limit) as BattleRow[];
  }

  /**
   * Double-spend safe claim: the conditional UPDATE and the resource increment run in one transaction.
   * Only the first caller sees changes === 1; every retry or concurrent request gets claimed: false.
   */
  claimBattleReward(
    battleId: string,
    userId: string
  ): { claimed: false } | { claimed: true; biomass: number; spores: number; totals: { biomass: number; spores: number } } {
    const tx = this.db.transaction(() => {
      const updated = this.db
        .prepare(
          `UPDATE async_battles SET reward_claimed = 1
           WHERE battle_id = ? AND reward_claimed = 0 AND attacker_id = ?`
        )
        .run(battleId, userId);
      if (updated.changes !== 1) return { claimed: false as const };

      const battle = this.db
        .prepare(`SELECT reward_biomass, reward_spores FROM async_battles WHERE battle_id = ?`)
        .get(battleId) as { reward_biomass: number; reward_spores: number };
      const credited = this.db
        .prepare(`UPDATE terrarium_snapshots SET biomass = biomass + ?, spores = spores + ? WHERE user_id = ?`)
        .run(battle.reward_biomass, battle.reward_spores, userId);
      if (credited.changes !== 1) throw new Error('attacker snapshot missing during claim'); // rolls back

      const snap = this.getSnapshot(userId)!;
      return {
        claimed: true as const,
        biomass: battle.reward_biomass,
        spores: battle.reward_spores,
        totals: { biomass: snap.biomass, spores: snap.spores },
      };
    });
    return tx.immediate();
  }
}
