import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TerrariumDb } from '../src/server/db.js';
import type { TerrariumStore } from '../src/server/store.js';
import { createApp } from '../src/server/app.js';
import { AUTO_RAID_ACTIVE_WINDOW_SEC, AUTO_RAID_INTERVAL_SEC, runAutoRaidTick } from '../src/server/scheduler.js';
import { calculateOfflineYield, resolveAsyncBattle } from '../src/shared/battle.js';
import { createStarterBoard } from '../src/shared/units.js';
import { boardA, boardHuge } from './fixtures.js';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

// Load the Worker at runtime so its ambient Workers types stay out of Node's test suite.
const { default: worker, DoTerrariumStore } = await vi.importActual<{
  DoTerrariumStore: new (adapter: ReturnType<typeof storage>) => TerrariumStore;
  default: {
    fetch(request: Request, env: unknown): Promise<Response>;
    scheduled(event: unknown, env: unknown): Promise<void>;
  };
}>('../cloudflare/worker.js');

function storage(db: Database.Database) {
  return {
    sql: {
      exec(query: string, ...bindings: (string | number)[]) {
        const statement = db.prepare(query);
        if (statement.reader) {
          const rows = statement.all(...bindings);
          return { toArray: () => rows };
        }
        statement.run(...bindings);
        return { toArray: () => [] };
      },
    },
    transactionSync<T>(fn: () => T): T { return db.transaction(fn).immediate(); },
  };
}

let sql: Database.Database;
let db: TerrariumStore;
let app: ReturnType<typeof createApp>;
let now: number;

beforeEach(() => {
  sql = new Database(':memory:');
  db = new DoTerrariumStore(storage(sql));
  now = 1_800_000_000;
  app = createApp({ db, now: () => now, newSeed: () => 42, raidCooldownSec: 60 });
});

afterEach(() => { sql.close(); });

function post(path: string, body: unknown, token?: string) {
  return app.request('/api/v1/' + path, {
    method: 'POST',
    headers: token ? { authorization: 'Bearer ' + token } : {},
    body: JSON.stringify(body),
  });
}

async function guest() {
  const res = await post('auth/guest', { userId: 'alice' });
  expect(res.status).toBe(201);
  return (await res.json()).token as string;
}

