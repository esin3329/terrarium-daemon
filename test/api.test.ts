import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { hashToken } from '../src/server/auth.js';
import { createStarterBoard, getBoardCost, getUnitStats, hydrateBoard, STARTER_BUDGET } from '../src/shared/units.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app.js';
import { TerrariumDb } from '../src/server/db.js';
import { MAX_OFFLINE_SECONDS, computePowerRating, calculateOfflineYield, resolveAsyncBattle } from '../src/shared/battle.js';
import { boardA, boardB, boardHuge } from './fixtures.js';

let db: TerrariumDb;
let clock: number;
let app: ReturnType<typeof createApp>;

const tokens = new Map<string, string>();
const guest = '/api/v1/auth/guest';
const sync = '/api/v1/terrarium/sync';
const raidPath = '/api/v1/battles/raid';
const claim = '/api/v1/inbox/claim';
const auth = (id: string) => ({ authorization: 'Bearer ' + tokens.get(id) });
const inboxFor = (id: string) => app.request('/api/v1/inbox/' + id, { headers: auth(id) });

beforeEach(async () => {
  db = new TerrariumDb(':memory:');
  clock = 1_800_000_000;
  app = createApp({ db, now: () => clock, newSeed: () => 424242, raidCooldownSec: 30 });
  tokens.clear();
  for (const userId of ['alice', 'bob', 'titan', 'ghost']) {
    const res = await post(guest, { userId });
    expect(res.status).toBe(201);
    tokens.set(userId, (await res.json()).token);
  }
});
afterEach(() => db.close());

const post = (path: string, body: unknown, id = 'alice') =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(path === guest ? {} : auth(id)) },
    body: JSON.stringify(body),
  });

describe('GET /api/v1/leaderboard', () => {
  const path = '/api/v1/leaderboard';
  const get = async (query: string, id = 'alice') =>
    (await app.request(path + '?' + query, { headers: auth(id) })).json();

  it('requires authentication and ranks synced humans before pagination', async () => {
    expect((await app.request(path)).status).toBe(401);
    db.seedBotSnapshots(clock);
    db.syncSnapshot('alice', boardA, 100, clock);
    db.syncSnapshot('bob', createStarterBoard(), 105, clock);
    db.syncSnapshot('titan', boardA, 110, clock);
    db.executeRaid('alice', clock, 0, (a, b) => ({ ...resolveAsyncBattle(a, b, 1), winnerSide: 'ATTACKER' }));
    const result = await get('sort=invalid&limit=1');
    expect(result).toMatchObject({
      ok: true, sort: 'power', totalPlayers: 3,
      entries: [{ rank: 1, userId: 'titan', isSelf: false, wins: 0 }],
      me: { rank: 3, userId: 'alice', isSelf: true, wins: 1, colonyLevel: 1, totalLevels: 8 },
    });
    expect((await get('sort=stability')).entries[0]).toMatchObject({ userId: 'bob', stabilityScore: 100 });
    expect((await get('sort=wins')).entries[0]).toEqual({ ...result.me, rank: 1 });
    expect((await get('', 'ghost')).me).toBeNull();
  });

  it('breaks ties by stability, wins, sync time and finally ascending ID', async () => {
    for (const id of ['bob', 'alice', 'ghost', 'titan']) {
      db.syncSnapshot(id, id === 'titan' ? createStarterBoard() : boardA, 100, clock);
    }
    db.syncSnapshot('ghost', boardA, 100, clock + 1);
    const ids = async () => (await get('sort=power')).entries.map((row: { userId: string }) => row.userId);
    expect(await ids()).toEqual(['titan', 'ghost', 'alice', 'bob']);
    db.executeRaid('bob', clock, 0, (a, b) => ({ ...resolveAsyncBattle(a, b, 1), winnerSide: 'ATTACKER' }));
    expect(await ids()).toEqual(['titan', 'bob', 'ghost', 'alice']);
  });

  it('defaults invalid limits and bounds integer page sizes', async () => {
    for (let i = 0; i < 51; i++) db.syncSnapshot('player' + i, boardA, 100, clock);
    for (const [input, count] of [['oops', 20], ['', 20], ['0', 1], ['2.9', 2], ['999', 50]] as const) {
      expect((await get('limit=' + input)).entries).toHaveLength(count);
    }
  });
});

