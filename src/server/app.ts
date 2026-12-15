import crypto from 'node:crypto';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { calculateOfflineYield, computePowerRating, resolveAsyncBattle, validateBoard } from '../shared/battle.js';
import type { TerrariumBoard } from '../shared/types.js';
import type { BattleRow, TerrariumDb } from './db.js';

const UnitSchema = z.object({
  id: z.string().min(1).max(32),
  role: z.enum(['PRODUCER', 'PREDATOR', 'GUARDIAN']),
  level: z.number().int().min(1).max(50),
  hp: z.number().int().min(1).max(10000),
  atk: z.number().int().min(0).max(5000),
  x: z.number().int().min(0).max(5),
  y: z.number().int().min(0).max(3),
});

const UserId = z.string().min(3).max(64);

const SyncSchema = z.object({
  userId: UserId,
  board: z.object({
    biomeId: z.string().min(1).max(32),
    units: z.array(UnitSchema).min(1).max(24),
  }),
});
const RaidSchema = z.object({ userId: UserId });
const ClaimSchema = z.object({ userId: UserId, battleId: z.string().uuid() });

const DEFENSE_REPORT_WINDOW_SEC = 24 * 60 * 60;

export interface AppDeps {
  db: TerrariumDb;
  /** Server clock in Unix seconds. Injected so tests can move time; clients never supply it. */
  now?: () => number;
  /** Seed source; injectable for tests. */
  newSeed?: () => number;
}

async function readJson<T>(req: { json: () => Promise<unknown> }, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HTTPException(400, { message: 'INVALID_JSON' });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HTTPException(400, {
      res: Response.json({ error: 'INVALID_PAYLOAD', details: parsed.error.flatten() }, { status: 400 }),
    });
  }
  return parsed.data;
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

export function createApp({ db, now = () => Math.floor(Date.now() / 1000), newSeed }: AppDeps) {
  const seed = newSeed ?? (() => crypto.randomInt(1, 2_147_483_647));
  const app = new Hono();

  app.onError((err, c) => {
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

  app.post('/api/v1/terrarium/sync', async (c) => {
    const { userId, board } = await readJson(c.req, SyncSchema);
    const problems = validateBoard(board);
    if (problems.length) return c.json({ error: 'INVALID_BOARD', details: problems }, 400);

    const nowSec = now();
    const powerRating = computePowerRating(board);
    let offlineYield = { elapsedSeconds: 0, biomassEarned: 0, sporesEarned: 0, biomassUpkeep: 0 };
    const { row } = db.syncSnapshot(userId, board, powerRating, nowSec, (prev) => {
      // Production since the last sync is earned by the board that was actually deployed.
      if (prev) offlineYield = calculateOfflineYield(JSON.parse(prev.board_json), prev.last_synced_at, nowSec);
      return { biomass: offlineYield.biomassEarned, spores: offlineYield.sporesEarned };
    });

    return c.json({
      ok: true,
      powerRating,
      offlineYield,
      totals: { biomass: row.biomass, spores: row.spores },
      syncedAt: row.last_synced_at,
    });
  });

  app.post('/api/v1/battles/raid', async (c) => {
    const { userId } = await readJson(c.req, RaidSchema);
    const attacker = db.getSnapshot(userId);
    if (!attacker) return c.json({ error: 'SNAPSHOT_NOT_FOUND' }, 404);

    const defender = db.findOpponent(attacker.user_id, attacker.power_rating);
    if (!defender) return c.json({ error: 'NO_OPPONENT_IN_RANGE' }, 404);

    const rngSeed = seed();
    const attackerBoard = JSON.parse(attacker.board_json) as TerrariumBoard;
    const defenderBoard = JSON.parse(defender.board_json) as TerrariumBoard; // cloned snapshot only
    const outcome = resolveAsyncBattle(attackerBoard, defenderBoard, rngSeed);

    const battleId = crypto.randomUUID();
    db.saveBattle({
      battle_id: battleId,
      attacker_id: attacker.user_id,
      defender_id: defender.user_id,
      rng_seed: rngSeed,
      winner_side: outcome.winnerSide,
      reward_biomass: outcome.rewardBiomass,
      reward_spores: outcome.rewardSpores,
      created_at: now(),
      attacker_board_json: attacker.board_json,
      defender_board_json: defender.board_json,
    });

    return c.json({
      battleId,
      defenderId: defender.user_id,
      attackerPower: attacker.power_rating,
      defenderPower: defender.power_rating,
      outcome,
    });
  });

  app.get('/api/v1/inbox/:userId', (c) => {
    const parsed = UserId.safeParse(c.req.param('userId'));
    if (!parsed.success) return c.json({ error: 'INVALID_USER_ID' }, 400);
    const userId = parsed.data;
    return c.json({
      userId,
      unclaimedBattles: db.getUnclaimedRewards(userId).map(toReplay),
      defenseReports: db.getRecentDefenses(userId, now() - DEFENSE_REPORT_WINDOW_SEC).map(toReplay),
    });
  });

  app.post('/api/v1/inbox/claim', async (c) => {
    const { userId, battleId } = await readJson(c.req, ClaimSchema);
    const result = db.claimBattleReward(battleId, userId);
    if (!result.claimed) return c.json({ error: 'ALREADY_CLAIMED_OR_NOT_FOUND' }, 409);
    return c.json({ ok: true, ...result });
  });

  return app;
}