describe('Durable Object SQLite contract', () => {
  it('matches Node leaderboard ordering and excludes bots in every mode', () => {
    const node = new TerrariumDb(':memory:');
    try {
      for (const store of [node, db]) {
        store.seedBotSnapshots(now);
        store.syncSnapshot('alice', boardA, 110, now);
        store.syncSnapshot('bob', createStarterBoard(), 105, now);
        store.syncSnapshot('carol', boardA, 100, now);
        store.executeRaid('carol', now, 0, (a, b) => ({ ...resolveAsyncBattle(a, b, 1), winnerSide: 'ATTACKER' }));
      }
      for (const [sort, first] of [['power', 'alice'], ['stability', 'bob'], ['wins', 'carol']] as const) {
        const options = { sort, userId: 'carol', limit: 1 };
        const result = db.getLeaderboard(options);
        expect(result).toEqual(node.getLeaderboard(options));
        expect(result.totalPlayers).toBe(3);
        expect(result.entries[0].userId).toBe(first);
      }
    } finally {
      node.close();
    }
  });

  it('reports the driver and engine version and probes the database', async () => {
    const ping = vi.spyOn(db, 'ping');
    expect(await (await app.request('/health')).json()).toEqual({
      ok: true, service: 'terrarium-daemon-server', db: 'do-sqlite', engineVersion: 2, time: now,
    });
    expect(ping).toHaveBeenCalledOnce();
  });

  it('migrates legacy snapshots and survives repeated initialization', () => {
    for (const column of ['last_raid_at', 'last_auto_raid_at', 'is_bot']) {
      sql.exec(`ALTER TABLE terrarium_snapshots DROP COLUMN ${column}`);
    }
    const upgraded = new DoTerrariumStore(storage(sql));
    upgraded.syncSnapshot('alice', boardA, 100, now);
    expect(new DoTerrariumStore(storage(sql)).getSnapshot('alice')).toMatchObject({
      last_raid_at: 0, last_auto_raid_at: 0, is_bot: 0,
    });
  });

  it('protects both guest and bot IDs and only counts new seeds', async () => {
    expect((await post('auth/guest', { userId: 'bot-tier-1' })).status).toBe(201);
    expect(db.seedBotSnapshots(now)).toBe(5);
    expect(db.seedBotSnapshots(now)).toBe(0);
    expect(db.getSnapshot('bot-tier-1')).toBeUndefined();
    expect((await post('auth/guest', { userId: 'bot-tier-2' })).status).toBe(409);
    await guest();
    expect((await post('auth/guest', { userId: 'alice' })).status).toBe(409);
    expect((await post('terrarium/sync', { board: boardA }, 'invalid')).status).toBe(401);
  });

  it('retains fractional soil through storage reopens and rejects forged soil', async () => {
    const token = await guest();
    const board = createStarterBoard();
    const sync = async () => (await post('terrarium/sync', { board, soil: { nutrients: 9999 } }, token)).json();
    expect((await sync()).soil.nutrients).toBe(0);
    now += 17;
    expect((await sync()).soil.nutrients).toBe(34);
    now += 13;
    const reopened = new DoTerrariumStore(storage(sql));
    expect(reopened.syncSnapshot('alice', board, 100, now).soil).toEqual({ leaves: 0, organic: 120, nutrients: 60 });
    expect((await sync()).soil.nutrients).toBe(60);
  });

  it('credits balance for the saved interval, not the newly submitted layout', () => {
    const starter = createStarterBoard();
    const partial = { ...starter, units: starter.units.filter(u => u.role !== 'GUARDIAN') };
    db.syncSnapshot('alice', starter, 100, now);
    now += 60;
    expect(db.syncSnapshot('alice', partial, 100, now).offlineYield.biomassEarned).toBe(17);
    now += 60;
    expect(db.syncSnapshot('alice', starter, 100, now).offlineYield.biomassEarned).toBe(16);
  });

  it('persists colony growth across reopens and does not spend the same meal twice', () => {
    const board = createStarterBoard();
    db.syncSnapshot('alice', board, 100, now);
    const meal = { role: 'DECOMPOSER', revision: 0 } as const;
    now += 120;
    db.syncSnapshot('alice', board, 100, now, meal);
    const reopened = new DoTerrariumStore(storage(sql));
    expect(() => reopened.syncSnapshot('alice', board, 100, now, meal)).toThrow('STALE_MEAL');
    expect(reopened.syncSnapshot('alice', board, 100, now)).toMatchObject({
      soil: { nutrients: 120 }, care: { level: 2, revision: 1 },
    });
  });

  it('reads account state without mutating snapshots across reopens', () => {
    expect(db.getAccountState('alice')).toBeUndefined();
    const board = createStarterBoard();
    db.syncSnapshot('alice', board, 100, now);
    now += 120;
    const synced = db.syncSnapshot('alice', board, 100, now, { role: 'DECOMPOSER', revision: 0 });
    const reopened = new DoTerrariumStore(storage(sql));
    now += 300;
    const state = reopened.getAccountState('alice');
    expect(state).toEqual({
      row: synced.row,
      soil: synced.soil,
      care: { revision: 1, level: 2 },
    });
    expect(state?.soil.nutrients).toBe(120);
    expect(reopened.getAccountState('alice')).toEqual(state);
  });

  it('credits offline production once and rolls back an unaffordable sync', async () => {
    const token = await guest();
    const sync = (board = boardA) => post('terrarium/sync', { board }, token);
    const first = await (await sync()).json();
    now += 3600;
    const earned = calculateOfflineYield(first.board, first.syncedAt, now);
    expect(earned.biomassEarned).toBeGreaterThan(0);
    expect(await (await sync()).json()).toMatchObject({
      offlineYield: earned,
      totals: { biomass: first.totals.biomass + earned.biomassEarned, spores: first.totals.spores + earned.sporesEarned },
    });
    const before = db.getSnapshot('alice');
    expect((await (await sync()).json()).offlineYield.elapsedSeconds).toBe(0);
    now++;
    const rejected = await sync(boardHuge);
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ error: 'INSUFFICIENT_RESOURCES' });
    expect(db.getSnapshot('alice')).toEqual(before);
  });

  it.each([-1, 1])('prefers ±15%, widens to ±30% and excludes self (direction %i)', (sign) => {
    db.syncSnapshot('alice', boardA, 100, now);
    db.syncSnapshot('bob', boardA, 100 + sign * 31, now);
    expect(db.findOpponent('alice', 100)).toBeUndefined();
    db.syncSnapshot('bob', boardA, 100 + sign * 30, now);
    expect(db.findOpponent('alice', 100)?.user_id).toBe('bob');
    db.syncSnapshot('carol', boardA, 100 + sign * 15, now);
    expect(db.findOpponent('alice', 100)?.user_id).toBe('carol');
  });

  it('enforces cooldown, freezes defenses and credits a battle exactly once', async () => {
    const token = await guest();
    expect(db.seedBotSnapshots(now)).toBe(6);
    await post('terrarium/sync', { board: createStarterBoard() }, token);
    const raid = () => post('battles/raid', {}, token);
    const { battleId, defenderId, outcome } = await (await raid()).json();
    expect(db.getRecentDefenses(defenderId, now)[0].battle_id).toBe(battleId);
    expect(db.getRecentDefenses(defenderId, now + 1)).toEqual([]);
    expect((await raid()).headers.get('Retry-After')).toBe('60');
    expect(db.claimBattleReward(battleId, defenderId)).toEqual({ claimed: false });
    const before = db.getSnapshot('alice')!;
    const claim = () => post('inbox/claim', { battleId }, token);
    const results = await Promise.all([claim(), claim()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(db.getProgress('alice', now).daily).toEqual({
      raids: 1, wins: Number(outcome.winnerSide === 'ATTACKER'), claims: 1,
    });
    expect(db.getSnapshot('alice')).toMatchObject({
      biomass: before.biomass + outcome.rewardBiomass, spores: before.spores + outcome.rewardSpores,
    });
    expect(db.getUnclaimedRewards('alice')).toEqual([]);
    now += 60;
    expect((await raid()).status).toBe(200);
  });

  it('rolls back the claim flag if the attacker snapshot disappears', () => {
    db.syncSnapshot('alice', boardA, 100, now);
    db.syncSnapshot('bob', boardA, 100, now);
    db.executeRaid('alice', now, 60, (a, b) => resolveAsyncBattle(a, b, 42));
    const [battle] = db.getUnclaimedRewards('alice');
    sql.prepare('DELETE FROM terrarium_snapshots WHERE user_id = ?').run('alice');
    expect(() => db.claimBattleReward(battle.battle_id, 'alice')).toThrow('snapshot missing');
    expect(db.getUnclaimedRewards('alice')).toEqual([battle]);
  });

  it('schedules eligible humans once per interval and prunes by claim state', () => {
    db.seedBotSnapshots(now);
    for (const id of ['alice', 'bob']) db.syncSnapshot(id, boardA, 100, now);
    const tick = () => runAutoRaidTick({ db, now: () => now, newSeed: () => 42 });
    expect(tick().checked).toBe(0);
    now += AUTO_RAID_INTERVAL_SEC;
    expect(tick()).toEqual({ checked: 2, executed: 2, skippedNoOpponent: 0 });
    expect(db.getProgress('alice', now).lifetime.raids).toBe(0);
    expect(tick().checked).toBe(0);
    db.claimBattleReward(db.getUnclaimedRewards('alice')[0].battle_id, 'alice');
    expect(db.pruneOldBattles(now + 7 * 86400)).toBe(0);
    expect(db.pruneOldBattles(now + 8 * 86400)).toBe(1);
    expect(db.getUnclaimedRewards('bob')).toHaveLength(1);
    expect(db.pruneOldBattles(now + 31 * 86400)).toBe(1);
    expect(db.pruneOldBattles(now + 31 * 86400)).toBe(0);
  });

  it('enforces the same 14-day activity window for auto raids', () => {
    db.seedBotSnapshots(now);
    db.syncSnapshot('alice', boardA, 100, now);
    db.syncSnapshot('bob', boardA, 100, now - 1);
    // alice's stale auto raid keeps the interval satisfied, isolating the window check.
    sql.prepare("UPDATE terrarium_snapshots SET last_auto_raid_at = ? WHERE user_id = 'alice'").run(now);
    const tick = (at: number) => runAutoRaidTick({ db, now: () => at, newSeed: () => 42 });
    const edge = now + AUTO_RAID_ACTIVE_WINDOW_SEC;

    expect(db.getAutoRaidEligibleUserIds(edge, AUTO_RAID_INTERVAL_SEC, undefined, AUTO_RAID_ACTIVE_WINDOW_SEC))
      .toEqual(['alice']);
    expect(db.getAutoRaidEligibleUserIds(edge + 1, AUTO_RAID_INTERVAL_SEC, undefined, AUTO_RAID_ACTIVE_WINDOW_SEC))
      .toEqual([]);
    expect(tick(edge)).toEqual({ checked: 1, executed: 1, skippedNoOpponent: 0 });
    expect(tick(edge + 1)).toEqual({ checked: 0, executed: 0, skippedNoOpponent: 0 });

    const resolve = vi.fn(() => resolveAsyncBattle(boardA, boardA, 7));
    expect(db.executeAutoRaid('bob', edge, AUTO_RAID_INTERVAL_SEC, resolve)).toEqual({ status: 'ineligible' });
    expect(resolve).not.toHaveBeenCalled();

    db.syncSnapshot('bob', boardA, 100, edge + 1);
    expect(tick(edge + 1 + AUTO_RAID_INTERVAL_SEC - 1).checked).toBe(0);
    expect(tick(edge + 1 + AUTO_RAID_INTERVAL_SEC)).toEqual({ checked: 1, executed: 1, skippedNoOpponent: 0 });
  });
});

