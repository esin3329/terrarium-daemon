import crypto from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { computePowerRating, resolveAsyncBattle, validateBoard } from '../shared/battle.js';
import type { TerrariumBoard } from '../shared/types.js';
import { hydrateBoard, MAX_UNIT_LEVEL, MIN_UNIT_LEVEL } from '../shared/units.js';
import { extractBearerToken, generateGuestUserId, generateToken, hashToken } from './auth.js';
import { InsufficientResourcesError, type BattleRow, type TerrariumDb } from './db.js';

const UnitSchema = z.object({
  id: z.string().min(1).max(32),
  role: z.enum(['PRODUCER', 'PREDATOR', 'GUARDIAN']),
  level: z.number().int().min(MIN_UNIT_LEVEL).max(MAX_UNIT_LEVEL),
  hp: z.number().int().min(1).max(10000).optional(),
  atk: z.number().int().min(0).max(5000).optional(),
  x: z.number().int().min(0).max(5),
  y: z.number().int().min(0).max(3),
});

const UserId = z.string().min(3).max(64);

const GuestSchema = z.object({ userId: UserId.or(z.literal('')).optional() });
const SyncSchema = z.object({
  board: z.object({
    biomeId: z.string().min(1).max(32),
    units: z.array(UnitSchema).min(1).max(24),
  }),
});
const RaidSchema = z.object({});
const ClaimSchema = z.object({ battleId: z.string().uuid() });

const DEFENSE_REPORT_WINDOW_SEC = 24 * 60 * 60;

export interface AppDeps {
  db: TerrariumDb;
  corsOrigin?: string | string[];
  /** Server clock in Unix seconds. Injected so tests can move time; clients never supply it. */
  now?: () => number;
  /** Seed source; injectable for tests. */
  newSeed?: () => number;
  raidCooldownSec?: number;
  /** Enable only behind a proxy that replaces client-supplied forwarding headers. */
  trustProxy?: boolean;
  rateLimit?: { windowSec: number; maxRequests: number } | false;
}

async function readJson<T>(
  req: { text: () => Promise<string> },
  schema: z.ZodType<T>,
  options: { allowEmpty?: boolean; owner?: string }
): Promise<T> {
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
    throw new HTTPException(400, {
      res: Response.json({ error: 'INVALID_PAYLOAD', details: parsed.error.flatten() }, { status: 400 }),
    });
  }
  return parsed.data;
}

function clientIp(c: Context, trustProxy: boolean): string {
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

function toReplay(b: BattleRow) {
  return {
    battleId: b.battle_id,
    attackerId: b.attacker_id,
    defenderId: b.defender_id,
    rngSeed: b.rng_seed,
    winnerSide: b.winner_side,
    reward: { biomass: b.reward_biomass, spores: b.reward_spores },
    createdAt: b.created_at,
    attackerBoard: JSON.parse(b.attacker_board_json) as TerrariumBoard,
    defenderBoard: JSON.parse(b.defender_board_json) as TerrariumBoard,
  };
}

export function createApp({
  db,
  corsOrigin = process.env.CORS_ORIGIN,
  now = () => Math.floor(Date.now() / 1000),
  newSeed,
  raidCooldownSec = Number(process.env.RAID_COOLDOWN_SEC ?? 300),
  trustProxy = process.env.TRUST_PROXY === 'true',
  rateLimit = { windowSec: 60, maxRequests: 60 },
}: AppDeps) {
  if (!Number.isInteger(raidCooldownSec) || raidCooldownSec < 0) throw new RangeError('Invalid raid cooldown');
  const seed = newSeed ?? (() => crypto.randomInt(1, 2_147_483_647));
  const app = new Hono<{ Variables: { userId: string } }>();
  const limit = rateLimit && slidingWindow(rateLimit);
  const origins = (typeof corsOrigin === 'string' ? corsOrigin.split(',') : corsOrigin ?? [])
    .map((value) => value.trim()).filter(Boolean);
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
    db.db.prepare('SELECT 1').get();
    return c.json({ ok: true, service: 'terrarium-daemon-server', time: now() });
  });

  app.use('/api/v1/*', async (c, next) => {
    const guest = c.req.method === 'POST' && c.req.path === '/api/v1/auth/guest';
    const token = guest ? null : extractBearerToken(c.req.header('authorization'));
    // Only 32-byte base64url tokens can have been issued by this server.
    const authUserId = token && /^[A-Za-z0-9_-]{43}$/.test(token)
      ? db.findUserIdByTokenHash(hashToken(token))
      : undefined;
    // Valid sessions never consume or depend on the shared guest/failed-auth quota.
    const retryAfterSeconds = limit && limit(authUserId ? 'user:' + authUserId : 'ip:' + clientIp(c, trustProxy), now());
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

  app.post('/api/v1/terrarium/sync', async (c) => {
    const userId = c.get('userId');
    const body = await readJson(c.req, SyncSchema, { owner: userId });
    const board = hydrateBoard({
      ...body.board,
      units: body.board.units.map((unit) => ({ ...unit, hp: 0, atk: 0 })),
    });
    const problems = validateBoard(board);
    if (problems.length) return c.json({ error: 'INVALID_BOARD', details: problems }, 400);

    const nowSec = now();
    const powerRating = computePowerRating(board);
    const { row, offlineYield } = db.syncSnapshot(userId, board, powerRating, nowSec);

    return c.json({
      ok: true,
      board,
      powerRating,
      offlineYield,
      totals: { biomass: row.biomass, spores: row.spores },
      syncedAt: row.last_synced_at,
    });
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
    return c.json(raid);
  });

  app.get('/api/v1/inbox/:userId', (c) => {
    const parsed = UserId.safeParse(c.req.param('userId'));
    if (!parsed.success) return c.json({ error: 'INVALID_USER_ID' }, 400);
    const userId = c.get('userId');
    if (parsed.data !== userId) return c.json({ error: 'FORBIDDEN' }, 403);
    return c.json({
      userId,
      unclaimedBattles: db.getUnclaimedRewards(userId).map(toReplay),
      defenseReports: db.getRecentDefenses(userId, now() - DEFENSE_REPORT_WINDOW_SEC).map(toReplay),
    });
  });

  app.post('/api/v1/inbox/claim', async (c) => {
    const userId = c.get('userId');
    const { battleId } = await readJson(c.req, ClaimSchema, { owner: userId });
    const result = db.claimBattleReward(battleId, userId);
    if (!result.claimed) return c.json({ error: 'ALREADY_CLAIMED_OR_NOT_FOUND' }, 409);
    return c.json({ ok: true, ...result });
  });

  return app;
}
