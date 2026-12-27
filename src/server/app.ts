import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import * as z from 'zod';
import { ENGINE_VERSION, computePowerRating, resolveAsyncBattle, validateBoard } from '../shared/battle.js';
import type { TerrariumBoard } from '../shared/types.js';
import { hydrateBoard, MAX_UNIT_LEVEL, MIN_UNIT_LEVEL, STARTER_BUDGET } from '../shared/units.js';
import { extractBearerToken, generateGuestUserId, generateToken, hashToken, matchesSecret } from './auth.js';
import { FeedingError, InsufficientResourcesError, type BattleRow, type TerrariumStore } from './store.js';

const UnitSchema = z.object({
  id: z.string().min(1).max(32),
  role: z.enum(['PRODUCER', 'PREDATOR', 'GUARDIAN']),
  level: z.number().int().min(MIN_UNIT_LEVEL).max(MAX_UNIT_LEVEL),
  hp: z.number().int().min(1).max(10000).optional(),
  atk: z.number().int().min(0).max(5000).optional(),
  x: z.number().int().min(0).max(5),
  y: z.number().int().min(0).max(3),
});

const UserId = z.string().min(3, 'String must contain at least 3 character(s)').max(64, 'String must contain at most 64 character(s)');

const GuestSchema = z.object({ userId: UserId.or(z.literal('')).optional() });
const SyncSchema = z.object({
  feed: z.object({
    role: z.enum(['PRODUCER', 'PREDATOR', 'GUARDIAN', 'DECOMPOSER']),
    unitId: z.string().min(1).max(32).optional(),
    // Zod 4's int() rejects integers outside the safe range, unlike the v3 API.
    revision: z.number().refine(Number.isInteger, 'Expected integer, received float')
      .nonnegative('Number must be greater than or equal to 0'),
  }).optional(),
  board: z.object({
    biomeId: z.string().min(1).max(32),
    units: z.array(UnitSchema).min(1).max(24),
  }),
});
const RaidSchema = z.object({});
// The v3 UUID check accepted all version and variant bits.
const ClaimSchema = z.object({ battleId: z.guid({ error: ({ input }) => {
  if (typeof input === 'string') return 'Invalid uuid';
  if (input === undefined) return 'Required';
  return `Expected string, received ${input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input}`;
} }) });

const NicknameSchema = z.object({ nickname: z.string().max(64) });
const RemoveNicknameSchema = z.object({
  userId: UserId, nickname: z.string().min(1).max(64), lock: z.boolean().default(false),
});
const UnblockSchema = z.object({ nickname: z.string().min(1).max(64) });
const UnlockSchema = z.object({ userId: UserId });
const MIN_ADMIN_TOKEN_LENGTH = 32;
const DeleteSchema = z.object({ confirm: z.literal('DELETE') });

const DEFENSE_REPORT_WINDOW_SEC = 24 * 60 * 60;
const MAX_BODY_BYTES = 16 * 1024;
// Creating accounts needs no credentials, so each address gets a stricter budget.
const GUEST_LIMIT = { windowSec: 3600, maxRequests: 30 };
const RESERVED_NICKNAME = /운영자|운영진|관리자|admin|official|숲지기봇|탈퇴한플레이어/i;

// Cloudflare serves static files without this app; scripts/cf-stage-assets.mjs repeats the policy there.
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'; " +
    "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function parseNickname(input: string): string | null {
  const name = input.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!/^[가-힣a-zA-Z0-9 _-]{2,12}$/.test(name)) return null;
  const letters = name.replace(/[ _-]/g, '');
  return letters.length < 2 || RESERVED_NICKNAME.test(letters) ? null : name;
}

export interface AppDeps {
  db: TerrariumStore;
  staticDir?: string;
  sharedDir?: string;
  corsOrigin?: string | string[];
  /** Server clock in Unix seconds. Injected so tests can move time; clients never supply it. */
  now?: () => number;
  /** High-resolution alternative for testing sub-second sync boundaries. */
  nowMs?: () => number;
  /** Seed source; injectable for tests. */
  newSeed?: () => number;
  raidCooldownSec?: number;
  /** Enable only behind a proxy that replaces client-supplied forwarding headers. */
  trustProxy?: boolean;
  /** Enable only when Cloudflare supplies the client IP. */
  trustCloudflare?: boolean;
  /** Operator secret for /api/admin. The routes answer 404 unless it has at least 32 characters. */
  adminToken?: string;
  rateLimit?: { windowSec: number; maxRequests: number } | false;
}