function limitedGuestRequest(trustCloudflare?: boolean) {
  const limited = createApp({ db, trustProxy: true, trustCloudflare, rateLimit: { windowSec: 60, maxRequests: 1 } });
  return (ip: string, forwarded: string) => limited.request('/api/v1/auth/guest', {
    method: 'POST', headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': forwarded },
  });
}

it('ignores rotating Cloudflare headers behind a generic trusted proxy', async () => {
  const request = limitedGuestRequest();
  expect((await request('192.0.2.1', '192.0.2.3')).status).toBe(201);
  expect((await request('192.0.2.2', '192.0.2.3')).status).toBe(429);
  expect((await request('192.0.2.2', '192.0.2.4')).status).toBe(201);
});

it('uses the Cloudflare client IP before other forwarding headers when explicitly trusted', async () => {
  const request = limitedGuestRequest(true);
  expect((await request('192.0.2.1', '192.0.2.3')).status).toBe(201);
  expect((await request('192.0.2.1', '192.0.2.4')).status).toBe(429);
  expect((await request('192.0.2.2', '192.0.2.3')).status).toBe(201);
});

it('keeps external cron requests on Assets and schedules directly on the global object', async () => {
  const objectFetch = vi.fn(async () => new Response('object'));
  const assets = vi.fn(async () => new Response('assets'));
  const idFromName = vi.fn(() => 'global-id');
  const get = vi.fn(() => ({ fetch: objectFetch }));
  const env = { TERRARIUM: { get, idFromName }, ASSETS: { fetch: assets } };
  for (const path of ['/api', '/api/v1/auth/guest', '/health?check=1', '/', '/apix', '/health/', '/internal/scheduled']) {
    const req = new Request('https://example.org' + path, { method: 'POST', headers: { 'x-internal-cron': '1' } });
    const response = await worker.fetch(req, env);
    expect(await response.text()).toBe(['/api', '/api/v1/auth/guest', '/health?check=1'].includes(path) ? 'object' : 'assets');
  }
  expect(objectFetch).toHaveBeenCalledTimes(3);
  expect(assets).toHaveBeenCalledTimes(4);
  expect(idFromName).toHaveBeenCalledWith('global');
  expect(get).toHaveBeenCalledWith('global-id');
  await worker.scheduled({}, env);
  expect(objectFetch).toHaveBeenLastCalledWith('https://internal/internal/scheduled', {
    method: 'POST', headers: { 'x-internal-cron': '1' },
  });
});

