import { beforeEach, describe, expect, it, vi } from 'vitest';

const cacheGetWithTtl = vi.fn();
const cacheSet = vi.fn();
const waitForCacheReady = vi.fn();

vi.mock('../lib/valkey-cache', () => ({
  cacheGetWithTtl: (key: string) => cacheGetWithTtl(key),
  cacheSet: (key: string, value: unknown, ttl: number) => cacheSet(key, value, ttl),
  cacheGet: vi.fn(),
}));
vi.mock('../lib/valkey', () => ({ waitForCacheReady: () => waitForCacheReady() }));
vi.mock('../lib/logger', () => ({ default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { cachedFetch, normalizeToCachedShape, CacheUnavailableError } = await import('../lib/cached-fetch');
const { DbBusyError } = await import('../lib/errors');

const miss = { value: null, ttlMs: -1 };

beforeEach(() => {
  vi.clearAllMocks();
  waitForCacheReady.mockResolvedValue(true);
  cacheGetWithTtl.mockResolvedValue(miss);
  cacheSet.mockResolvedValue(undefined);
  // shouldRefreshEarly is random; pin the draw so near-expiry tests aren't a 90/10 coin flip.
  vi.spyOn(Math, 'random').mockReturnValue(0);
});

describe('cachedFetch', () => {
  it('caches a fetched value on a miss', async () => {
    const result = await cachedFetch('k', 60, () => Promise.resolve({ n: 1 }));

    expect(result).toEqual({ n: 1 });
    expect(cacheSet).toHaveBeenCalledWith('k', { n: 1 }, 60);
  });

  // A short-lived "not found" next to a long-lived hit: the value picks its TTL.
  it('takes the TTL from the value when given a function', async () => {
    const ttl = ({ n }: { n: number }) => (n ? 86_400 : 300);

    await cachedFetch('k', ttl, () => Promise.resolve({ n: 0 }));
    expect(cacheSet).toHaveBeenCalledWith('k', { n: 0 }, 300);

    // 200s left of 300 is not near expiry; measured against 86400 it would refetch.
    const fetchFn = vi.fn(() => Promise.resolve({ n: 0 }));
    cacheGetWithTtl.mockResolvedValue({ value: { n: 0 }, ttlMs: 200_000 });
    await expect(cachedFetch('k', ttl, fetchFn)).resolves.toEqual({ n: 0 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns a hit without running the loader', async () => {
    cacheGetWithTtl.mockResolvedValue({ value: { n: 2 }, ttlMs: 60_000 });
    const loader = vi.fn();

    expect(await cachedFetch('k', 60, loader)).toEqual({ n: 2 });
    expect(loader).not.toHaveBeenCalled();
    expect(cacheSet).not.toHaveBeenCalled();
  });

  // onError's purpose: a transient DB failure must not pin an empty result for the full TTL.
  it('never writes the onError fallback to the cache', async () => {
    const fallback = { players: [], total: 0 };

    const result = await cachedFetch(
      'k',
      3600,
      () => Promise.reject(new Error('DB down')),
      { onError: () => fallback }
    );

    expect(result).toBe(fallback);
    expect(cacheSet).not.toHaveBeenCalled();
  });

  // Shedding is backpressure, not an answer: the fallback would render as a real "no results" page.
  it('rethrows DbBusyError past onError', async () => {
    const onError = vi.fn(() => ({ players: [], total: 0 }));

    await expect(
      cachedFetch('k', 60, () => Promise.reject(new DbBusyError()), { onError })
    ).rejects.toBeInstanceOf(DbBusyError);
    expect(onError).not.toHaveBeenCalled();
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it('propagates the error when no onError is given', async () => {
    await expect(cachedFetch('k', 60, () => Promise.reject(new Error('DB down')))).rejects.toThrow(
      'DB down'
    );
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it('does not cache null or undefined results', async () => {
    expect(await cachedFetch('k', 60, () => Promise.resolve(null))).toBeNull();
    expect(await cachedFetch('k', 60, () => Promise.resolve(undefined))).toBeUndefined();
    expect(cacheSet).not.toHaveBeenCalled();
  });

  // A sweep reads thousands of keys: one background refresh per near-expiry key would put the
  // whole sweep on the expensive-query semaphore at once and flood the log with "Database busy".
  it('renews a near-expiry key inline for a refresher, not in the background', async () => {
    // 1% of the TTL left: inside the early-refresh window.
    cacheGetWithTtl.mockResolvedValue({ value: { n: 1 }, ttlMs: 600 });
    const loader = vi.fn(() => Promise.resolve({ n: 2 }));

    const result = await cachedFetch('k', 60, loader, { lock: true, force: false });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ n: 2 });
    expect(cacheSet).toHaveBeenCalledWith('k', { n: 2 }, 60);
  });

  it('serves an on-demand near-expiry hit immediately and refreshes behind it', async () => {
    cacheGetWithTtl.mockResolvedValue({ value: { n: 1 }, ttlMs: 600 });
    const loader = vi.fn(() => Promise.resolve({ n: 2 }));

    // No `force` key at all: the on-demand path, which must not block the caller.
    expect(await cachedFetch('k', 60, loader, { lock: true })).toEqual({ n: 1 });
  });

  // The readiness gate is awaited; an onError fallback would hide the outage behind empty pages.
  it('throws CacheUnavailableError past onError when the cache is down', async () => {
    waitForCacheReady.mockResolvedValue(false);
    const loader = vi.fn();

    await expect(
      cachedFetch('k', 60, loader, { onError: () => ({ players: [] }) })
    ).rejects.toBeInstanceOf(CacheUnavailableError);
    expect(loader).not.toHaveBeenCalled();
  });

  // Connected but erroring: as a miss, every request would run the query uncached.
  it('fails closed past onError when the read fails, and serves again once reads work', async () => {
    cacheGetWithTtl.mockResolvedValue({ value: null, ttlMs: -2, failed: true });
    const loader = vi.fn().mockResolvedValue({ n: 1 });
    const options = { onError: () => ({ n: 0 }) };

    await expect(cachedFetch('k', 60, loader, options)).rejects.toBeInstanceOf(CacheUnavailableError);
    expect(loader).not.toHaveBeenCalled();

    cacheGetWithTtl.mockResolvedValue({ value: { n: 2 }, ttlMs: 60_000 });
    expect(await cachedFetch('k', 60, loader, options)).toEqual({ n: 2 });
    expect(loader).not.toHaveBeenCalled();
  });

  // Refreshers force instead of DEL first, so the key is never missing for a visitor to pay for.
  it('runs the loader and overwrites on a forced reload, hit or not', async () => {
    cacheGetWithTtl.mockResolvedValue({ value: { n: 1 }, ttlMs: 60_000 });
    const loader = vi.fn().mockResolvedValue({ n: 2 });

    expect(await cachedFetch('k', 60, loader, { lock: true, force: true })).toEqual({ n: 2 });
    expect(cacheGetWithTtl).not.toHaveBeenCalled();
    expect(cacheSet).toHaveBeenCalledWith('k', { n: 2 }, 60);
  });

  // One transient DB blip must not blank a page for the whole refresh interval.
  it('writes nothing when a forced reload fails, leaving the old value served', async () => {
    await expect(
      cachedFetch('k', 60, () => Promise.reject(new Error('DB down')), { force: true })
    ).rejects.toThrow('DB down');
    expect(cacheSet).not.toHaveBeenCalled();
  });

  // Refresh and miss share a lock key, so an entry expiring mid-refresh joins the
  // query in flight. ttlMs 0 makes the early-refresh roll certain.
  it('lets a miss join an in-flight background refresh instead of re-querying', async () => {
    let release: (value: { n: number }) => void = () => undefined;
    const loader = vi.fn(() => new Promise<{ n: number }>((resolve) => (release = resolve)));

    cacheGetWithTtl.mockResolvedValue({ value: { n: 1 }, ttlMs: 0 });
    expect(await cachedFetch('k', 60, loader, { lock: true })).toEqual({ n: 1 });
    expect(loader).toHaveBeenCalledTimes(1);

    cacheGetWithTtl.mockResolvedValue(miss);
    const joined = cachedFetch('k', 60, loader, { lock: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    release({ n: 2 });

    expect(await joined).toEqual({ n: 2 });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cacheSet).toHaveBeenCalledTimes(1);
  });

  it('normalizes the fetched value to its cached shape', async () => {
    const date = new Date('2026-02-24T19:15:18.000Z');

    const result = await cachedFetch<{ date: string }>('k', 60, () =>
      Promise.resolve({ date } as unknown as { date: string })
    );

    expect(result.date).toBe('2026-02-24T19:15:18.000Z');
    expect(cacheSet).toHaveBeenCalledWith('k', { date: '2026-02-24T19:15:18.000Z' }, 60);
  });
});

describe('normalizeToCachedShape', () => {
  it('converts Date values to the ISO strings the cache round trip produces', () => {
    const row = { date: new Date('2026-02-24T19:15:18.000Z'), name: 'a', rank: 1 };

    expect(normalizeToCachedShape(row)).toEqual({
      date: '2026-02-24T19:15:18.000Z',
      name: 'a',
      rank: 1,
    });
  });

  it('passes null and undefined through untouched', () => {
    expect(normalizeToCachedShape(null)).toBeNull();
    expect(normalizeToCachedShape(undefined)).toBeUndefined();
  });
});
