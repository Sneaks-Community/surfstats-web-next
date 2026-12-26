import 'server-only';
import { DbBusyError } from './errors';
import logger from './logger';
import { getEnv } from './env';

// In-process cap (like the cache lock) so a burst of expensive queries can't starve SSR of
// pool connections. Waiters run FIFO. The queue is bounded too: past it we shed with
// DbBusyError (503 via `apiError`; `cachedFetch` rethrows it past `onError`) rather than
// answer callers that already timed out.

const env = getEnv();
const MAX_CONCURRENT = env.DB_MAX_CONCURRENT_EXPENSIVE;

// At the default 2x concurrency the worst-case wait is ~2 query durations, so the tail
// grows with DB_STATEMENT_TIMEOUT_MS.
const MAX_QUEUED = env.DB_MAX_QUEUED_EXPENSIVE ?? MAX_CONCURRENT * 2;

interface SemaphoreState {
  active: number;
  waiters: Array<() => void>;
  // One warn when shedding starts and one with the count when it ends, not one per request.
  // Nothing else logs a shed: DbBusyError passes `onError` untouched.
  shedding: boolean;
  shedCount: number;
  shedStartedAt: number;
}

// On globalThis: Next evaluates this module once per bundle, and a counter per copy would give
// each copy its own MAX_CONCURRENT instead of one cap for the process.
const state = ((globalThis as unknown as { __surfstatsExpensiveQueries?: SemaphoreState })
  .__surfstatsExpensiveQueries ??= { active: 0, waiters: [], shedding: false, shedCount: 0, shedStartedAt: 0 });

function acquire(): Promise<void> {
  if (state.active < MAX_CONCURRENT) {
    state.active++;
    return Promise.resolve();
  }
  if (state.waiters.length >= MAX_QUEUED) {
    if (!state.shedding) {
      state.shedding = true;
      state.shedCount = 0;
      state.shedStartedAt = Date.now();
      logger.warn(
        `[DB] Expensive-query queue full (${state.active} running, ${state.waiters.length} waiting), shedding requests`
      );
    }
    state.shedCount++;
    return Promise.reject(new DbBusyError());
  }
  return new Promise<void>((resolve) => {
    state.waiters.push(() => {
      state.active++;
      resolve();
    });
  });
}

function release(): void {
  state.active--;
  const next = state.waiters.shift();
  if (next) next();
  if (state.waiters.length === 0 && state.shedding) {
    state.shedding = false;
    logger.warn(
      `[DB] Expensive-query queue drained after ${Date.now() - state.shedStartedAt}ms, ${state.shedCount} request(s) shed`
    );
  }
}

/**
 * Run `fn` under the expensive-query concurrency cap.
 * @throws {DbBusyError} When the wait queue is already full, before `fn` runs.
 */
export async function withExpensiveQueryLimit<T>(fn: () => Promise<T>): Promise<T> {
  await acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}