describe('feeding and evolution', () => {
  it('atomically spends soil once and rejects invalid targets without saving edits', async () => {
    const board = createStarterBoard();
    const unit = board.units[0];
    const feed = { role: unit.role, unitId: unit.id, revision: 0 };
    await post(sync, { board });
    expect((await post(sync, { board, feed })).status).toBe(409);
    clock += 120;
    const before = await (await post(sync, { board })).json();
    expect(before.soil.nutrients).toBe(240);
    const bad = await post(sync, { board: boardA, feed: { ...feed, unitId: 'missing' } });
    expect(await bad.json()).toEqual({ error: 'INVALID_TARGET' });
    expect(JSON.parse(db.getSnapshot('alice')!.board_json)).toEqual(before.board);
    const result = await (await post(sync, { board, feed })).json();
    expect(result).toMatchObject({
      care: { revision: 1, level: 1 }, soil: { nutrients: 120 },
      totals: { biomass: before.totals.biomass + 6, spores: before.totals.spores + 1 },
    });
    expect(await (await post(sync, { board, feed })).json()).toEqual({ error: 'STALE_MEAL' });
    expect(await (await post(sync, { board })).json()).toMatchObject({ soil: result.soil, totals: result.totals });
  });

  it('grows the colony independently of combat units and stops at level ten', async () => {
    const board = createStarterBoard();
    await post(sync, { board });
    clock += 600;
    for (let revision = 0; revision < 9; revision++) {
      const res = await post(sync, { board, feed: { role: 'DECOMPOSER', revision } });
      expect((await res.json()).care.level).toBe(revision + 2);
    }
    expect((await post(sync, { board, feed: { role: 'DECOMPOSER', revision: 9 } })).status).toBe(409);
    expect(await (await post(sync, { board })).json()).toMatchObject({
      care: { level: 10 }, soil: { nutrients: 120 }, board,
    });
  });
});

