import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app.js';
import { generateToken, hashToken } from '../src/server/auth.js';
import { TerrariumDb } from '../src/server/db.js';
import {
  AUTO_RAID_ACTIVE_WINDOW_SEC, AUTO_RAID_INTERVAL_SEC, runAutoRaidTick, startBackgroundJobs,
} from '../src/server/scheduler.js';
import { computePowerRating, resolveAsyncBattle, validateBoard } from '../src/shared/battle.js';
import { createStarterBoard, hydrateBoard } from '../src/shared/units.js';

const start = 1_800_000_000;
const due = start + 6 * 3600;
const board = createStarterBoard();
const power = computePowerRating(board);
let db: TerrariumDb;
const tick = (time: number) => runAutoRaidTick({ db, now: () => time, newSeed: () => 42 });

beforeEach(() => {
  db = new TerrariumDb(':memory:');
  db.syncSnapshot('alice', board, power, start);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  db.close();
});

it('fires once per six hours, rechecks stale eligibility and excludes bots', () => {
  db.seedBotSnapshots(start);
  expect(tick(due - 1).checked).toBe(0);
  expect(tick(due)).toEqual({ checked: 1, executed: 1, skippedNoOpponent: 0 });
  expect(tick(due).checked).toBe(0);
  for (const id of ['alice', 'bot-tier-2', 'missing']) {
    expect(db.executeAutoRaid(id, due, AUTO_RAID_INTERVAL_SEC, vi.fn()).status).toBe('ineligible');
  }
  db.syncSnapshot('alice', board, power, due + 1);
  expect(tick(due + 21600 - 1).executed).toBe(0);
  expect(tick(due + 21600).executed).toBe(1);
  expect(db.getUnclaimedRewards('alice')).toHaveLength(2);
});

it('caps automatic raids for players inactive past the 14-day activity window', () => {
  db.seedBotSnapshots(start);
  db.syncSnapshot('bob', board, power, start - 1);
  // alice already has a stale auto raid, so only the activity window decides her fate;
  // bob never auto-raided, so his last sync is the interval baseline.
  db.db.prepare("UPDATE terrarium_snapshots SET last_auto_raid_at = ? WHERE user_id = 'alice'").run(start);
  const edge = start + AUTO_RAID_ACTIVE_WINDOW_SEC;
  expect(edge).toBe(start + 14 * 86400);

  // Exactly fourteen days: still inside the window and polled; bob is one second past it already.
  expect(db.getAutoRaidEligibleUserIds(edge, AUTO_RAID_INTERVAL_SEC)).toEqual(['alice']);
  expect(tick(edge)).toEqual({ checked: 1, executed: 1, skippedNoOpponent: 0 });
  // One second later the window closes for both.
  expect(tick(edge + 1)).toEqual({ checked: 0, executed: 0, skippedNoOpponent: 0 });

  // Direct execution bypasses the list query, so the window is enforced atomically too.
  const resolve = vi.fn(() => resolveAsyncBattle(board, board, 7));
  expect(db.executeAutoRaid('bob', edge, AUTO_RAID_INTERVAL_SEC, resolve)).toEqual({ status: 'ineligible' });
  expect(resolve).not.toHaveBeenCalled();

  // A fresh sync re-opens the window and the normal six-hour interval resumes from it.
  const resumed = edge + 1;
  db.syncSnapshot('bob', board, power, resumed);
  expect(tick(resumed + AUTO_RAID_INTERVAL_SEC - 1)).toEqual({ checked: 0, executed: 0, skippedNoOpponent: 0 });
  expect(tick(resumed + AUTO_RAID_INTERVAL_SEC)).toEqual({ checked: 1, executed: 1, skippedNoOpponent: 0 });
  expect(db.getUnclaimedRewards('bob')).toHaveLength(1);
});

it('retries unmatched users and delivers one replay without changing manual cooldown or defender state', async () => {
  expect(tick(due)).toEqual({ checked: 1, executed: 0, skippedNoOpponent: 1 });
  expect(db.getSnapshot('alice')!.last_auto_raid_at).toBe(0);
  db.syncSnapshot('bob', board, power, due);
  const defender = db.getSnapshot('bob');
  db.db.prepare("UPDATE terrarium_snapshots SET last_raid_at = ? WHERE user_id = 'alice'").run(due - 1);
  expect(tick(due).executed).toBe(1);
  expect(db.getSnapshot('alice')).toMatchObject({ last_raid_at: due - 1, last_auto_raid_at: due });
  expect(db.getSnapshot('bob')).toEqual(defender);
  const app = createApp({ db, now: () => due });
  async function inbox(id: string) {
    const token = generateToken();
    db.createUser(id, hashToken(token), start);
    const res = await app.request('/api/v1/inbox/' + id, { headers: { authorization: 'Bearer ' + token } });
    expect(res.status).toBe(200);
    return res.json();
  }
  const { unclaimedBattles } = await inbox('alice');
  expect(unclaimedBattles).toMatchObject([{ attackerId: 'alice', defenderId: 'bob', rngSeed: 42 }]);
  expect((await inbox('bob')).defenseReports).toEqual(unclaimedBattles);
});

