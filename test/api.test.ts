import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { TerrariumDb } from '../src/server/db.js';
import { MAX_OFFLINE_SECONDS, calculateOfflineYield, resolveAsyncBattle } from '../src/shared/battle.js';
import { boardA, boardB, boardHuge } from './fixtures.js';

let db: TerrariumDb;
let clock: number;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = new TerrariumDb(':memory:');
  clock = 1_800_000_000;
  app = createApp({ db, now: () => clock, newSeed: () => 424242 });
});
afterEach(() => db.close());

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('GET /health', () => {
  it('reports ok', async () => {
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});

describe('POST /api/v1/terrarium/sync', () => {
  it('creates a snapshot with zero offline yield on first sync', async () => {
    const res = await post('/api/v1/terrarium/sync', { userId: 'alice', board: boardA });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.offlineYield.elapsedSeconds).toBe(0);
    expect(body.totals).toEqual({ biomass: 0, spores: 0 });
    expect(body.powerRating).toBeGreaterThan(0);
  });

  it('settles offline production from server time only, capped at 24h', async () => {
    await post('/api/v1/terrarium/sync', { userId: 'alice', board: boardA });
    clock += 3 * MAX_OFFLINE_SECONDS; // 3 days away
    // A client that lies about its time gains nothing: unknown fields are ignored by the schema.
    const res = await post('/api/v1/terrarium/sync', { userId: 'alice', board: boardA, clientTime: 9e12 });
    const body = await res.json();
    const expected = calculateOfflineYield(boardA, 0, MAX_OFFLINE_SECONDS);
    expect(body.offlineYield).toEqual(expected);
    expect(body.totals).toEqual({ biomass: expected.biomassEarned, spores: expected.sporesEarned });
  });

  it('rejects invalid boards and bad JSON', async () => {
    const dup = { ...boardA, units: [boardA.units[0], { ...boardA.units[1], x: 0, y: 0 }] };
    expect((await post('/api/v1/terrarium/sync', { userId: 'alice', board: dup })).status).toBe(400);
    expect((await post('/api/v1/terrarium/sync', { userId: 'a', board: boardA })).status).toBe(400);
    const bad = await app.request('/api/v1/terrarium/sync', { method: 'POST', body: '{nope' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'INVALID_JSON' });
  });
});

describe('raid → inbox → claim', () => {
  beforeEach(async () => {
    await post('/api/v1/terrarium/sync', { userId: 'alice', board: boardA });
    await post('/api/v1/terrarium/sync', { userId: 'bob', board: boardB });
    await post('/api/v1/terrarium/sync', { userId: 'titan', board: boardHuge });
  });

  it('only matches opponents within ±15% power_rating', async () => {
    const res = await post('/api/v1/battles/raid', { userId: 'alice' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.defenderId).toBe('bob');
    expect(Math.abs(body.defenderPower - body.attackerPower)).toBeLessThanOrEqual(body.attackerPower * 0.15 + 1);

    const lonely = await post('/api/v1/battles/raid', { userId: 'titan' });
    expect(lonely.status).toBe(404);
    expect(await lonely.json()).toEqual({ error: 'NO_OPPONENT_IN_RANGE' });
  });

  it('returns 404 for unknown attacker', async () => {
    expect((await post('/api/v1/battles/raid', { userId: 'ghost' })).status).toBe(404);
  });

  it('stores only the seed + result, and the inbox replay reproduces the fight exactly', async () => {
    const raid = await (await post('/api/v1/battles/raid', { userId: 'alice' })).json();
    // Bob rearranges afterwards; the replay must still use the boards from battle time.
    await post('/api/v1/terrarium/sync', { userId: 'bob', board: { ...boardB, units: boardB.units.slice(0, 2) } });

    const inbox = await (await app.request('/api/v1/inbox/alice')).json();
    expect(inbox.unclaimedBattles).toHaveLength(1);
    const replay = inbox.unclaimedBattles[0];
    expect(replay.rngSeed).toBe(424242);
    const rerun = resolveAsyncBattle(replay.attackerBoard, replay.defenderBoard, replay.rngSeed);
    expect(rerun).toEqual(raid.outcome);
    expect(rerun.winnerSide).toBe(replay.winnerSide);

    const bobInbox = await (await app.request('/api/v1/inbox/bob')).json();
    expect(bobInbox.defenseReports.map((r: { battleId: string }) => r.battleId)).toEqual([raid.battleId]);
  });

  it('never touches the defender’s real resources (Zero-Griefing)', async () => {
    const before = db.getSnapshot('bob')!;
    await post('/api/v1/battles/raid', { userId: 'alice' });
    const after = db.getSnapshot('bob')!;
    expect([after.biomass, after.spores, after.board_json]).toEqual([before.biomass, before.spores, before.board_json]);
  });

  it('claims a reward exactly once, even under concurrent requests', async () => {
    const raid = await (await post('/api/v1/battles/raid', { userId: 'alice' })).json();
    const claims = await Promise.all(
      Array.from({ length: 5 }, () => post('/api/v1/inbox/claim', { userId: 'alice', battleId: raid.battleId }))
    );
    const statuses = claims.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);

    const snap = db.getSnapshot('alice')!;
    expect(snap.biomass).toBe(raid.outcome.rewardBiomass);
    expect(snap.spores).toBe(raid.outcome.rewardSpores);

    const inbox = await (await app.request('/api/v1/inbox/alice')).json();
    expect(inbox.unclaimedBattles).toHaveLength(0);
  });

  it('refuses to let someone else claim the attacker’s reward', async () => {
    const raid = await (await post('/api/v1/battles/raid', { userId: 'alice' })).json();
    const res = await post('/api/v1/inbox/claim', { userId: 'bob', battleId: raid.battleId });
    expect(res.status).toBe(409);
    const ok = await post('/api/v1/inbox/claim', { userId: 'alice', battleId: raid.battleId });
    expect(ok.status).toBe(200);
  });

  it('validates claim parameters', async () => {
    expect((await post('/api/v1/inbox/claim', { userId: 'alice', battleId: 'nope' })).status).toBe(400);
  });
});
