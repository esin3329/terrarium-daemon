import { DurableObject } from 'cloudflare:workers';
import { createApp } from '../src/server/app.js';
import { runAutoRaidTick } from '../src/server/scheduler.js';
import {
  INSERT_BOT, SCHEMA, SNAPSHOT_MIGRATIONS, SqliteStoreBase, type BattleRow, type TerrariumStore,
} from '../src/server/store.js';

export interface SqlCursor {
  toArray(): unknown[];
}

export interface SqlStorage {
  exec(query: string, ...bindings: (string | number)[]): SqlCursor;
}

export interface DurableObjectStorage {
  sql: SqlStorage;
  transactionSync<T>(cb: () => T): T;
}

export class DoTerrariumStore extends SqliteStoreBase implements TerrariumStore {
  readonly driver = 'do-sqlite';

  constructor(private readonly storage: DurableObjectStorage) {
    super();
    this.atomic(() => {
      for (const statement of SCHEMA) this.run(statement);
      const columns = this.rows<{ name: string }>('PRAGMA table_info(terrarium_snapshots)');
      for (const name of SNAPSHOT_MIGRATIONS) {
        if (!columns.some((column) => column.name === name)) {
          this.run(`ALTER TABLE terrarium_snapshots ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
        }
      }
    });
  }

  protected atomic<T>(fn: () => T): T {
    return this.storage.transactionSync(fn);
  }

  protected rows<T>(sql: string, ...values: (string | number)[]): T[] {
    return this.storage.sql.exec(sql, ...values).toArray() as T[];
  }

  protected run(sql: string, ...values: (string | number)[]) {
    this.storage.sql.exec(sql, ...values);
  }

  ping() {
    return this.rows('SELECT 1').length === 1;
  }

  close() {
    // The Durable Object runtime owns the connection.
  }

  createUser(userId: string, tokenHash: string, createdAt: number): boolean {
    const rows = this.rows(
      `INSERT INTO users (user_id, token_hash, created_at)
       SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM terrarium_snapshots WHERE user_id = ? AND is_bot = 1)
       ON CONFLICT(user_id) DO NOTHING RETURNING user_id`,
      userId, tokenHash, createdAt, userId);
    return rows.length === 1;
  }

  protected botInserter() {
    return (...values: (string | number)[]) => this.rows(INSERT_BOT + ' RETURNING user_id', ...values).length;
  }

  protected saveBattle(row: Omit<BattleRow, 'reward_claimed'>) {
    this.run(
      `INSERT INTO async_battles
       (battle_id, attacker_id, defender_id, rng_seed, winner_side, reward_biomass, reward_spores,
        reward_claimed, created_at, attacker_board_json, defender_board_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      row.battle_id, row.attacker_id, row.defender_id, row.rng_seed, row.winner_side,
      row.reward_biomass, row.reward_spores, row.created_at, row.attacker_board_json, row.defender_board_json);
  }

  claimBattleReward(battleId: string, userId: string, nowSec = Math.floor(Date.now() / 1000)) {
    return this.atomic(() => {
      const [reward] = this.rows<Pick<BattleRow, 'reward_biomass' | 'reward_spores'>>(
        `UPDATE async_battles SET reward_claimed = 1
         WHERE battle_id = ? AND reward_claimed = 0 AND attacker_id = ?
         RETURNING reward_biomass, reward_spores`, battleId, userId);
      if (!reward) return { claimed: false } as const;

      const { reward_biomass: biomass, reward_spores: spores } = reward;
      const [totals] = this.rows<{ biomass: number; spores: number }>(
        `UPDATE terrarium_snapshots SET biomass = biomass + ?, spores = spores + ?
         WHERE user_id = ? RETURNING biomass, spores`, biomass, spores, userId);
      if (!totals) throw new Error('attacker snapshot missing during claim');
      this.countActivity(userId, nowSec, 'claim');
      return { claimed: true, biomass, spores, totals } as const;
    });
  }

  pruneOldBattles(nowSec: number, {
    claimedTtlSec = 7 * 86400, unclaimedTtlSec = 30 * 86400,
  }: { claimedTtlSec?: number; unclaimedTtlSec?: number } = {}) {
    return this.rows(
      `DELETE FROM async_battles WHERE (reward_claimed = 1 AND created_at < ?)
       OR (reward_claimed = 0 AND created_at < ?) RETURNING battle_id`,
      nowSec - claimedTtlSec, nowSec - unclaimedTtlSec).length;
  }
}

interface Env {
  TERRARIUM: DurableObjectNamespace<TerrariumDO>;
  ASSETS: Fetcher;
  RAID_COOLDOWN_SEC?: string;
  /** Worker secret: wrangler secret put ADMIN_TOKEN */
  ADMIN_TOKEN?: string;
}

export class TerrariumDO extends DurableObject<Env> {
  private backend?: { store: DoTerrariumStore; app: ReturnType<typeof createApp> };

  fetch(request: Request) {
    if (!this.backend) {
      const store = new DoTerrariumStore(this.ctx.storage);
      store.seedBotSnapshots(Math.floor(Date.now() / 1000));
      const app = createApp({
        db: store, trustProxy: true, trustCloudflare: true,
        raidCooldownSec: Number(this.env.RAID_COOLDOWN_SEC ?? 60),
        adminToken: this.env.ADMIN_TOKEN,
      });
      this.backend = { store, app };
    }
    const { store, app } = this.backend;
    if (new URL(request.url).pathname === '/internal/scheduled' && request.headers.get('x-internal-cron') === '1') {
      const raids = runAutoRaidTick({ db: store });
      const pruned = store.pruneOldBattles(Math.floor(Date.now() / 1000));
      return Response.json({ raids, pruned });
    }
    return app.fetch(request);
  }
}

function globalObject(env: Env) {
  return env.TERRARIUM.get(env.TERRARIUM.idFromName('global'));
}

export function handleWorkerFetch(request: Request, env: Env) {
  const { pathname } = new URL(request.url);
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/health') {
    return globalObject(env).fetch(request);
  }
  return env.ASSETS.fetch(request);
}

export default {
  fetch: handleWorkerFetch,
  async scheduled(_event: ScheduledController, env: Env) {
    const response = await globalObject(env).fetch('https://internal/internal/scheduled', {
      method: 'POST', headers: { 'x-internal-cron': '1' },
    });
    if (!response.ok) throw new Error(`Scheduled tick failed: ${response.status}`);
  },
} satisfies ExportedHandler<Env>;
