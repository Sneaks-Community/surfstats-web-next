import 'server-only';
import type { NextRequest } from 'next/server';
import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';
import client from './valkey';
import logger from './logger';
import { getErrorMessage } from './errors';
import { getClientIp, rateLimitKey } from './client-ip';
import { getEnv } from './env';

// Fixed-window per-IP limiter in Valkey. Cache keys embed user input (page, q), so varying them
// forces uncached full-table scans that exhaust the MySQL pool; the short budgets bound that, and the
// daily ones bound how much of the database one address can copy. With Valkey down, an in-process
// fallback keeps the same budgets per instance (multiplied by instance count, never synced back).

const env = getEnv();
const DAY_SECONDS = 86_400;

/** Which kind of request this is; each has its own short budget. */
export type RateLimitScope = 'api' | 'page' | 'prefetch';

interface Budget {
  /** Key segment, also names the budget in log lines. */
  name: string;
  limit: number;
  windowSeconds: number;
  /** Seconds an IP stays blocked from the moment it blows the budget, replacing (not extending) the
   * window reset; 0 disables it. */
  blockSeconds: number;
  limiter: RateLimiterRedis;
}

function createBudget(name: string, limit: number, windowSeconds: number, blockSeconds: number): Budget {
  // Keys: `surfstats:ratelimit:<name>:<ip>` (IPv6 by /64), under the app-wide prefix.
  const keyPrefix = `surfstats:ratelimit:${name}`;
  const limiter = new RateLimiterRedis({
    storeClient: client,
    useRedisPackage: true,
    keyPrefix,
    points: limit,
    duration: windowSeconds,
    blockDuration: blockSeconds,
    // Reject over-budget IPs in-process, sparing Valkey a round trip per flood request. Unset,
    // the block lasts the key's real TTL (accurate `Retry-After`); with a penalty both durations
    // must be it, or the library never applies the store-side block.
    inMemoryBlockOnConsumed: limit + 1,
    inMemoryBlockDuration: blockSeconds || undefined,
    // Throw instead of queueing behind a reconnect, handing off to the insurance limiter.
    rejectIfRedisNotReady: true,
    insuranceLimiter: new RateLimiterMemory({ keyPrefix, points: limit, duration: windowSeconds }),
  });
  return { name, limit, windowSeconds, blockSeconds, limiter };
}

const short = (name: RateLimitScope, limit: number) =>
  createBudget(name, limit, env.RATE_LIMIT_WINDOW_SECONDS, env.RATE_LIMIT_BLOCK_SECONDS);

const dailyApi = createBudget('daily:api', env.RATE_LIMIT_DAILY_MAX, DAY_SECONDS, 0);
// One budget for both page scopes: the client-settable `Sec-Fetch-Dest` picks between them.
const dailyPage = createBudget('daily:page', env.RATE_LIMIT_PAGE_DAILY_MAX, DAY_SECONDS, 0);

// Short budget first, so a request it refuses doesn't spend the daily one. RSC requests
// (`sec-fetch-dest: empty`) get the largest short budget: Link prefetch is off (components/Link.tsx), so
// these are mostly client navigations; Next strips flight headers before the proxy, so a prefetch can't
// be told apart, and a forged header would count here too.
const BUDGETS: Record<RateLimitScope, [Budget, Budget]> = {
  api: [short('api', env.RATE_LIMIT_MAX), dailyApi],
  page: [short('page', env.RATE_LIMIT_PAGE_MAX), dailyPage],
  prefetch: [short('prefetch', env.RATE_LIMIT_PREFETCH_MAX), dailyPage],
};

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window resets, for `Retry-After`. */
  resetSeconds: number;
}

/** `Retry-After` is whole seconds and must never be 0, or clients retry instantly. */
function toResetSeconds(msBeforeNext: number): number {
  return Math.max(1, Math.ceil(msBeforeNext / 1000));
}

/**
 * Charges one point to the caller's short and daily budgets for `scope`; the result describes the
 * short one unless the daily one refuses.
 */
export async function checkRateLimit(
  request: NextRequest,
  scope: RateLimitScope
): Promise<RateLimitResult> {
  const [shortBudget, dailyBudget] = BUDGETS[scope];
  const result = await spend(request, shortBudget);
  if (!result.allowed) return result;
  const daily = await spend(request, dailyBudget);
  return daily.allowed ? result : daily;
}

/**
 * Charges one point. Logs the tripping request at `warn` once per IP per window; at `debug`, the
 * budget's last quarter and each blocked retry (no count: blocks are served in-process).
 */
async function spend(
  request: NextRequest,
  { name, limit, windowSeconds, blockSeconds, limiter }: Budget
): Promise<RateLimitResult> {
  // An unidentifiable caller shares one bucket rather than escaping the limit.
  const ip = getClientIp(request) || 'unknown';
  const path = request.nextUrl.pathname;

  try {
    const res = await limiter.consume(rateLimitKey(ip));
    // Log the last quarter so the trace shows what spent the budget.
    if (res.remainingPoints < limit / 4) {
      logger.debug(
        `[RateLimit] ${ip} down to ${res.remainingPoints}/${limit} ${name} points: ${path}`
      );
    }
    return {
      allowed: true,
      limit,
      remaining: res.remainingPoints,
      resetSeconds: toResetSeconds(res.msBeforeNext),
    };
  } catch (err) {
    // An Error (not RateLimiterRes) means both stores failed; fail open so an outage
    // degrades protection, not the API.
    if (!(err instanceof RateLimiterRes)) {
      logger.warn(
        `[RateLimit] Check failed, allowing request: ${getErrorMessage(err)}`
      );
      return { allowed: true, limit, remaining: limit, resetSeconds: windowSeconds };
    }

    const resetSeconds = toResetSeconds(err.msBeforeNext);
    // The in-process block list reports 0 points, so this fires once per IP per window.
    if (err.consumedPoints > 0) {
      // Spend time and referer tell a runaway client (seconds, one referer) from heavy real
      // browsing (most of the window).
      const spentMs = Math.max(0, windowSeconds * 1000 - err.msBeforeNext);

      const referer = request.headers.get('referer') || 'none';
      logger.warn(
        `[RateLimit] ${ip} exceeded the ${name} budget (${limit}/${windowSeconds}s) in ${spentMs}ms on ${path} (referer ${referer}), blocked for ${resetSeconds}s${blockSeconds ? ' (penalty)' : ' (window reset)'}`
      );
    } else {
      logger.debug(
        `[RateLimit] ${ip} still blocked on ${name} (${resetSeconds}s left): ${path}`
      );
    }

    return { allowed: false, limit, remaining: 0, resetSeconds };
  }
}
