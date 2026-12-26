import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app.js';
import { TerrariumDb } from '../src/server/db.js';

const SECRET = 'test-operator-secret-0123456789abcdef';
let db: TerrariumDb;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = new TerrariumDb(':memory:');
  app = createApp({ db, now: () => 1_800_000_000, adminToken: SECRET });
});
afterEach(() => db.close());

async function call(path: string, token?: string, body?: unknown) {
  const res = await app.request('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}
const admin = (path: string, body?: unknown) => call('admin/nicknames' + path, SECRET, body);
const player = async () => (await call('v1/auth/guest', undefined, {})).body as { userId: string; token: string };
const rename = (token: string, nickname: string) => call('v1/account/nickname', token, { nickname });

describe('operator access', () => {
  it('rejects missing secrets, wrong secrets and player tokens', async () => {
    const { token } = await player();
    for (const candidate of [undefined, 'wrong', SECRET + 'x', token]) {
      expect((await call('admin/nicknames', candidate)).status).toBe(401);
      expect((await call('admin/nicknames/remove', candidate, {})).status).toBe(401);
    }
    const ok = await admin('');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect((await call('v1/account', SECRET)).status).toBe(401);
  });

  it('is disabled without a strong secret', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const adminToken of ['', 'short']) {
      app = createApp({ db, adminToken });
      expect((await call('admin/nicknames', adminToken || 'x')).status).toBe(404);
    }
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('limits attempts per address', async () => {
    for (let i = 0; i < 60; i++) await call('admin/nicknames', 'wrong');
    expect((await admin('')).status).toBe(429);
  });
});

describe('nickname moderation', () => {
  it('lists recent changes first and searches names and IDs', async () => {
    const a = await player();
    const b = await player();
    await rename(a.token, 'Moss Cat');
    await rename(b.token, '이끼지기');
    const names = async (q = '') =>
      (await admin('?q=' + encodeURIComponent(q))).body.profiles.map((p: { nickname: string }) => p.nickname);
    expect(await names()).toEqual(['이끼지기', 'Moss Cat']);
    await rename(a.token, 'Moss Dog');
    expect(await names()).toEqual(['Moss Dog', '이끼지기']);
    expect(await names('MOSSD')).toEqual(['Moss Dog']);
    expect(await names(b.userId)).toEqual(['이끼지기']);
    expect(await names('%')).toEqual([]);
  });

  it('removes a name for good without touching the rest of the account', async () => {
    const a = await player();
    const b = await player();
    await rename(a.token, '나쁜 이름');
    expect((await admin('/remove', { userId: a.userId, nickname: '나쁜 이름' })).status).toBe(200);
    expect((await call('v1/account', a.token)).body.nickname).toBeNull();
    expect((await rename(b.token, '나쁜_이름')).body.error).toBe('NICKNAME_BLOCKED');
    expect((await rename(a.token, '좋은이름')).status).toBe(200);
    await admin('/unblock', { nickname: '나쁜 이름' });
    expect((await rename(b.token, '나쁜이름')).status).toBe(200);
  });

  it('locks and unlocks an account', async () => {
    const a = await player();
    await rename(a.token, '반복위반');
    await admin('/remove', { userId: a.userId, nickname: '반복위반', lock: true });
    const denied = await rename(a.token, '새이름');
    expect([denied.status, denied.body.error]).toEqual([403, 'NICKNAME_LOCKED']);
    expect((await admin('')).body).toMatchObject({ profiles: [], blocked: ['반복위반'], locked: [a.userId] });
    await admin('/unlock', { userId: a.userId });
    expect((await rename(a.token, '새이름')).status).toBe(200);
  });

  it('does not remove a name the operator has not seen', async () => {
    const a = await player();
    await rename(a.token, '예전이름');
    await rename(a.token, '새이름');
    expect((await admin('/remove', { userId: a.userId, nickname: '예전이름' })).status).toBe(409);
    expect((await admin('')).body).toMatchObject({ profiles: [{ nickname: '새이름' }], blocked: [] });
  });

  it('forgets the lock when the account is deleted', async () => {
    const a = await player();
    await rename(a.token, '떠날이');
    await admin('/remove', { userId: a.userId, nickname: '떠날이', lock: true });
    await call('v1/account/delete', a.token, { confirm: 'DELETE' });
    expect((await admin('')).body.locked).toEqual([]);
  });
});