describe('GET /health', () => {
  it('reports ok', async () => {
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});

describe('optional CORS', () => {
  afterEach(() => vi.unstubAllEnvs());
  const headers = { Origin: 'https://play.example' };

  it('leaves headers alone by default and accepts comma-separated configured origins', async () => {
    vi.stubEnv('CORS_ORIGIN', undefined);
    const header = 'Access-Control-Allow-Origin';
    expect((await createApp({ db }).request('/health', { headers })).headers.has(header)).toBe(false);
    vi.stubEnv('CORS_ORIGIN', 'https://other.example, https://play.example');
    const allowed = createApp({ db });
    expect((await allowed.request('/health', { headers })).headers.get(header)).toBe(headers.Origin);
    const denied = await allowed.request('/health', { headers: { Origin: 'https://unknown.example' } });
    expect(denied.headers.has(header)).toBe(false);
    const wildcard = createApp({ db, corsOrigin: '*' });
    expect((await wildcard.request('/health', { headers })).headers.get(header)).toBe('*');
  });

  it('handles API preflight before authentication', async () => {
    const res = await createApp({ db, corsOrigin: [headers.Origin] }).request(raidPath, { method: 'OPTIONS', headers });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(headers.Origin);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });
});

it('widens matchmaking for a 23% gap only when no close opponent exists', async () => {
  await post(sync, { board: boardA });
  await post(sync, { board: createStarterBoard() }, 'bob');
  const fallback = await (await post(raidPath, {})).json();
  expect(fallback.defenderId).toBe('bob');
  expect(fallback.defenderPower / fallback.attackerPower).toBeCloseTo(1.23, 2);
  await post(sync, { board: boardB }, 'ghost');
  clock += 30;
  expect((await (await post(raidPath, {})).json()).defenderId).toBe('ghost');
});

describe('GET /api/v1/terrarium', () => {
  const path = '/api/v1/terrarium';

  it('returns 401 when unauthenticated or given an invalid token', async () => {
    const headerCases: HeadersInit[] = [{}, { authorization: 'Bearer bogus' }, { authorization: 'Bearer ' + 'a'.repeat(43) }];
    for (const headers of headerCases) {
      const res = await app.request(path, { headers });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'UNAUTHORIZED' });
    }
  });

  it('returns starter state with hasSnapshot false before first sync without creating a snapshot', async () => {
    const res = await app.request(path, { headers: auth('alice') });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      userId: 'alice',
      hasSnapshot: false,
      totals: STARTER_BUDGET,
      syncedAt: 0,
      syncedAtMs: clock * 1000,
      progress: db.getProgress('alice', clock),
      raidCooldownSeconds: 0,
    });
    expect(db.getSnapshot('alice')).toBeUndefined();
  });

  it('returns authoritative synced state without mutating DB or advancing last_synced_at', async () => {
    const starter = createStarterBoard();
    await post(sync, { board: starter });
    await post(sync, { board: boardB }, 'bob');
    clock += 120;
    const synced = await (await post(sync, { board: starter, feed: { role: 'DECOMPOSER', revision: 0 } })).json();
    const raid = await post(raidPath, {});
    expect(raid.status).toBe(200);
    const syncedAt = synced.syncedAt;
    clock += 5;
    const before = db.getAccountState('alice');

    const res = await app.request(path, { headers: auth('alice') });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      userId: 'alice',
      hasSnapshot: true,
      board: hydrateBoard(starter),
      powerRating: computePowerRating(hydrateBoard(starter)),
      soil: synced.soil,
      care: { revision: 1, level: 2 },
      totals: synced.totals,
      syncedAt,
      syncedAtMs: clock * 1000,
      progress: db.getProgress('alice', clock),
      raidCooldownSeconds: 25,
    });
    expect(db.getAccountState('alice')).toEqual(before);
    expect(db.getSnapshot('alice')!.last_synced_at).toBe(syncedAt);
  });
});

describe('POST /api/v1/terrarium/sync', () => {
  it('uses the same server sample for the preview anchor and settlement', async () => {
    let timeMs = clock * 1000 + 700;
    app = createApp({ db, nowMs: () => timeMs });
    const first = await (await post(sync, { board: boardA })).json();
    expect(first).toMatchObject({ syncedAt: clock, syncedAtMs: timeMs });
    timeMs += 74313;
    const second = await (await post(sync, { board: boardA, syncedAtMs: 0, idleOriginMs: 0 })).json();
    expect(second).toMatchObject({ syncedAt: clock + 75, syncedAtMs: timeMs });
    expect(second.offlineYield).toEqual(calculateOfflineYield(boardA, clock, clock + 75));
  });

  it('creates a snapshot with zero offline yield on first sync', async () => {
    const res = await post(sync, { userId: 'alice', board: boardA });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.offlineYield.elapsedSeconds).toBe(0);
    expect(body.totals).toEqual({ biomass: 15, spores: 6 });
    expect(body.powerRating).toBeGreaterThan(0);
  });

  it('settles offline production from server time only, capped at 24h', async () => {
    await post(sync, { userId: 'alice', board: boardA });
    clock += 3 * MAX_OFFLINE_SECONDS; // 3 days away
    // A client that lies about its time gains nothing: unknown fields are ignored by the schema.
    const res = await post(sync, { userId: 'alice', board: boardA, clientTime: 9e12 });
    const body = await res.json();
    const expected = calculateOfflineYield(boardA, 0, MAX_OFFLINE_SECONDS);
    expect(body.offlineYield).toEqual(expected);
    expect(body.totals).toEqual({ biomass: 15 + expected.biomassEarned, spores: 6 + expected.sporesEarned });
  });

  it('rejects invalid boards and bad JSON', async () => {
    const dup = { ...boardA, units: [boardA.units[0], { ...boardA.units[1], x: 0, y: 0 }] };
    expect((await post(sync, { userId: 'alice', board: dup })).status).toBe(400);
    expect((await post(sync, { userId: 'a', board: boardA })).status).toBe(403);
    const bad = await app.request('/api/v1/terrarium/sync', { method: 'POST', headers: auth('alice'), body: '{nope' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'INVALID_JSON' });
  });
});

