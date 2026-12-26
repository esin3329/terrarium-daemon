import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createApp } from '../src/server/app.js';
import { TerrariumDb } from '../src/server/db.js';
import { boardA, boardB } from './fixtures.js';

let db: TerrariumDb;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = new TerrariumDb(':memory:');
  app = createApp({ db, now: () => 1_800_000_000, newSeed: () => 424242, raidCooldownSec: 0 });
});
afterEach(() => db.close());

async function call(path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await app.request('/api/v1/' + path, body === undefined ? { headers } : {
    method: 'POST', headers, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function player(board?: unknown) {
  const { body } = await call('auth/guest', undefined, {});
  if (board) expect((await call('terrarium/sync', body.token, { board })).status).toBe(200);
  return body as { userId: string; token: string };
}

describe('nicknames', () => {
  it('normalizes, rejects unsafe names and keeps them unique', async () => {
    const a = await player();
    const b = await player();
    expect((await call('account', a.token)).body).toEqual(
      { ok: true, nickname: null, name: '테라리움 ' + a.userId.slice(-4) });
    expect((await call('account/nickname', a.token, { nickname: '  Moss   Keeper ' })).body.name).toBe('Moss Keeper');
    for (const nickname of ['x', '--', '이름이너무길어서열세글자임', '<b>hi</b>', '관 리 자', 'Ad-min1', '\u202Eabc']) {
      expect((await call('account/nickname', b.token, { nickname })).body.error, nickname).toBe('INVALID_NICKNAME');
    }
    expect((await call('account/nickname', b.token, { nickname: 'moss_keeper' })).status).toBe(409);
    expect((await call('account/nickname', a.token, { nickname: 'MOSS KEEPER' })).status).toBe(200);
  });

  it('shows names in rankings, rewards and defense reports', async () => {
    const a = await player(boardA);
    const b = await player(boardB);
    await call('account/nickname', a.token, { nickname: '이끼지기' });
    const { entries } = (await call('leaderboard', b.token)).body;
    expect(entries.map((e: { name: string }) => e.name).sort())
      .toEqual(['이끼지기', '테라리움 ' + b.userId.slice(-4)].sort());
    expect((await call('battles/raid', a.token, {})).status).toBe(200);
    expect((await call('inbox/' + b.userId, b.token)).body.defenseReports[0].attackerName).toBe('이끼지기');
    expect((await call('inbox/' + a.userId, a.token)).body.unclaimedBattles[0].defenderName)
      .toBe('테라리움 ' + b.userId.slice(-4));
  });
});

describe('account deletion', () => {
  it('removes every trace of the player but leaves others their rewards', async () => {
    const a = await player(boardA);
    const b = await player(boardB);
    await call('account/nickname', b.token, { nickname: '떠날이' });
    // Only these two exist, so each raid targets the other.
    expect((await call('battles/raid', a.token, {})).status).toBe(200);
    expect((await call('battles/raid', b.token, {})).status).toBe(200);
    expect((await call('account/delete', b.token, {})).status).toBe(400);
    expect((await call('account/delete', b.token, { confirm: 'DELETE' })).status).toBe(200);
    expect((await call('account', b.token)).status).toBe(401);

    // Scan every table so a table added later cannot silently keep player data.
    const raw = (db as unknown as { db: Database.Database }).db;
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    expect(tables.length).toBeGreaterThan(5);
    for (const { name } of tables) {
      expect(JSON.stringify(raw.prepare(`SELECT * FROM ${name}`).all()), name).not.toContain(b.userId);
    }

    const inbox = (await call('inbox/' + a.userId, a.token)).body;
    expect(inbox.defenseReports).toHaveLength(0);
    expect(inbox.unclaimedBattles).toHaveLength(1);
    expect(inbox.unclaimedBattles[0]).toMatchObject({ defenderId: '-', defenderName: '탈퇴한 플레이어' });
    expect((await call('inbox/claim', a.token, { battleId: inbox.unclaimedBattles[0].battleId })).status).toBe(200);
    expect((await call('account/nickname', a.token, { nickname: '떠날이' })).status).toBe(200);
  });
});

describe('request hardening', () => {
  it('sends security headers, caps body size and limits guest creation per address', async () => {
    for (const path of ['/health', '/missing']) {
      const { headers } = await app.request(path);
      expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(headers.get('x-content-type-options')).toBe('nosniff');
    }
    expect((await call('auth/guest', undefined, { userId: 'x'.repeat(20_000) })).status).toBe(413);
    let clock = 1_800_000_000;
    app = createApp({ db, now: () => clock });
    for (let i = 0; i < 30; i++) await player();
    clock += 61; // Past the general per-minute window; only the hourly guest budget remains.
    expect((await call('auth/guest', undefined, {})).status).toBe(429);
    clock += 3600;
    expect((await call('auth/guest', undefined, {})).status).toBe(201);
  });
});
