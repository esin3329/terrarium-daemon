import Database from 'better-sqlite3';
import { INSERT_BOT, SCHEMA, SNAPSHOT_MIGRATIONS, SqliteStoreBase, type BattleRow, type TerrariumStore } from './store.js';

export { InsufficientResourcesError, MATCH_RANGE, MATCH_FALLBACK_RANGE, type SnapshotRow, type BattleRow } from './store.js';

export class TerrariumDb extends SqliteStoreBase implements TerrariumStore {
  readonly driver = 'sqlite';
  readonly db: Database.Database;

  constructor(filename = process.env.DB_PATH || 'terrarium_daemon.sqlite') {
    super();
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(SCHEMA.join('\n'));
    this.db.transaction(() => this.migrateSnapshots()).immediate();
  }

  ping(): boolean {
    this.db.prepare('SELECT 1').get();
    return true;
  }

  protected atomic<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  protected rows<T>(sql: string, ...values: (string | number)[]) {
    return this.db.prepare(sql).all(...values) as T[];
  }

  protected run(sql: string, ...values: (string | number)[]) {
    this.db.prepare(sql).run(...values);
  }

  protected botInserter() {
    const insert = this.db.prepare(INSERT_BOT);
    return (...values: (string | number)[]) => insert.run(...values).changes;
  }

  private migrateSnapshots() {
    const columns = this.db.pragma('table_info(terrarium_snapshots)') as { name: string }[];
    for (const name of SNAPSHOT_MIGRATIONS) {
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

  close() {
    this.db.close();
  }

  pruneOldBattles(nowSec: number, {
    claimedTtlSec = 7 * 24 * 60 * 60, unclaimedTtlSec = 30 * 24 * 60 * 60,
  }: { claimedTtlSec?: number; unclaimedTtlSec?: number } = {}): number {
    return this.db.prepare(`
      DELETE FROM async_battles WHERE (reward_claimed = 1 AND created_at < ?)
        OR (reward_claimed = 0 AND created_at < ?)
    `).run(nowSec - claimedTtlSec, nowSec - unclaimedTtlSec).changes;
  }

  protected saveBattle(row: Omit<BattleRow, 'reward_claimed'>) {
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

  /**
   * Double-spend safe claim: the conditional UPDATE and the resource increment run in one transaction.
   * Only the first caller sees changes === 1; every retry or concurrent request gets claimed: false.
   */
  claimBattleReward(
    battleId: string,
    userId: string,
    nowSec = Math.floor(Date.now() / 1000)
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
      this.countActivity(userId, nowSec, 'claim');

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