describe('raid → inbox → claim', () => {
  beforeEach(async () => {
    await post(sync, { userId: 'alice', board: boardA });
    await post(sync, { userId: 'bob', board: boardB }, 'bob');
    const titan = hydrateBoard(boardHuge);
    db.db.prepare(`INSERT INTO terrarium_snapshots (user_id, biome_id, power_rating, board_json, last_synced_at)
                   VALUES (?, ?, ?, ?, ?)`).run('titan', titan.biomeId, computePowerRating(titan), JSON.stringify(titan), clock);
  });

  it('matches nearby opponents and rejects a titan outside both ranges', async () => {
    const res = await post(raidPath, { userId: 'alice' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.defenderId).toBe('bob');
    expect(Math.abs(body.defenderPower - body.attackerPower)).toBeLessThanOrEqual(body.attackerPower * 0.15 + 1);

    const lonely = await post(raidPath, { userId: 'titan' }, 'titan');
    expect(lonely.status).toBe(404);
    expect(await lonely.json()).toEqual({ error: 'NO_OPPONENT_IN_RANGE' });
  });

  it('returns 404 for unknown attacker', async () => {
    expect((await post(raidPath, { userId: 'ghost' }, 'ghost')).status).toBe(404);
  });

  it('stores only the seed + result, and the inbox replay reproduces the fight exactly', async () => {
    const raid = await (await post(raidPath, { userId: 'alice' })).json();
    // Bob rearranges afterwards; the replay must still use the boards from battle time.
    await post(sync, { userId: 'bob', board: { ...boardB, units: boardB.units.slice(0, 2) } }, 'bob');

    const inbox = await (await inboxFor('alice')).json();
    expect(inbox.unclaimedBattles).toHaveLength(1);
    const replay = inbox.unclaimedBattles[0];
    expect(replay.rngSeed).toBe(424242);
    const rerun = resolveAsyncBattle(replay.attackerBoard, replay.defenderBoard, replay.rngSeed);
    expect(rerun).toEqual(raid.outcome);
    expect(rerun.winnerSide).toBe(replay.winnerSide);

    const bobInbox = await (await inboxFor('bob')).json();
    expect(bobInbox.defenseReports.map((r: { battleId: string }) => r.battleId)).toEqual([raid.battleId]);
  });

  it('never touches the defender’s real resources (Zero-Griefing)', async () => {
    const before = db.getSnapshot('bob')!;
    await post(raidPath, { userId: 'alice' });
    const after = db.getSnapshot('bob')!;
    expect([after.biomass, after.spores, after.board_json]).toEqual([before.biomass, before.spores, before.board_json]);
  });

  it('resets missions at midnight in Korea and keeps earned progress after pruning', async () => {
    clock = Date.parse('2028-01-01T14:59:59Z') / 1000;
    const raid = await (await post(raidPath, {})).json();
    const wins = Number(raid.outcome.winnerSide === 'ATTACKER');
    expect(raid.progress).toMatchObject({ daily: { raids: 1, wins, claims: 0 }, resetInSeconds: 1 });
    expect((await (await inboxFor('bob')).json()).progress.lifetime.raids).toBe(0);
    clock++;
    const inbox = await (await inboxFor('alice')).json();
    expect(inbox.progress.daily).toEqual({ raids: 0, wins: 0, claims: 0 });
    const credited = await (await post(claim, { battleId: raid.battleId })).json();
    expect(credited.progress.daily).toEqual({ raids: 0, wins: 0, claims: 1 });
    expect(db.pruneOldBattles(clock + 32 * 86400)).toBe(1);
    expect(db.getProgress('alice', clock + 32 * 86400).lifetime).toEqual({ raids: 1, wins, claims: 1 });
  });

  it('claims a reward exactly once, even under concurrent requests', async () => {
    const raid = await (await post(raidPath, { userId: 'alice' })).json();
    const claims = await Promise.all(
      Array.from({ length: 5 }, () => post(claim, { battleId: raid.battleId }))
    );
    const statuses = claims.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
    expect(db.getProgress('alice', clock).daily.claims).toBe(1);

    const snap = db.getSnapshot('alice')!;
    expect(snap.biomass).toBe(15 + raid.outcome.rewardBiomass);
    expect(snap.spores).toBe(6 + raid.outcome.rewardSpores);

    const inbox = await (await inboxFor('alice')).json();
    expect(inbox.unclaimedBattles).toHaveLength(0);
  });

  it('refuses to let someone else claim the attacker’s reward', async () => {
    const raid = await (await post(raidPath, { userId: 'alice' })).json();
    const res = await post(claim, { userId: 'bob', battleId: raid.battleId }, 'bob');
    expect(res.status).toBe(409);
    const ok = await post(claim, { userId: 'alice', battleId: raid.battleId });
    expect(ok.status).toBe(200);
  });

  it('persists cooldown through sync and accepts another raid at the boundary', async () => {
    const first = await post(raidPath, {});
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ raidCooldownSeconds: 30 });
    expect(await (await post(sync, { board: boardA })).json()).toMatchObject({ raidCooldownSeconds: 30 });
    const second = await post(raidPath, {});
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).toBe('30');
    expect(await second.json()).toEqual({ error: 'RAID_COOLDOWN', retryAfterSeconds: 30 });
    expect(db.getUnclaimedRewards('alice')).toHaveLength(1);
    clock += 7;
    expect(await (await post(sync, { board: boardA })).json()).toMatchObject({ raidCooldownSeconds: 23 });
    clock += 23;
    expect(await (await post(sync, { board: boardA })).json()).toMatchObject({ raidCooldownSeconds: 0 });
    expect((await post(raidPath, {})).status).toBe(200);
  });

  it('rolls back cooldown if the battle insert fails', () => {
    db.db.exec("CREATE TRIGGER fail BEFORE INSERT ON async_battles BEGIN SELECT RAISE(ABORT, 'failed insert'); END");
    expect(() => db.executeRaid('alice', clock, 30, (a, b) => resolveAsyncBattle(a, b, 1))).toThrow('failed insert');
    expect(db.getSnapshot('alice')!.last_raid_at).toBe(0);
    expect(db.getProgress('alice', clock).lifetime.raids).toBe(0);
  });

  it('validates claim parameters', async () => {
    expect((await post(claim, { userId: 'alice', battleId: 'nope' })).status).toBe(400);
  });
});