it('rolls back the automatic cooldown if saving the battle fails', () => {
  db.seedBotSnapshots(start);
  db.db.exec("CREATE TRIGGER fail BEFORE INSERT ON async_battles BEGIN SELECT RAISE(ABORT, 'failed insert'); END");
  expect(() => tick(due)).toThrow('failed insert');
  expect(db.getSnapshot('alice')!.last_auto_raid_at).toBe(0);
  expect(db.getUnclaimedRewards('alice')).toHaveLength(0);
});

it('seeds six stable hydrated opponents and allows an immediate starter raid', () => {
  expect(db.seedBotSnapshots(start)).toBe(6);
  expect(db.seedBotSnapshots(start + 10)).toBe(0);
  let previousPower = 0;
  for (let i = 1; i <= 6; i++) {
    const bot = db.getSnapshot('bot-tier-' + i)!;
    expect(bot).toMatchObject({ is_bot: 1, last_synced_at: start });
    const npc = JSON.parse(bot.board_json);
    expect(validateBoard(npc)).toEqual([]);
    expect(npc).toEqual(hydrateBoard(npc));
    expect(bot.power_rating).toBe(computePowerRating(npc));
    expect(bot.power_rating).toBeGreaterThan(previousPower);
    previousPower = bot.power_rating;
  }
  expect(db.executeRaid('alice', start, 300, (a, b) => resolveAsyncBattle(a, b, 5)))
    .toMatchObject({ status: 'ok', defenderId: 'bot-tier-2' });
});

it('keeps player identities separate from bots in both registration orders', () => {
  expect(db.createUser('bot-tier-1', 'first', start)).toBe(true);
  expect(db.seedBotSnapshots(start)).toBe(5);
  expect(db.getSnapshot('bot-tier-1')).toBeUndefined();
  expect(db.createUser('bot-tier-2', 'second', start)).toBe(false);
});

it('prunes strictly past seven claimed or thirty unclaimed days', () => {
  db.seedBotSnapshots(start);
  const day = 86400;
  const now = start + 31 * day;
  for (const age of [30 * day + 1, 30 * day, 7 * day + 1, 7 * day, 1]) {
    const raid = db.executeRaid('alice', now - age, 0, (a, b) => resolveAsyncBattle(a, b, 5));
    if (raid.status !== 'ok') throw new Error(raid.status);
    if (age <= 7 * day + 1) db.claimBattleReward(raid.battleId, 'alice');
  }
  expect(db.pruneOldBattles(now)).toBe(2);
  expect(db.getRecentDefenses('bot-tier-2', start).map(row => now - row.created_at)).toEqual([1, 7 * day, 30 * day]);
  expect(db.pruneOldBattles(now, { claimedTtlSec: 1, unclaimedTtlSec: 2 })).toBe(2);
});

it('upgrades an existing snapshot and preserves it across repeated opens', () => {
  const dir = mkdtempSync(join(tmpdir(), 'raid-migration-'));
  try {
    const path = join(dir, 'legacy.sqlite');
    const legacy = new Database(path);
    legacy.exec(`CREATE TABLE terrarium_snapshots (
      user_id TEXT PRIMARY KEY, biome_id TEXT, power_rating INTEGER, biomass INTEGER, spores INTEGER,
      board_json TEXT, last_synced_at INTEGER, last_raid_at INTEGER NOT NULL DEFAULT 0
    ); INSERT INTO terrarium_snapshots VALUES ('old', 'moss', 10, 5, 2, '{}', 100, 90)`);
    legacy.close();
    for (let i = 0; i < 2; i++) {
      const upgraded = new TerrariumDb(path);
      try {
        expect(upgraded.getSnapshot('old')).toMatchObject({ last_raid_at: 90, last_auto_raid_at: 0, is_bot: 0 });
      } finally {
        upgraded.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('survives timer errors and stops both jobs', () => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const prune = vi.spyOn(db, 'pruneOldBattles').mockImplementationOnce(() => { throw new Error('busy'); });
  const scan = vi.spyOn(db, 'getAutoRaidEligibleUserIds').mockImplementationOnce(() => { throw new Error('busy'); });
  const jobs = startBackgroundJobs({ db, now: () => due, pollMs: 10, pruneIntervalMs: 20 });
  vi.advanceTimersByTime(40);
  jobs.stop();
  vi.advanceTimersByTime(40);
  expect(log).toHaveBeenCalledTimes(2);
  expect(scan).toHaveBeenCalledTimes(4);
  expect(prune).toHaveBeenCalledTimes(2);
});