async function readJson<T>(req: { text: () => Promise<string> }, schema: z.ZodType<T>,
  options: { allowEmpty?: boolean; owner?: string }): Promise<T> {
  let body: unknown;
  try {
    const raw = await req.text();
    body = options.allowEmpty && !raw ? {} : JSON.parse(raw);
  } catch {
    throw new HTTPException(400, { message: 'INVALID_JSON' });
  }
  if (options.owner && body && typeof body === 'object' && 'userId' in body && body.userId !== options.owner) {
    throw new HTTPException(403, { message: 'FORBIDDEN' });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const payload = { error: 'INVALID_PAYLOAD', details: z.flattenError(parsed.error) };
    throw new HTTPException(400, { res: Response.json(payload, { status: 400 }) });
  }
  return parsed.data;
}

function clientIp(c: Context, trustProxy: boolean, trustCloudflare: boolean): string {
  if (trustCloudflare) {
    const ip = c.req.header('cf-connecting-ip')?.trim();
    if (ip) return ip;
  }
  if (trustProxy) {
    const forwarded = c.req.header('x-forwarded-for')?.split(',', 1)[0].trim() || c.req.header('x-real-ip')?.trim();
    if (forwarded) return forwarded;
  }
  try {
    return getConnInfo(c).remote.address || 'local';
  } catch {
    // In-process app.request() calls have no Node HTTP socket.
    return 'local';
  }
}

function slidingWindow({ windowSec, maxRequests }: Exclude<AppDeps['rateLimit'], false | undefined>) {
  if (!Number.isInteger(maxRequests) || maxRequests < 1 || !Number.isFinite(windowSec) || windowSec <= 0) {
    throw new RangeError('Invalid rate limit');
  }
  const buckets = new Map<string, number[]>();
  let nextCleanup = 0;
  return (key: string, time: number) => {
    const cutoff = time - windowSec;
    if (time >= nextCleanup) {
      for (const [id, hits] of buckets) {
        if (hits[hits.length - 1] <= cutoff) buckets.delete(id);
      }
      nextCleanup = time + windowSec;
    }
    const hits = (buckets.get(key) ?? []).filter((hit) => hit > cutoff);
    if (hits.length >= maxRequests) return Math.ceil(hits[0] + windowSec - time);
    hits.push(time);
    buckets.set(key, hits);
    return 0;
  };
}

function toReplay(b: BattleRow, db: TerrariumStore) {
  return {
    battleId: b.battle_id,
    attackerId: b.attacker_id,
    defenderId: b.defender_id,
    attackerName: db.getProfile(b.attacker_id).name,
    defenderName: db.getProfile(b.defender_id).name,
    rngSeed: b.rng_seed,
    winnerSide: b.winner_side,
    reward: { biomass: b.reward_biomass, spores: b.reward_spores },
    createdAt: b.created_at,
    attackerBoard: JSON.parse(b.attacker_board_json) as TerrariumBoard,
    defenderBoard: JSON.parse(b.defender_board_json) as TerrariumBoard,
  };
}