describe('guest authentication', () => {
  it('generates identities for empty requests and stores only hashes', async () => {
    for (const payload of [undefined, {}, { userId: '' }]) {
      const res = await post(guest, payload);
      expect(res.status).toBe(201);
      const { userId, token } = await res.json();
      expect(userId).toMatch(/^player-[0-9a-f]{10}$/);
      expect(token).toMatch(/^[\w-]{43}$/);
      expect(db.findUserIdByTokenHash(hashToken(token))).toBe(userId);
      expect(db.findUserIdByTokenHash(token)).toBeUndefined();
      const headers = { authorization: 'bEaReR   ' + token + ' ' };
      expect((await app.request('/api/v1/inbox/' + userId, { headers })).status).toBe(200);
    }
  });

  it('rejects duplicate and invalid guest IDs', async () => {
    const duplicate = await post(guest, { userId: 'alice' });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: 'USER_ALREADY_EXISTS' });
    for (const userId of ['ab', 'a'.repeat(65), null]) {
      const res = await post(guest, { userId });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'INVALID_PAYLOAD' });
    }
  });

  it('requires valid credentials before processing protected requests', async () => {
    for (const authorization of ['', 'Bearer bogus', 'Basic ' + tokens.get('alice')]) {
      const res = await app.request(sync, { method: 'POST', headers: { authorization } });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'UNAUTHORIZED' });
    }
  });

  it('refuses cross-user requests on every protected route', async () => {
    const body = { userId: 'bob', board: boardB, battleId: crypto.randomUUID() };
    for (const res of await Promise.all([
      post(sync, body), post(raidPath, body), post(claim, body),
      app.request('/api/v1/inbox/bob', { headers: auth('alice') }),
    ])) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'FORBIDDEN' });
    }
    expect((await app.request('/api/v1/inbox/a', { headers: auth('alice') })).status).toBe(400);
  });
});

