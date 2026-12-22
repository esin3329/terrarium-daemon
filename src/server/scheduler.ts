import crypto from 'node:crypto';
import { resolveAsyncBattle } from '../shared/battle.js';
import { AUTO_RAID_ACTIVE_WINDOW_SEC } from './store.js';
import type { TerrariumStore } from './store.js';

export { AUTO_RAID_ACTIVE_WINDOW_SEC };
export const AUTO_RAID_INTERVAL_SEC = 6 * 60 * 60;
const unixSeconds = () => Math.floor(Date.now() / 1000);

interface SchedulerDeps {
  db: TerrariumStore;
  now?: () => number;
  newSeed?: () => number;
}

export function runAutoRaidTick({
  db, now = unixSeconds, newSeed = () => crypto.randomInt(1, 2_147_483_647),
  intervalSec = AUTO_RAID_INTERVAL_SEC,
  activeWindowSec = AUTO_RAID_ACTIVE_WINDOW_SEC,
}: SchedulerDeps & { intervalSec?: number; activeWindowSec?: number }) {
  const nowSec = now();
  const ids = db.getAutoRaidEligibleUserIds(nowSec, intervalSec, undefined, activeWindowSec);
  const summary = { checked: ids.length, executed: 0, skippedNoOpponent: 0 };
  for (const id of ids) {
    const result = db.executeAutoRaid(
      id, nowSec, intervalSec, (a, b) => resolveAsyncBattle(a, b, newSeed()), activeWindowSec
    );
    if (result.status === 'ok') summary.executed++;
    if (result.status === 'no_opponent') summary.skippedNoOpponent++;
  }
  return summary;
}

export function startBackgroundJobs({
  db, now = unixSeconds, newSeed, pollMs = 60_000, pruneIntervalMs = 60 * 60 * 1000,
  activeWindowSec = AUTO_RAID_ACTIVE_WINDOW_SEC,
}: SchedulerDeps & { pollMs?: number; pruneIntervalMs?: number; activeWindowSec?: number }) {
  function schedule(name: string, ms: number, job: () => void) {
    return setInterval(() => {
      try {
        job();
      } catch (error) {
        console.error(`${name} failed`, error);
      }
    }, ms).unref();
  }
  const raids = schedule('Auto-raid tick', pollMs,
    () => runAutoRaidTick({ db, now, newSeed, activeWindowSec }));
  const pruning = schedule('Battle pruning', pruneIntervalMs, () => db.pruneOldBattles(now()));
  return {
    stop() {
      clearInterval(raids);
      clearInterval(pruning);
    },
  };
}