export function createApp({
  db, staticDir, sharedDir,
  corsOrigin = process.env.CORS_ORIGIN,
  now: secondsClock,
  nowMs = secondsClock ? () => secondsClock() * 1000 : Date.now,
  newSeed,
  raidCooldownSec = Number(process.env.RAID_COOLDOWN_SEC ?? 300),
  trustProxy = process.env.TRUST_PROXY === 'true',
  trustCloudflare = false,
  adminToken = process.env.ADMIN_TOKEN,
  rateLimit = { windowSec: 60, maxRequests: 60 },
}: AppDeps) {
  const now = () => Math.floor(nowMs() / 1000);
  const operatorSecret = adminToken && adminToken.length >= MIN_ADMIN_TOKEN_LENGTH ? adminToken : null;
  if (adminToken && !operatorSecret) {
    console.warn(`ADMIN_TOKEN needs at least ${MIN_ADMIN_TOKEN_LENGTH} characters; admin API disabled`);
  }
  if (!Number.isInteger(raidCooldownSec) || raidCooldownSec < 0) throw new RangeError('Invalid raid cooldown');
  const seed = newSeed ?? (() => crypto.randomInt(1, 2_147_483_647));
  const app = new Hono<{ Variables: { userId: string } }>();
  const limit = rateLimit && slidingWindow(rateLimit);
  const guestLimit = rateLimit && slidingWindow(GUEST_LIMIT);
  const origins = (typeof corsOrigin === 'string' ? corsOrigin.split(',') : corsOrigin ?? [])
    .map((value) => value.trim()).filter(Boolean);
  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.res.headers.set(name, value);
  });
  if (origins.length) {
    const middleware = cors({
      origin: origins.includes('*') ? '*' : origins,
      allowHeaders: ['Authorization', 'Content-Type'],
      allowMethods: ['GET', 'POST', 'OPTIONS'],
    });
    app.use('/api/*', middleware);
    app.use('/health', middleware);
  }

  app.onError((err, c) => {
    if (err instanceof FeedingError) return c.json({ error: err.message }, 409);
    if (err instanceof InsufficientResourcesError) {
      return c.json({ error: 'INSUFFICIENT_RESOURCES', required: err.required, available: err.available }, 400);
    }
    if (err instanceof HTTPException) {
      if (err.res) return err.res;
      return c.json({ error: err.message }, err.status);
    }
    console.error(err);
    return c.json({ error: 'INTERNAL_ERROR' }, 500);
  });

  app.get('/health', (c) => {
    db.ping();
    return c.json({ ok: true, service: 'terrarium-daemon-server', engineVersion: ENGINE_VERSION, db: db.driver, time: now() });
  });

  app.use('/api/*', bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'PAYLOAD_TOO_LARGE' }, 413),
  }));

  app.use('/api/admin/*', async (c, next) => {
    if (!operatorSecret) return c.json({ error: 'NOT_FOUND' }, 404);
    const retryAfterSeconds = limit && limit('admin:' + clientIp(c, trustProxy, trustCloudflare), now());
    if (retryAfterSeconds) {
      c.header('Retry-After', String(retryAfterSeconds));
      return c.json({ error: 'RATE_LIMITED', retryAfterSeconds }, 429);
    }
    const token = extractBearerToken(c.req.header('authorization'));
    if (!token || !matchesSecret(token, operatorSecret)) return c.json({ error: 'UNAUTHORIZED' }, 401);
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/api/admin/nicknames', (c) => c.json({ ok: true, ...db.listNicknames(c.req.query('q')?.slice(0, 64)) }));

  app.post('/api/admin/nicknames/remove', async (c) => {
    const { userId, nickname, lock } = await readJson<{ userId: string; nickname: string; lock: boolean }>(
      c.req, RemoveNicknameSchema, {});
    if (!db.removeNickname(userId, nickname, lock)) return c.json({ error: 'NICKNAME_CHANGED' }, 409);
    return c.json({ ok: true });
  });

  app.post('/api/admin/nicknames/unblock', async (c) => {
    db.unblockNickname((await readJson(c.req, UnblockSchema, {})).nickname);
    return c.json({ ok: true });
  });

  app.post('/api/admin/nicknames/unlock', async (c) => {
    db.unlockNickname((await readJson(c.req, UnlockSchema, {})).userId);
    return c.json({ ok: true });
  });

  app.use('/api/v1/*', async (c, next) => {
    const guest = c.req.method === 'POST' && c.req.path === '/api/v1/auth/guest';
    const token = guest ? null : extractBearerToken(c.req.header('authorization'));
    // Only 32-byte base64url tokens can have been issued by this server.
    const authUserId = token && /^[A-Za-z0-9_-]{43}$/.test(token)
      ? db.findUserIdByTokenHash(hashToken(token))
      : undefined;
    // Valid sessions never consume or depend on the shared guest/failed-auth quota.
    const key = authUserId ? 'user:' + authUserId : 'ip:' + clientIp(c, trustProxy, trustCloudflare);
    const retryAfterSeconds = (limit && limit(key, now())) || (guest && guestLimit && guestLimit(key, now()));
    if (retryAfterSeconds) {
      c.header('Retry-After', String(retryAfterSeconds));
      return c.json({ error: 'RATE_LIMITED', retryAfterSeconds }, 429);
    }
    if (authUserId) c.set('userId', authUserId);
    else if (!guest) return c.json({ error: 'UNAUTHORIZED' }, 401);
    await next();
  });

  app.post('/api/v1/auth/guest', async (c) => {
    const body = await readJson(c.req, GuestSchema, { allowEmpty: true });
    const userId = body.userId || generateGuestUserId();
    const token = generateToken();
    if (!db.createUser(userId, hashToken(token), now())) return c.json({ error: 'USER_ALREADY_EXISTS' }, 409);
    return c.json({ ok: true, userId, token }, 201);
  });

  app.get('/api/v1/account', (c) => c.json({ ok: true, ...db.getProfile(c.get('userId')) }));

  app.post('/api/v1/account/nickname', async (c) => {
    const userId = c.get('userId');
    const nickname = parseNickname((await readJson(c.req, NicknameSchema, { owner: userId })).nickname);
    if (!nickname) return c.json({ error: 'INVALID_NICKNAME' }, 400);
    const result = db.setNickname(userId, nickname);
    if (result === 'taken') return c.json({ error: 'NICKNAME_TAKEN' }, 409);
    if (result === 'blocked') return c.json({ error: 'NICKNAME_BLOCKED' }, 400);
    if (result === 'locked') return c.json({ error: 'NICKNAME_LOCKED' }, 403);
    return c.json({ ok: true, ...db.getProfile(userId) });
  });

  app.post('/api/v1/account/delete', async (c) => {
    const userId = c.get('userId');
    await readJson(c.req, DeleteSchema, { owner: userId });
    db.deleteAccount(userId);
    return c.json({ ok: true });
  });

  app.get('/api/v1/terrarium', (c) => {
    const syncedAtMs = nowMs();
    const nowSec = Math.floor(syncedAtMs / 1000);
    const userId = c.get('userId');
    const state = db.getAccountState(userId);
    const progress = db.getProgress(userId, nowSec);
    if (!state) {
      return c.json({
        ok: true,
        userId,
        hasSnapshot: false,
        totals: STARTER_BUDGET,
        syncedAt: 0,
        syncedAtMs,
        progress,
        raidCooldownSeconds: 0,
      });
    }
    const board = hydrateBoard(JSON.parse(state.row.board_json));
    return c.json({
      ok: true,
      userId,
      hasSnapshot: true,
      board,
      powerRating: state.row.power_rating,
      soil: state.soil,
      care: state.care,
      totals: { biomass: state.row.biomass, spores: state.row.spores },
      syncedAt: state.row.last_synced_at,
      syncedAtMs,
      progress,
      raidCooldownSeconds: state.row.last_raid_at > 0 ? Math.max(0, state.row.last_raid_at + raidCooldownSec - nowSec) : 0,
    });
  });

  app.post('/api/v1/terrarium/sync', async (c) => {
    const userId = c.get('userId');
    const body = await readJson(c.req, SyncSchema, { owner: userId });
    const board = hydrateBoard({
      ...body.board,
      units: body.board.units.map((unit) => ({ ...unit, hp: 0, atk: 0 })),
    });
    const problems = validateBoard(board);
    if (problems.length) return c.json({ error: 'INVALID_BOARD', details: problems }, 400);

    // Sample once so the preview and the persisted cutoff agree even at rollover.
    const syncedAtMs = nowMs();
    const nowSec = Math.floor(syncedAtMs / 1000);
    const powerRating = computePowerRating(board);
    const { row, offlineYield, soil, care } = db.syncSnapshot(userId, board, powerRating, nowSec, body.feed);

    return c.json({
      ok: true,
      board,
      powerRating,
      offlineYield,
      soil,
      care,
      totals: { biomass: row.biomass, spores: row.spores },
      syncedAt: row.last_synced_at,
      syncedAtMs,
      progress: db.getProgress(userId, nowSec),
      raidCooldownSeconds: row.last_raid_at > 0 ? Math.max(0, row.last_raid_at + raidCooldownSec - nowSec) : 0,
    });
  });

  app.get('/api/v1/leaderboard', (c) => {
    const requested = c.req.query('sort');
    const sort = requested === 'stability' || requested === 'wins' ? requested : 'power';
    const value = Number(c.req.query('limit')?.trim() || 20);
    const limit = Number.isFinite(value) ? Math.max(1, Math.min(50, Math.trunc(value))) : 20;
    return c.json({ ok: true, ...db.getLeaderboard({ sort, limit, userId: c.get('userId') }) });
  });

  app.post('/api/v1/battles/raid', async (c) => {
    const userId = c.get('userId');
    await readJson(c.req, RaidSchema, { owner: userId });
    const result = db.executeRaid(userId, now(), raidCooldownSec, (a, b) => resolveAsyncBattle(a, b, seed()));
    if (result.status === 'missing') return c.json({ error: 'SNAPSHOT_NOT_FOUND' }, 404);
    if (result.status === 'no_opponent') return c.json({ error: 'NO_OPPONENT_IN_RANGE' }, 404);
    if (result.status === 'cooldown') {
      c.header('Retry-After', String(result.retryAfterSeconds));
      return c.json({ error: 'RAID_COOLDOWN', retryAfterSeconds: result.retryAfterSeconds }, 429);
    }
    const { status, ...raid } = result;
    return c.json({ ...raid, raidCooldownSeconds: raidCooldownSec, progress: db.getProgress(userId, now()) });
  });

  app.get('/api/v1/inbox/:userId', (c) => {
    const parsed = UserId.safeParse(c.req.param('userId'));
    if (!parsed.success) return c.json({ error: 'INVALID_USER_ID' }, 400);
    const userId = c.get('userId');
    if (parsed.data !== userId) return c.json({ error: 'FORBIDDEN' }, 403);
    return c.json({
      userId,
      unclaimedBattles: db.getUnclaimedRewards(userId).map((b) => toReplay(b, db)),
      progress: db.getProgress(userId, now()),
      defenseReports: db.getRecentDefenses(userId, now() - DEFENSE_REPORT_WINDOW_SEC).map((b) => toReplay(b, db)),
    });
  });

  app.post('/api/v1/inbox/claim', async (c) => {
    const userId = c.get('userId');
    const { battleId } = await readJson(c.req, ClaimSchema, { owner: userId });
    const result = db.claimBattleReward(battleId, userId, now());
    if (!result.claimed) return c.json({ error: 'ALREADY_CLAIMED_OR_NOT_FOUND' }, 409);
    return c.json({ ok: true, ...result, progress: db.getProgress(userId, now()) });
  });

  if (staticDir) {
    // Hono dispatches HEAD through GET and removes the response body.
    app.get('*', async (c) => {
      let pathname: string;
      try {
        pathname = decodeURIComponent(c.req.path);
      } catch {
        return c.notFound();
      }
      if (/^\/(api(?:\/|$)|health$)/.test(pathname) || /[\\:\0]/.test(pathname) ||
          pathname.split('/').some((segment) => segment === '.' || segment === '..')) return c.notFound();

      const shared = sharedDir && pathname.startsWith('/shared/');
      const root = path.resolve(shared ? sharedDir : staticDir);
      const name = shared ? pathname.slice('/shared/'.length) : pathname === '/' ? 'index.html' : pathname.slice(1);
      const file = path.resolve(root, name);
      if (!inside(root, file)) return c.notFound();
      try {
        const [base, target] = await Promise.all([realpath(root), realpath(file)]);
        if (!inside(base, target) || !(await stat(target)).isFile()) return c.notFound();
        const ext = path.extname(file).toLowerCase();
        const headers = new Headers({ 'Content-Type': mime[ext] ?? 'application/octet-stream' });
        if (ext === '.html' || path.basename(file) === 'sw.js') headers.set('Cache-Control', 'no-cache');
        return new Response(c.req.method === 'HEAD' ? null : new Uint8Array(await readFile(target)), { headers });
      } catch {
        return c.notFound();
      }
    });
  }

  return app;
}

function inside(root: string, file: string) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
};
