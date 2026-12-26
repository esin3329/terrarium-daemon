import crypto from 'node:crypto';
import {
  advanceSoil, calculateOfflineYield, computePowerRating, forestBalance, FEED_REWARDS, FOOD_COST, SOIL_SCALE, type Soil,
} from '../shared/battle.js';
import { createStarterBoard, createUnit, getBoardCost, hydrateBoard, STARTER_BUDGET } from '../shared/units.js';
import type { AsyncBattleOutcome, OfflineYield, ResourceCost, TerrariumBoard } from '../shared/types.js';

export type Feed = { role: keyof typeof FEED_REWARDS; unitId?: string; revision: number };
type Care = { revision: number; level: number };
export class FeedingError extends Error {}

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
// Players who have not synced for longer than this stop receiving automatic raids.
export const AUTO_RAID_ACTIVE_WINDOW_SEC = 14 * 24 * 60 * 60;
const MATCH_CANDIDATES = 10;
export type ResolveBattle = (attacker: TerrariumBoard, defender: TerrariumBoard) => AsyncBattleOutcome;

type RaidResult = { status: 'no_opponent' } | {
  status: 'ok';
  battleId: string;
  defenderId: string;
  attackerPower: number;
  defenderPower: number;
  outcome: AsyncBattleOutcome;
};

export type LeaderboardSort = 'power' | 'stability' | 'wins';
export type LeaderboardEntry = {
  rank: number;
  userId: string;
  name: string;
  biomeId: string;
  powerRating: number;
  stabilityScore: number;
  totalLevels: number;
  wins: number;
  colonyLevel: number;
  lastSyncedAt: number;
  isSelf: boolean;
};
export type LeaderboardResult = {
  sort: LeaderboardSort;
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
  totalPlayers: number;
};
export type Profile = { nickname: string | null; name: string };
export type NicknameResult = 'ok' | 'taken' | 'blocked' | 'locked';
export type NicknameModeration = {
  /** Most recently changed first. */
  profiles: { userId: string; nickname: string }[];
  hasMore: boolean;
  blocked: string[];
  locked: string[];
};
const MODERATION_PAGE = 100;
/** Stands in for a removed account. Shorter than the minimum user ID, so nobody can register it. */
export const DELETED_USER_ID = '-';
type LeaderboardOptions = { sort?: LeaderboardSort; limit?: number; userId?: string };

export interface TerrariumStore {
  getLeaderboard(options?: LeaderboardOptions): LeaderboardResult;
  readonly driver: string;
  ping(): boolean;
  close(): void;
  createUser(userId: string, tokenHash: string, createdAt: number): boolean;
  findUserIdByTokenHash(tokenHash: string): string | undefined;
  getSnapshot(userId: string): SnapshotRow | undefined;
  getAccountState(userId: string): { row: SnapshotRow; soil: Soil; care: Care } | undefined;
  syncSnapshot(userId: string, board: TerrariumBoard, powerRating: number, nowSec: number, feed?: Feed):
    { offlineYield: OfflineYield; row: SnapshotRow; soil: Soil; care: Care };
  seedBotSnapshots(nowSec: number): number;
  findOpponent(attackerId: string, powerRating: number): SnapshotRow | undefined;
  getAutoRaidEligibleUserIds(
    nowSec: number, intervalSec: number, limit?: number, activeWindowSec?: number
  ): string[];
  executeAutoRaid(
    userId: string, nowSec: number, intervalSec: number, resolve: ResolveBattle, activeWindowSec?: number
  ): RaidResult | { status: 'ineligible' };
  executeRaid(userId: string, nowSec: number, raidCooldownSec: number, resolve: ResolveBattle):
    RaidResult | { status: 'missing' } | { status: 'cooldown'; retryAfterSeconds: number };
  pruneOldBattles(nowSec: number, options?: { claimedTtlSec?: number; unclaimedTtlSec?: number }): number;
  getUnclaimedRewards(userId: string, limit?: number): BattleRow[];
  getRecentDefenses(userId: string, sinceSec: number, limit?: number): BattleRow[];
  getProgress(userId: string, nowSec: number): PlayerProgress;
  getProfile(userId: string): Profile;
  setNickname(userId: string, nickname: string): NicknameResult;
  listNicknames(query?: string): NicknameModeration;
  removeNickname(userId: string, nickname: string, lock: boolean): boolean;
  unblockNickname(nickname: string): void;
  unlockNickname(userId: string): void;
  deleteAccount(userId: string): void;
  claimBattleReward(battleId: string, userId: string, nowSec?: number):
    { claimed: false } | ({ claimed: true; totals: ResourceCost } & ResourceCost);
}

