import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { calculateOfflineYield, computePowerRating } from '../shared/battle.js';
import { createStarterBoard, createUnit, getBoardCost, hydrateBoard, STARTER_BUDGET } from '../shared/units.js';
import type { AsyncBattleOutcome, ResourceCost, TerrariumBoard } from '../shared/types.js';

export class InsufficientResourcesError extends Error {
  constructor(readonly required: ResourceCost, readonly available: ResourceCost) {
    super('Insufficient resources');
  }
}

export interface SnapshotRow {
  user_id: string;
  biome_id: string;
  power_rating: number;
  biomass: number;
  spores: number;
  board_json: string;
  last_synced_at: number;
  last_raid_at: number;
  last_auto_raid_at: number;
  is_bot: number;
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
export const MATCH_FALLBACK_RANGE = 0.30;
const MATCH_CANDIDATES = 10;
type ResolveBattle = (attacker: TerrariumBoard, defender: TerrariumBoard) => AsyncBattleOutcome;

export class TerrariumDb {
  readonly db: Database.Database;

  constructor(filename = process.env.DB_PATH || 'terrarium_daemon.sqlite') {
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        user_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS terrarium_snapshots (
        user_id        TEXT PRIMARY KEY,
        biome_id       TEXT NOT NULL,
        power_rating   INTEGER NOT NULL,
        biomass        INTEGER NOT NULL DEFAULT 0,
        spores         INTEGER NOT NULL DEFAULT 0,
        board_json     TEXT NOT NULL,
        last_synced_at INTEGER NOT NULL,
        last_raid_at   INTEGER NOT NULL DEFAULT 0,
        last_auto_raid_at INTEGER NOT NULL DEFAULT 0,
        is_bot         INTEGER NOT NULL DEFAULT 0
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
    this.db.transaction(() => this.migrateSnapshots()).immediate();
  }

  private migrateSnapshots() {
    const columns = this.db.pragma('table_info(terrarium_snapshots)') as { name: string }[];
    for (const name of ['last_raid_at', 'last_auto_raid_at', 'is_bot']) {
      if (!columns.some((column) => column.name === name)) {
        this.db.exec(`ALTER TABLE terrarium_snapshots ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
      }
    }
  }

  createUser(userId: string, tokenHash: string, createdAt: number): boolean {
    // Guest IDs are user-selectable. Never issue credentials for a seeded NPC.
    return this.db.prepare(
      `INSERT INTO users (user_id, token_hash, created_at)
       SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM terrarium_snapshots WHERE user_id = ? AND is_bot = 1)
       ON CONFLICT(user_id) DO NOTHING`
    ).run(userId, tokenHash, createdAt, userId).changes === 1;
  }

  findUserIdByTokenHash(tokenHash: string): string | undefined {
    return this.db.prepare('SELECT user_id FROM users WHERE token_hash = ?').pluck().get(tokenHash) as string | undefined;
  }

  close() {
    this.db.close();
  }

  getSnapshot(userId: string): SnapshotRow | undefined {
    return this.db.prepare('SELECT * FROM terrarium_snapshots WHERE user_id = ?').get(userId) as SnapshotRow | undefined;
  }

  syncSnapshot(userId: string, board: TerrariumBoard, powerRating: number, nowSec: number) {
    const tx = this.db.transaction(() => {
      const prev = this.getSnapshot(userId);
      const previousBoard: TerrariumBoard | undefined = prev && JSON.parse(prev.board_json);
      const offlineYield = calculateOfflineYield(previousBoard ?? board, prev?.last_synced_at ?? nowSec, nowSec);
      const available = {
        biomass: (prev?.biomass ?? STARTER_BUDGET.biomass) + offlineYield.biomassEarned,
        spores: (prev?.spores ?? STARTER_BUDGET.spores) + offlineYield.sporesEarned,
      };
      // Negative deltas refund the value of units removed or downgraded.
      const before = previousBoard ? getBoardCost(previousBoard) : { biomass: 0, spores: 0 };
      const after = getBoardCost(board);
      const biomass = after.biomass - before.biomass;
      const spores = after.spores - before.spores;
      if (biomass > available.biomass || spores > available.spores) {
        throw new InsufficientResourcesError({ biomass: Math.max(0, biomass), spores: Math.max(0, spores) }, available);
      }
      this.db
        .prepare(
          `INSERT INTO terrarium_snapshots (user_id, biome_id, power_rating, biomass, spores, board_json, last_synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             biome_id = excluded.biome_id,
             power_rating = excluded.power_rating,
             biomass = excluded.biomass,
             spores = excluded.spores,
             board_json = excluded.board_json,
             last_synced_at = excluded.last_synced_at`
        )
        .run(userId, board.biomeId, powerRating, available.biomass - biomass, available.spores - spores, JSON.stringify(board), nowSec);
      return { offlineYield, row: this.getSnapshot(userId)! };
    });
    return tx.immediate();
  }

  seedBotSnapshots(nowSec: number): number {
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO terrarium_snapshots
        (user_id, biome_id, power_rating, board_json, last_synced_at, is_bot)
      SELECT ?, ?, ?, ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE user_id = ?)
    `);
    const roles = ['GUARDIAN', 'PREDATOR', 'PRODUCER'] as const;
    const formation = (level: number, count: number): TerrariumBoard => ({
      biomeId: 'moss-cave',
      units: Array.from({ length: count }, (_, j) =>
        createUnit(roles[j % roles.length], level, j % 6, Math.floor(j / 6))),
    });
    const tiers = [
      formation(1, 3), createStarterBoard(), formation(3, 7),
      formation(5, 10), formation(7, 15), formation(10, 24),
    ];
    return this.db.transaction(() => {
      let inserted = 0;
      for (const [i, tier] of tiers.entries()) {
        const id = `bot-tier-${i + 1}`;
        const board = hydrateBoard(tier);
        inserted += insert.run(id, board.biomeId, computePowerRating(board), JSON.stringify(board), nowSec, id).changes;
      }
      return inserted;
    }).immediate();
  }

  findOpponent(attackerId: string, powerRating: number): SnapshotRow | undefined {
    const query = this.db.prepare(
      `SELECT * FROM terrarium_snapshots
         WHERE user_id != ? AND power_rating BETWEEN ? AND ?
         ORDER BY ABS(power_rating - ?) ASC LIMIT ?`
    );
    for (const range of [MATCH_RANGE, MATCH_FALLBACK_RANGE]) {
      const delta = Math.floor(powerRating * range);
      const candidates = query.all(attackerId, powerRating - delta, powerRating + delta,
        powerRating, MATCH_CANDIDATES) as SnapshotRow[];
      if (candidates.length) return candidates[crypto.randomInt(candidates.length)];
    }
    return undefined;
  }

  getAutoRaidEligibleUserIds(nowSec: number, intervalSec: number, limit = 100): string[] {
    // Rotate the batch so unmatched players cannot permanently block later users.
    return this.db.prepare(`
      SELECT user_id FROM terrarium_snapshots WHERE is_bot = 0
        AND ? - (CASE WHEN last_auto_raid_at > 0 THEN last_auto_raid_at ELSE last_synced_at END) >= ?
      ORDER BY random() LIMIT ?
    `).pluck().all(nowSec, intervalSec, limit) as string[];
  }

  executeAutoRaid(userId: string, nowSec: number, intervalSec: number, resolve: ResolveBattle) {
    return this.db.transaction(() => {
      const attacker = this.getSnapshot(userId);
      if (!attacker || attacker.is_bot !== 0) return { status: 'ineligible' } as const;
      const previous = attacker.last_auto_raid_at > 0 ? attacker.last_auto_raid_at : attacker.last_synced_at;
      if (nowSec - previous < intervalSec) return { status: 'ineligible' } as const;
      return this.recordRaid(attacker, nowSec, 'last_auto_raid_at', resolve);
    }).immediate();
  }

  pruneOldBattles(nowSec: number, {
    claimedTtlSec = 7 * 24 * 60 * 60, unclaimedTtlSec = 30 * 24 * 60 * 60,
  }: { claimedTtlSec?: number; unclaimedTtlSec?: number } = {}): number {
    return this.db.prepare(`
      DELETE FROM async_battles WHERE (reward_claimed = 1 AND created_at < ?)
        OR (reward_claimed = 0 AND created_at < ?)
    `).run(nowSec - claimedTtlSec, nowSec - unclaimedTtlSec).changes;
  }

  executeRaid(
    userId: string,
    nowSec: number,
    raidCooldownSec: number,
    resolve: ResolveBattle
  ) {
    return this.db.transaction(() => {
      const attacker = this.getSnapshot(userId);
      if (!attacker) return { status: 'missing' } as const;
      const elapsed = nowSec - attacker.last_raid_at;
      if (attacker.last_raid_at > 0 && elapsed < raidCooldownSec) {
        return { status: 'cooldown', retryAfterSeconds: raidCooldownSec - elapsed } as const;
      }
      return this.recordRaid(attacker, nowSec, 'last_raid_at', resolve);
    }).immediate();
  }

  private recordRaid(
    attacker: SnapshotRow, nowSec: number, timestamp: 'last_raid_at' | 'last_auto_raid_at', resolve: ResolveBattle
  ) {
    const userId = attacker.user_id;
    const defender = this.findOpponent(userId, attacker.power_rating);
    if (!defender) return { status: 'no_opponent' } as const;

    // Legacy snapshots may still contain client-provided combat stats.
    const attackerBoard = hydrateBoard(JSON.parse(attacker.board_json));
    const defenderBoard = hydrateBoard(JSON.parse(defender.board_json));
    const outcome = resolve(attackerBoard, defenderBoard);
    const battleId = crypto.randomUUID();
    this.db.prepare(`UPDATE terrarium_snapshots SET ${timestamp} = ? WHERE user_id = ?`).run(nowSec, userId);
    this.saveBattle({
      battle_id: battleId,
      attacker_id: userId,
      defender_id: defender.user_id,
      rng_seed: outcome.rngSeed,
      winner_side: outcome.winnerSide,
      reward_biomass: outcome.rewardBiomass,
      reward_spores: outcome.rewardSpores,
      created_at: nowSec,
      attacker_board_json: JSON.stringify(attackerBoard),
      defender_board_json: JSON.stringify(defenderBoard),
    });
    return {
      status: 'ok',
      battleId,
      defenderId: defender.user_id,
      attackerPower: attacker.power_rating,
      defenderPower: defender.power_rating,
      outcome,
    } as const;
  }

  private saveBattle(row: Omit<BattleRow, 'reward_claimed'>) {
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