describe('authoritative board and wallet', () => {
  it('replaces spoofed or missing stats before rating and storing units', async () => {
    const board = structuredClone(boardA);
    Object.assign(board.units[0], { hp: 9999, atk: 4999 });
    Object.assign(board.units[1], { hp: undefined, atk: undefined });
    const res = await post(sync, { board });
    const body = await res.json();
    expect(body.powerRating).toBe(computePowerRating(hydrateBoard(boardA)));
    for (const saved of [body.board, JSON.parse(db.getSnapshot('alice')!.board_json)]) {
      board.units.forEach((unit, i) => expect(saved.units[i]).toEqual({ ...unit, ...getUnitStats(unit.role, unit.level) }));
    }
    board.units[0].level = 11;
    expect((await post(sync, { board })).status).toBe(400);
  });

  it('rejects unaffordable deployment and upgrades without consuming accrued yield', async () => {
    const first = await post(sync, { board: boardHuge });
    expect(first.status).toBe(400);
    expect(await first.json()).toEqual({
      error: 'INSUFFICIENT_RESOURCES', required: getBoardCost(boardHuge), available: STARTER_BUDGET,
    });
    expect(db.getSnapshot('alice')).toBeUndefined();
    await post(sync, { board: boardA });
    const prev = db.getSnapshot('alice')!;
    const board = structuredClone(boardA);
    board.units[2].level++;
    clock += 60;
    const failed = await post(sync, { board });
    expect(failed.status).toBe(400);
    expect(await failed.json()).toEqual({
      error: 'INSUFFICIENT_RESOURCES', required: { biomass: 60, spores: 10 },
      available: { biomass: 15 + calculateOfflineYield(boardA, 0, 60).biomassEarned, spores: 8 },
    });
    expect(db.getSnapshot('alice')).toEqual(prev);
    clock += 3600;
    const earned = calculateOfflineYield(boardA, prev.last_synced_at, clock);
    const upgraded = await post(sync, { board });
    expect(upgraded.status).toBe(200);
    expect(await upgraded.json()).toMatchObject({
      offlineYield: earned, totals: { biomass: 15 + earned.biomassEarned - 60, spores: 6 + earned.sporesEarned - 10 },
    });
  });

  it('conserves both resources through moves, downgrades and upgrades', async () => {
    const board = structuredClone(boardA);
    for (const [x, level] of [[0, 3], [4, 3], [4, 1], [4, 3]]) {
      Object.assign(board.units[0], { x, level });
      const { totals } = await (await post(sync, { board })).json();
      const cost = getBoardCost(board);
      expect({ biomass: totals.biomass + cost.biomass, spores: totals.spores + cost.spores }).toEqual(STARTER_BUDGET);
    }
  });
});

it('ignores rotating forwarding headers by default even without a socket', async () => {
  vi.stubEnv('TRUST_PROXY', undefined);
  try {
    app = createApp({ db, now: () => clock, rateLimit: { windowSec: 10, maxRequests: 2 } });
  } finally {
    vi.unstubAllEnvs();
  }
  const register = (ip: string) => app.request(guest, {
    method: 'POST', headers: { 'x-forwarded-for': ip, 'x-real-ip': ip },
  });
  expect((await register('192.0.2.1')).status).toBe(201);
  expect((await register('192.0.2.2')).status).toBe(201);
  const blocked = await register('192.0.2.3');
  expect(blocked.status).toBe(429);
  expect(await blocked.json()).toEqual({ error: 'RATE_LIMITED', retryAfterSeconds: 10 });
});

