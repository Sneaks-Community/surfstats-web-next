import 'server-only';
import mysql, { type Pool, type PoolConnection } from 'mysql2/promise';
import logger from '@/lib/logger';
import { wrapPoolQuery } from '@/lib/db-query-logger';
import { getErrorMessage } from './errors';
import { onShutdown } from './shutdown';
import { applyStatementTimeout, withTimeout } from './timeout';
import { createBackgroundRefresh } from './background-refresh';
import { getEnv } from './env';

// On globalThis: only one module evaluation wins the probe slot (lib/background-refresh.ts), so
// the others read its result; and one pool per process, not one per bundle copy.
const globalForAnalytics = globalThis as unknown as {
  __surfstatsAnalyticsHealthy?: boolean;
  __surfstatsAnalyticsPool?: Pool;
};

// Opt-in via its own env vars: falling back to the always-set MYSQL_* would always dial
// player_analytics_surf on the main host. Keep this rule in step with lib/env.ts.
const isAnalyticsConfigured = !!(
  process.env.ANALYTICS_MYSQL_HOST || process.env.ANALYTICS_MYSQL_DATABASE
);

const env = getEnv();

function createAnalyticsPool(): Pool {
  const created = mysql.createPool({
    host: process.env.ANALYTICS_MYSQL_HOST || process.env.MYSQL_HOST || 'localhost',
    port: env.ANALYTICS_MYSQL_PORT ?? env.MYSQL_PORT,
    user: process.env.ANALYTICS_MYSQL_USER || process.env.MYSQL_USER || 'root',
    password: process.env.ANALYTICS_MYSQL_PASSWORD || process.env.MYSQL_PASSWORD || '',
    database: process.env.ANALYTICS_MYSQL_DATABASE || 'player_analytics_surf',
    waitForConnections: true,
    connectionLimit: 5, // secondary DB, so a smaller pool
    queueLimit: 100,
    connectTimeout: env.DB_CONNECT_TIMEOUT_MS,
    allowPublicKeyRetrieval: env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL,
    // Same as the main pool: SUM(duration) is a DECIMAL.
    decimalNumbers: true,
  });

  created.on('connection', () => {
    logger.debug('[Analytics DB] New connection created in pool');
  });

  created.on('acquire', () => {
    logger.debug('[Analytics DB] Connection acquired from pool');
  });

  created.on('release', () => {
    logger.debug('[Analytics DB] Connection released back to pool');
  });

  created.on('enqueue', () => {
    logger.debug('[Analytics DB] All connections busy, request queued');
  });

  wrapPoolQuery(created, { prefix: 'Analytics DB', slowThresholdMs: 1000 });

  applyStatementTimeout(created, 'Analytics DB');

  // Only the pool needs draining; background-refresh clears the probe timer.
  onShutdown('analytics-pool', async () => {
    await created.end();
    logger.info('[Analytics DB] Connection pool closed');
  });

  return created;
}

const analyticsPool = (globalForAnalytics.__surfstatsAnalyticsPool ??= createAnalyticsPool());

const HEALTHCHECK_INTERVAL_MS = env.ANALYTICS_HEALTHCHECK_INTERVAL_MS;

// Log only the first probe and up/down transitions.
let lastLoggedHealthy: boolean | null = null;

// A ping on a connection that went silent never settles, and the refresher skips ticks while a
// run is in flight, so an unbounded probe would freeze the health flag at its last value.
const PROBE_TIMEOUT_MS = env.DB_CONNECT_TIMEOUT_MS + 2000;

/** Pings within PROBE_TIMEOUT_MS overall; a connection that fails or hangs is destroyed, never pooled. */
async function pingAnalytics(): Promise<void> {
  const deadline = Date.now() + PROBE_TIMEOUT_MS;
  const message = `Health probe timed out after ${PROBE_TIMEOUT_MS}ms`;
  const acquiring = analyticsPool.getConnection();
  let connection: PoolConnection;
  try {
    connection = await withTimeout(acquiring, PROBE_TIMEOUT_MS, message);
  } catch (error) {
    // One that arrives after the deadline would otherwise stay checked out.
    void acquiring.then((late) => late.destroy(), () => undefined);
    throw error;
  }
  try {
    await withTimeout(connection.ping(), deadline - Date.now(), message);
    connection.release();
  } catch (error) {
    connection.destroy();
    throw error;
  }
}

// Never throws: a failed probe turns analytics off until a later probe succeeds.
async function checkAnalyticsConnection(): Promise<void> {
  try {
    await pingAnalytics();
    globalForAnalytics.__surfstatsAnalyticsHealthy = true;
    if (lastLoggedHealthy !== true) {
      logger.info('[Analytics DB] Database connection is healthy - analytics features enabled');
      lastLoggedHealthy = true;
    }
  } catch (error: unknown) {
    globalForAnalytics.__surfstatsAnalyticsHealthy = false;
    if (lastLoggedHealthy !== false) {
      logger.warn(
        `[Analytics DB] Database connection unavailable: ${getErrorMessage(error)} - analytics features disabled until it recovers`
      );
      lastLoggedHealthy = false;
    }
  }
}

const analyticsHealthCheck = createBackgroundRefresh({
  name: 'Analytics DB',
  intervalMs: HEALTHCHECK_INTERVAL_MS,
  task: checkAnalyticsConnection,
  startupDetail: `health probe every ${HEALTHCHECK_INTERVAL_MS}ms`,
});

/**
 * Probes now so {@link isAnalyticsAvailable} is accurate at once, then every
 * ANALYTICS_HEALTHCHECK_INTERVAL_MS (`<=0` disables re-probes). No-op when unconfigured.
 */
export function startAnalyticsHealthCheck(): void {
  if (!isAnalyticsConfigured) {
    logger.info('[Analytics DB] Not configured - analytics features disabled');
    return;
  }

  logger.info('[Analytics DB] Initializing database connection...');
  analyticsHealthCheck.start();
}

export default analyticsPool;

/** True only when configured and the last probe succeeded. */
export function isAnalyticsAvailable(): boolean {
  return isAnalyticsConfigured && globalForAnalytics.__surfstatsAnalyticsHealthy === true;
}