const DAY = 86400;
const KST = 9 * 3600;
const missionDay = (seconds: number) => Math.floor((seconds + KST) / DAY);
type Counts = { raids: number; wins: number; claims: number };
type PlayerProgress = { daily: Counts; lifetime: Counts; resetInSeconds: number };

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY, nickname TEXT NOT NULL, nickname_key TEXT NOT NULL UNIQUE
  );`,
  `CREATE TABLE IF NOT EXISTS blocked_nicknames (nickname_key TEXT PRIMARY KEY, nickname TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS nickname_locks (user_id TEXT PRIMARY KEY);`,
  `CREATE TABLE IF NOT EXISTS creature_care (
    user_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, level INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS soil (
    user_id TEXT PRIMARY KEY,
    leaves INTEGER NOT NULL, organic INTEGER NOT NULL, nutrients INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS player_progress (
    user_id TEXT PRIMARY KEY,
    day INTEGER NOT NULL,
    raids INTEGER NOT NULL, wins INTEGER NOT NULL, claims INTEGER NOT NULL,
    daily_raids INTEGER NOT NULL, daily_wins INTEGER NOT NULL, daily_claims INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS terrarium_snapshots (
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
  );`,
  `CREATE INDEX IF NOT EXISTS idx_snapshots_power ON terrarium_snapshots(power_rating);`,
  `CREATE TABLE IF NOT EXISTS async_battles (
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
  );`,
  `CREATE INDEX IF NOT EXISTS idx_battles_attacker ON async_battles(attacker_id, reward_claimed);`,
  `CREATE INDEX IF NOT EXISTS idx_battles_defender ON async_battles(defender_id, created_at);`,
];

export const SNAPSHOT_MIGRATIONS = ['last_raid_at', 'last_auto_raid_at', 'is_bot'];

export const INSERT_BOT = `INSERT OR IGNORE INTO terrarium_snapshots
        (user_id, biome_id, power_rating, board_json, last_synced_at, is_bot)
      SELECT ?, ?, ?, ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE user_id = ?)`;

/** Names that differ only by case or separators count as the same name. */
const nicknameKey = (nickname: string) => nickname.toLowerCase().replace(/[ _-]/g, '');

function displayName(userId: string, nickname?: string | null): string {
  if (nickname) return nickname;
  if (userId === DELETED_USER_ID) return '탈퇴한 플레이어';
  const bot = /^bot-tier-(\d+)$/.exec(userId);
  return bot ? `숲지기 봇 ${bot[1]}` : `테라리움 ${userId.slice(-4)}`;
}

// Both SQLite adapters run the same game rules inside a synchronous transaction.
export abstract class SqliteStoreBase {
  protected abstract atomic<T>(fn: () => T): T;
  protected abstract rows<T>(sql: string, ...values: (string | number)[]): T[];
  protected abstract run(sql: string, ...values: (string | number)[]): void;
  protected abstract botInserter(): (...values: (string | number)[]) => number;
  protected abstract saveBattle(row: Omit<BattleRow, 'reward_claimed'>): void;

  getLeaderboard({ sort = 'power', limit = 20, userId }: LeaderboardOptions = {}): LeaderboardResult {
    const rows = this.rows<Pick<SnapshotRow, 'user_id' | 'biome_id' | 'power_rating' | 'board_json' | 'last_synced_at'>
      & { level: number | null; wins: number | null; nickname: string | null }>(`
      SELECT s.user_id, s.biome_id, s.power_rating, s.board_json, s.last_synced_at, c.level, p.wins, n.nickname
      FROM terrarium_snapshots s
      LEFT JOIN creature_care c ON c.user_id = s.user_id
      LEFT JOIN player_progress p ON p.user_id = s.user_id
      LEFT JOIN profiles n ON n.user_id = s.user_id
      WHERE s.is_bot = 0`);
    const ranked: LeaderboardEntry[] = [];
    for (const row of rows) {
      let board: TerrariumBoard;
      try {
        board = hydrateBoard(JSON.parse(row.board_json));
        if (!board.units.every(unit => Number.isInteger(unit.level))) continue;
      } catch {
        // A corrupt snapshot should not prevent other players from ranking.
        continue;
      }
      const colonyLevel = row.level ?? 1;
      ranked.push({
        rank: 0, userId: row.user_id, name: displayName(row.user_id, row.nickname), biomeId: row.biome_id, powerRating: row.power_rating,
        stabilityScore: forestBalance(board, colonyLevel).score,
        totalLevels: board.units.reduce((sum, unit) => sum + unit.level, 0),
        wins: row.wins ?? 0, colonyLevel, lastSyncedAt: row.last_synced_at, isSelf: row.user_id === userId,
      });
    }
    ranked.sort((a, b) => {
      const power = b.powerRating - a.powerRating;
      const stability = b.stabilityScore - a.stabilityScore;
      const wins = b.wins - a.wins;
      const primary = sort === 'wins' ? wins : sort === 'stability' ? stability : power;
      return primary || power || stability || wins || b.lastSyncedAt - a.lastSyncedAt ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
    });
    ranked.forEach((entry, i) => { entry.rank = i + 1; });
    const count = Number.isFinite(limit) ? Math.max(1, Math.min(50, Math.trunc(limit))) : 20;
    return { sort, entries: ranked.slice(0, count), me: ranked.find(entry => entry.isSelf) ?? null,
      totalPlayers: ranked.length };
  }

  getProfile(userId: string): Profile {
    const [row] = this.rows<{ nickname: string }>('SELECT nickname FROM profiles WHERE user_id = ?', userId);
    return { nickname: row?.nickname ?? null, name: displayName(userId, row?.nickname) };
  }

  setNickname(userId: string, nickname: string): NicknameResult {
    const key = nicknameKey(nickname);
    return this.atomic(() => {
      if (this.rows('SELECT 1 FROM nickname_locks WHERE user_id = ?', userId).length) return 'locked';
      if (this.rows('SELECT 1 FROM blocked_nicknames WHERE nickname_key = ?', key).length) return 'blocked';
      const [taken] = this.rows('SELECT 1 FROM profiles WHERE nickname_key = ? AND user_id != ?', key, userId);
      if (taken) return 'taken';
      // Replacing the row gives it a new rowid, which listNicknames uses to show recent changes first.
      this.run('INSERT OR REPLACE INTO profiles (user_id, nickname, nickname_key) VALUES (?, ?, ?)',
        userId, nickname, key);
      return 'ok';
    });
  }

  listNicknames(query = ''): NicknameModeration {
    const text = query.trim();
    // Separators alone leave an empty key, which must not match every nickname.
    const key = nicknameKey(text) || text;
    const profiles = this.rows<{ userId: string; nickname: string }>(`
      SELECT user_id AS userId, nickname FROM profiles
      WHERE ? = '' OR instr(nickname_key, ?) > 0 OR instr(user_id, ?) > 0
      ORDER BY rowid DESC LIMIT ?`, text, key, text, MODERATION_PAGE + 1);
    return {
      profiles: profiles.slice(0, MODERATION_PAGE),
      hasMore: profiles.length > MODERATION_PAGE,
      blocked: this.rows<{ nickname: string }>('SELECT nickname FROM blocked_nicknames ORDER BY rowid DESC')
        .map((row) => row.nickname),
      locked: this.rows<{ user_id: string }>('SELECT user_id FROM nickname_locks ORDER BY rowid DESC')
        .map((row) => row.user_id),
    };
  }

  /** Removes the name and bars everyone from reusing it. False if the player has since changed it. */
  removeNickname(userId: string, nickname: string, lock: boolean): boolean {
    return this.atomic(() => {
      const [row] = this.rows<{ nickname: string }>('SELECT nickname FROM profiles WHERE user_id = ?', userId);
      if (row?.nickname !== nickname) return false;
      this.run('DELETE FROM profiles WHERE user_id = ?', userId);
      this.run('INSERT OR IGNORE INTO blocked_nicknames (nickname_key, nickname) VALUES (?, ?)',
        nicknameKey(nickname), nickname);
      if (lock) this.run('INSERT OR IGNORE INTO nickname_locks (user_id) VALUES (?)', userId);
      return true;
    });
  }

  unblockNickname(nickname: string) {
    this.run('DELETE FROM blocked_nicknames WHERE nickname_key = ?', nicknameKey(nickname));
  }

  unlockNickname(userId: string) {
    this.run('DELETE FROM nickname_locks WHERE user_id = ?', userId);
  }

  deleteAccount(userId: string) {
    this.atomic(() => {
      for (const table of [
        'users', 'terrarium_snapshots', 'soil', 'creature_care', 'player_progress', 'profiles', 'nickname_locks',
      ]) {
        this.run(`DELETE FROM ${table} WHERE user_id = ?`, userId);
      }
      this.run('DELETE FROM async_battles WHERE attacker_id = ?', userId);
      // Other players still own the reward and replay for attacks on this account.
      this.run('UPDATE async_battles SET defender_id = ? WHERE defender_id = ?', DELETED_USER_ID, userId);
    });
  }

  getProgress(userId: string, nowSec: number): PlayerProgress {
    const day = missionDay(nowSec);
    const [row] = this.rows<Counts & { day: number; daily_raids: number; daily_wins: number; daily_claims: number }>(
      'SELECT * FROM player_progress WHERE user_id = ?', userId);
    return {
      daily: row?.day === day
        ? { raids: row.daily_raids, wins: row.daily_wins, claims: row.daily_claims }
        : { raids: 0, wins: 0, claims: 0 },
      lifetime: { raids: row?.raids ?? 0, wins: row?.wins ?? 0, claims: row?.claims ?? 0 },
      resetInSeconds: (day + 1) * DAY - KST - nowSec,
    };
  }

  // Called only inside the transaction that records a manual raid or credits a reward.
  protected countActivity(userId: string, nowSec: number, activity: 'win' | 'loss' | 'claim') {
    const raid = Number(activity !== 'claim');
    const win = Number(activity === 'win');
    const claim = Number(activity === 'claim');
    this.run(`INSERT INTO player_progress
      (user_id, day, raids, wins, claims, daily_raids, daily_wins, daily_claims)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        raids = raids + excluded.raids, wins = wins + excluded.wins, claims = claims + excluded.claims,
        daily_raids = CASE WHEN day = excluded.day THEN daily_raids ELSE 0 END + excluded.raids,
        daily_wins = CASE WHEN day = excluded.day THEN daily_wins ELSE 0 END + excluded.wins,
        daily_claims = CASE WHEN day = excluded.day THEN daily_claims ELSE 0 END + excluded.claims,
        day = excluded.day`, userId, missionDay(nowSec), raid, win, claim, raid, win, claim);
  }

  findUserIdByTokenHash(tokenHash: string): string | undefined {
    return this.rows<{ user_id: string }>('SELECT user_id FROM users WHERE token_hash = ?', tokenHash)[0]?.user_id;
  }

  getSnapshot(userId: string): SnapshotRow | undefined {
    return this.rows<SnapshotRow>('SELECT * FROM terrarium_snapshots WHERE user_id = ?', userId)[0];
  }

  getAccountState(userId: string): { row: SnapshotRow; soil: Soil; care: Care } | undefined {
    return this.atomic(() => {
      const row = this.getSnapshot(userId);
      if (!row) return undefined;
      const soil = this.rows<Soil>('SELECT leaves, organic, nutrients FROM soil WHERE user_id = ?', userId)[0]
        ?? { leaves: 0, organic: 0, nutrients: 0 };
      const care = this.rows<Care>('SELECT revision, level FROM creature_care WHERE user_id = ?', userId)[0]
        ?? { revision: 0, level: 1 };
      return { row, soil, care };
    });
  }

  syncSnapshot(userId: string, board: TerrariumBoard, powerRating: number, nowSec: number, feed?: Feed) {
    return this.atomic(() => {
      const prev = this.getSnapshot(userId);
      const previousBoard: TerrariumBoard | undefined = prev && JSON.parse(prev.board_json);
      // Credit the whole elapsed interval using the saved board and pre-feed colony.
      const care = this.rows<Care>('SELECT revision, level FROM creature_care WHERE user_id = ?', userId)[0]
        ?? { revision: 0, level: 1 };
      const offlineYield = calculateOfflineYield(previousBoard ?? board, prev?.last_synced_at ?? nowSec, nowSec, care.level);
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
      this.run(
        `INSERT INTO terrarium_snapshots (user_id, biome_id, power_rating, biomass, spores, board_json, last_synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           biome_id = excluded.biome_id,
           power_rating = excluded.power_rating,
           biomass = excluded.biomass,
           spores = excluded.spores,
           board_json = excluded.board_json,
           last_synced_at = excluded.last_synced_at`,
        userId, board.biomeId, powerRating, available.biomass - biomass, available.spores - spores, JSON.stringify(board), nowSec);
      const [prior] = this.rows<Soil>('SELECT leaves, organic, nutrients FROM soil WHERE user_id = ?', userId);
      const soil = advanceSoil(previousBoard ?? board, prior ?? { leaves: 0, organic: 0, nutrients: 0 },
        offlineYield.elapsedSeconds, care.level);
      if (feed) {
        // The debit, grant and board sync share one transaction. A retried
        // request must not debit the same meal twice, even after reconnect.
        if (care.revision !== feed.revision) throw new FeedingError('STALE_MEAL');
        if (soil.nutrients < FOOD_COST * SOIL_SCALE) throw new FeedingError('NO_FOOD');
        if (feed.role === 'DECOMPOSER') {
          if (feed.unitId || care.level >= 10) throw new FeedingError('INVALID_TARGET');
          care.level++;
        } else if (!board.units.some(unit => unit.id === feed.unitId && unit.role === feed.role)) {
          throw new FeedingError('INVALID_TARGET');
        }
        soil.nutrients -= FOOD_COST * SOIL_SCALE;
        care.revision++;
        const reward = FEED_REWARDS[feed.role];
        this.run('UPDATE terrarium_snapshots SET biomass = biomass + ?, spores = spores + ? WHERE user_id = ?',
          reward.biomass, reward.spores, userId);
        this.run(`INSERT INTO creature_care (user_id, revision, level) VALUES (?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET revision = excluded.revision, level = excluded.level`,
          userId, care.revision, care.level);
      }
      this.run(`INSERT INTO soil (user_id, leaves, organic, nutrients) VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET leaves = excluded.leaves, organic = excluded.organic,
          nutrients = excluded.nutrients`, userId, soil.leaves, soil.organic, soil.nutrients);
      return { offlineYield, row: this.getSnapshot(userId)!, soil, care };
    });
  }

  seedBotSnapshots(nowSec: number): number {
    const insert = this.botInserter();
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
    return this.atomic(() => {
      let inserted = 0;
      for (const [i, tier] of tiers.entries()) {
        const id = `bot-tier-${i + 1}`;
        const board = hydrateBoard(tier);
        inserted += insert(id, board.biomeId, computePowerRating(board), JSON.stringify(board), nowSec, id);
      }
      return inserted;
    });
  }

  findOpponent(attackerId: string, powerRating: number): SnapshotRow | undefined {
    const query = `SELECT * FROM terrarium_snapshots
         WHERE user_id != ? AND power_rating BETWEEN ? AND ?
         ORDER BY ABS(power_rating - ?) ASC LIMIT ?`;
    for (const range of [MATCH_RANGE, MATCH_FALLBACK_RANGE]) {
      const delta = Math.floor(powerRating * range);
      const candidates = this.rows<SnapshotRow>(query, attackerId, powerRating - delta, powerRating + delta,
        powerRating, MATCH_CANDIDATES);
      if (candidates.length) return candidates[crypto.randomInt(candidates.length)];
    }
    return undefined;
  }

  getAutoRaidEligibleUserIds(
    nowSec: number, intervalSec: number, limit = 100, activeWindowSec = AUTO_RAID_ACTIVE_WINDOW_SEC
  ): string[] {
    // Rotate the batch so unmatched players cannot permanently block later users.
    return this.rows<{ user_id: string }>(`
      SELECT user_id FROM terrarium_snapshots WHERE is_bot = 0
        AND ? - (CASE WHEN last_auto_raid_at > 0 THEN last_auto_raid_at ELSE last_synced_at END) >= ?
        AND ? - last_synced_at <= ?
      ORDER BY random() LIMIT ?
    `, nowSec, intervalSec, nowSec, activeWindowSec, limit).map((row) => row.user_id);
  }

  executeAutoRaid(
    userId: string,
    nowSec: number,
    intervalSec: number,
    resolve: ResolveBattle,
    activeWindowSec = AUTO_RAID_ACTIVE_WINDOW_SEC
  ) {
    return this.atomic(() => {
      const attacker = this.getSnapshot(userId);
      if (!attacker || attacker.is_bot !== 0) return { status: 'ineligible' } as const;
      if (nowSec - attacker.last_synced_at > activeWindowSec) return { status: 'ineligible' } as const;
      const previous = attacker.last_auto_raid_at > 0 ? attacker.last_auto_raid_at : attacker.last_synced_at;
      if (nowSec - previous < intervalSec) return { status: 'ineligible' } as const;
      return this.recordRaid(attacker, nowSec, 'last_auto_raid_at', resolve);
    });
  }

  executeRaid(
    userId: string,
    nowSec: number,
    raidCooldownSec: number,
    resolve: ResolveBattle
  ) {
    return this.atomic(() => {
      const attacker = this.getSnapshot(userId);
      if (!attacker) return { status: 'missing' } as const;
      const elapsed = nowSec - attacker.last_raid_at;
      if (attacker.last_raid_at > 0 && elapsed < raidCooldownSec) {
        return { status: 'cooldown', retryAfterSeconds: raidCooldownSec - elapsed } as const;
      }
      return this.recordRaid(attacker, nowSec, 'last_raid_at', resolve);
    });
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
    if (timestamp === 'last_raid_at') {
      this.countActivity(userId, nowSec, outcome.winnerSide === 'ATTACKER' ? 'win' : 'loss');
    }
    const battleId = crypto.randomUUID();
    this.run(`UPDATE terrarium_snapshots SET ${timestamp} = ? WHERE user_id = ?`, nowSec, userId);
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

  getUnclaimedRewards(userId: string, limit = 20): BattleRow[] {
    return this.rows<BattleRow>(
      `SELECT * FROM async_battles WHERE attacker_id = ? AND reward_claimed = 0
       ORDER BY created_at DESC LIMIT ?`,
      userId, limit);
  }

  getRecentDefenses(userId: string, sinceSec: number, limit = 20): BattleRow[] {
    return this.rows<BattleRow>(
      `SELECT * FROM async_battles WHERE defender_id = ? AND created_at >= ?
       ORDER BY created_at DESC LIMIT ?`,
      userId, sinceSec, limit);
  }
}