it('separates direct connections by socket address', async () => {
  app = createApp({ db, trustProxy: false, rateLimit: { windowSec: 60, maxRequests: 1 } });
  const register = (remoteAddress: string) =>
    app.request(guest, { method: 'POST' }, { incoming: { socket: { remoteAddress } } });
  expect((await register('192.0.2.1')).status).toBe(201);
  expect((await register('192.0.2.2')).status).toBe(201);
  expect((await register('192.0.2.1')).status).toBe(429);
});

it('limits invalid and missing credentials by IP without blocking players sharing that IP', async () => {
  app = createApp({ db, now: () => clock, trustProxy: false, rateLimit: { windowSec: 10, maxRequests: 2 } });
  const invalid = (n: number) => app.request('/api/v1/inbox/alice', {
    headers: { authorization: 'Bearer ' + String(n).padStart(43, 'a'), 'x-forwarded-for': '192.0.2.' + n },
  });
  expect((await invalid(1)).status).toBe(401);
  expect((await invalid(2)).status).toBe(401);
  const blocked = await invalid(3);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get('Retry-After')).toBe('10');
  expect(await blocked.json()).toEqual({ error: 'RATE_LIMITED', retryAfterSeconds: 10 });
  expect((await app.request('/api/v1/inbox/alice')).status).toBe(429);
  expect((await post(guest, {})).status).toBe(429);
  expect((await inboxFor('alice')).status).toBe(200);
  expect((await inboxFor('bob')).status).toBe(200);
  clock += 10;
  expect((await invalid(4)).status).toBe(401);
});

it('limits sliding windows independently by user and first forwarded IP with a trusted proxy', async () => {
  app = createApp({ db, now: () => clock, trustProxy: true, rateLimit: { windowSec: 10, maxRequests: 2 } });
  const register = (ip: string) => app.request(guest, { method: 'POST', headers: { 'x-forwarded-for': ip } });
  await inboxFor('alice');
  expect((await register('192.0.2.1, 192.0.2.254')).status).toBe(201);
  clock += 4;
  await inboxFor('alice');
  expect((await register('192.0.2.1')).status).toBe(201);
  for (const res of [await inboxFor('alice'), await register('192.0.2.1')]) {
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('6');
    expect(await res.json()).toEqual({ error: 'RATE_LIMITED', retryAfterSeconds: 6 });
  }
  expect((await inboxFor('bob')).status).toBe(200);
  expect((await register('192.0.2.2')).status).toBe(201);
  expect((await app.request(guest, { method: 'POST', headers: { 'x-real-ip': '192.0.2.1' } })).status).toBe(429);
  clock += 6;
  expect((await inboxFor('alice')).status).toBe(200);
  expect((await register('192.0.2.1')).status).toBe(201);
  expect((await inboxFor('alice')).status).toBe(429);
});

it('migrates an existing snapshot once and preserves its data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'terrarium-'));
  const path = join(dir, 'legacy.sqlite');
  try {
    const legacy = new Database(path);
    legacy.exec(`CREATE TABLE terrarium_snapshots (
      user_id TEXT PRIMARY KEY, biome_id TEXT, power_rating INTEGER, biomass INTEGER,
      spores INTEGER, board_json TEXT, last_synced_at INTEGER
    );
    INSERT INTO terrarium_snapshots VALUES ('alice', 'moss', 100, 42, 7, '{}', 1);`);
    legacy.close();
    for (let i = 0; i < 2; i++) {
      const reopened = new TerrariumDb(path);
      try {
        expect(reopened.getSnapshot('alice')).toMatchObject({ biomass: 42, spores: 7, last_raid_at: 0 });
      } finally {
        reopened.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
