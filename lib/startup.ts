import 'server-only';
import logger from './logger';
import { validateEnv } from './env';
import { initializeDatabase, isDatabaseReachable } from './db';
import { startAnalyticsHealthCheck } from './db-analytics';
import { startMapGraphPrecache } from './map-graph-precache';
import { startCacheRefreshers } from './cache-background-refresh';
import { createBackgroundRefresh } from './background-refresh';

const DB_RECOVERY_INTERVAL_MS = 60_000;

// After a failed startup probe: check each minute and start the precache once the database
// answers. `start()` is idempotent, so recovery can never begin a second sweep.
const awaitDatabase = createBackgroundRefresh({
  name: 'DbRecovery',
  intervalMs: DB_RECOVERY_INTERVAL_MS,
  task: async () => {
    if (!(await isDatabaseReachable())) return;
    logger.info('[DbRecovery] Database reachable, starting map graph precache');
    awaitDatabase.stop();
    startMapGraphPrecache();
  },
  startupDetail: `every ${DB_RECOVERY_INTERVAL_MS / 1000}s until the database answers`,
});

/**
 * Once-per-process startup, in order. Never awaited: warming takes minutes and `register()`
 * blocks serving; the proxy's gate serves a 503 until the cache is up.
 */
export async function startServer(): Promise<void> {
  validateEnv();

  // Non-blocking; enables analytics once the optional DB answers.
  startAnalyticsHealthCheck();

  const dbReady = await initializeDatabase();

  // Each first run is its cache warm. Started even if the probe failed, so a late DB heals
  // on the next interval instead of needing a restart.
  startCacheRefreshers();

  // ~7 queries per map across ~1,000 maps: wait for the database rather than log a thousand failures.
  if (dbReady) {
    startMapGraphPrecache();
  } else {
    logger.warn('[Startup] Database unreachable at startup: map graph precache waits for it');
    awaitDatabase.start();
  }
}