it('serves read-only Node assets and rejects traversal, escaping links and reserved paths', async () => {
  const root = mkdtempSync(join(tmpdir(), 'terrarium-static-'));
  try {
    const staticDir = join(root, 'site');
    const sharedDir = join(root, 'shared');
    mkdirSync(join(staticDir, 'api'), { recursive: true });
    mkdirSync(sharedDir);
    writeFileSync(join(staticDir, 'index.html'), 'home');
    writeFileSync(join(staticDir, 'sw.js'), 'worker');
    writeFileSync(join(staticDir, 'api', 'secret'), 'secret');
    writeFileSync(join(sharedDir, 'battle.js'), 'battle');
    symlinkSync(sharedDir, join(staticDir, 'escape'), 'junction');
    const site = createApp({ db, staticDir, sharedDir });
    const home = await site.request('/');
    expect(home.headers.get('Cache-Control')).toBe('no-cache');
    expect(await home.text()).toBe('home');
    const head = await site.request('/sw.js', { method: 'HEAD' });
    expect(head.headers.get('Cache-Control')).toBe('no-cache');
    expect(await head.text()).toBe('');
    const module = await site.request('/shared/battle.js');
    expect(module.headers.get('Content-Type')).toContain('javascript');
    expect(await module.text()).toBe('battle');
    for (const path of ['/api/secret', '/escape/battle.js', '/..%2fshared/battle.js', '/shared/..%2fsite/index.html']) {
      expect((await site.request(path)).status).toBe(404);
    }
    expect((await site.request('/sw.js', { method: 'POST' })).status).toBe(404);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('stores nicknames and deletes accounts on the Durable Object adapter', () => {
  expect(db.createUser('mover', 'hash-1', now)).toBe(true);
  db.syncSnapshot('mover', createStarterBoard(), 100, now);
  expect(db.setNickname('mover', 'Bad')).toBe('ok');
  expect(db.removeNickname('mover', 'Bad', true)).toBe(true);
  expect(db.listNicknames()).toEqual({ profiles: [], hasMore: false, blocked: ['Bad'], locked: ['mover'] });
  expect(db.setNickname('mover', 'Moss')).toBe('locked');
  db.unlockNickname('mover');
  expect(db.setNickname('mover', 'Moss')).toBe('ok');
  expect(db.getLeaderboard({ userId: 'mover' }).me?.name).toBe('Moss');
  db.deleteAccount('mover');
  expect(db.findUserIdByTokenHash('hash-1')).toBeUndefined();
  expect(db.getSnapshot('mover')).toBeUndefined();
  expect(db.getProfile('mover').nickname).toBeNull();
});
