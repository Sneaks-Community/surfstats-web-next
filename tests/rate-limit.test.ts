import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type * as RateLimit from '../lib/rate-limit';

vi.mock('../lib/logger', () => ({ default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() } }));
// Not ready, so the limiter counts in memory with the same budgets.
vi.mock('../lib/valkey', () => ({ default: { isReady: false } }));

const MINUTE = 61_000;
const DAY = 86_400_000;

let checkRateLimit: typeof RateLimit.checkRateLimit;
const hit = (scope: RateLimit.RateLimitScope, ip = '203.0.113.7') =>
  checkRateLimit(new NextRequest('http://localhost/', { headers: { 'x-forwarded-for': ip } }), scope);
const allowed = async (scope: RateLimit.RateLimitScope, count: number, ip?: string) => {
  const results = [];
  for (let i = 0; i < count; i++) results.push((await hit(scope, ip)).allowed);
  return results;
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubEnv('RATE_LIMIT_MAX', '3');
  vi.stubEnv('RATE_LIMIT_PAGE_MAX', '3');
  vi.stubEnv('RATE_LIMIT_PREFETCH_MAX', '3');
  vi.stubEnv('RATE_LIMIT_DAILY_MAX', '5');
  vi.stubEnv('RATE_LIMIT_PAGE_DAILY_MAX', '4');
  ({ checkRateLimit } = await import('../lib/rate-limit'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('daily budget', () => {
  it('refuses an address that stays under the short limit all day', async () => {
    expect(await allowed('api', 3)).toEqual([true, true, true]);
    vi.advanceTimersByTime(MINUTE);
    expect(await allowed('api', 2)).toEqual([true, true]);

    const refused = await hit('api');
    expect(refused).toMatchObject({ allowed: false, limit: 5, remaining: 0 });
    expect(refused.resetSeconds).toBeGreaterThan(86_000);

    vi.advanceTimersByTime(DAY);
    expect((await hit('api')).allowed).toBe(true);
  });

  it('is not spent by requests the short limit refuses', async () => {
    expect(await allowed('api', 10)).toEqual([true, true, true, ...Array<boolean>(7).fill(false)]);
    vi.advanceTimersByTime(MINUTE);

    expect(await allowed('api', 2)).toEqual([true, true]);
  });

  // The caller picks between these two scopes with a header, so separate budgets would add up.
  it('is shared by page loads and in-site navigations, but not by the API', async () => {
    expect(await allowed('page', 3)).toEqual([true, true, true]);
    expect(await allowed('prefetch', 2)).toEqual([true, false]);

    expect((await hit('api')).allowed).toBe(true);
  });

  it('is counted per address', async () => {
    await allowed('page', 3);
    vi.advanceTimersByTime(MINUTE);
    expect(await allowed('page', 2)).toEqual([true, false]);

    expect((await hit('page', '203.0.113.8')).allowed).toBe(true);
  });
});

describe('too many requests page', () => {
  it.each([[1, '1 second'], [59, '59 seconds'], [120, '2 minutes'], [601, '11 minutes'], [86_400, '24 hours']])(
    'gives a wait of %i s as %s',
    async (seconds, text) => {
      const { tooManyRequestsHtml } = await import('../lib/cache-unavailable-page');
      expect(tooManyRequestsHtml(seconds)).toContain(`Please wait about ${text} and try again.`);
    }
  );
});
