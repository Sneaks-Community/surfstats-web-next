import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const setEx = vi.fn();
const mGet = vi.fn();
const exec = vi.fn();

vi.mock('../lib/valkey', () => {
  const multi = { get: () => multi, pTTL: () => multi, setEx: () => multi, exec: () => exec() };
  return {
    default: {
      get: (key: string) => get(key),
      setEx: (key: string, ttl: number, value: string) => setEx(key, ttl, value),
      mGet: (keys: string[]) => mGet(keys),
      multi: () => multi,
    },
  };
});
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { default: logger } = await import('../lib/logger');

// The throttle state lives on globalThis, so each case clears it and loads a fresh module.
async function load() {
  vi.resetModules();
  delete (globalThis as { __surfstatsCacheFailures?: unknown }).__surfstatsCacheFailures;
  return import('../lib/valkey-cache');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// A connected-but-failing cache (OOM, READONLY after failover) leaves every
// miss uncached; without a log there is no signal at all.
describe('cache failure logging', () => {
  it('warns once per failure kind per minute and counts the rest', async () => {
    const { cacheGet } = await load();
    get.mockRejectedValue(new Error("OOM command not allowed when used memory > 'maxmemory'."));

    for (let i = 0; i < 5; i++) expect(await cacheGet('k')).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(logger.warn).mock.calls[0][0]).toMatch(/\[Cache\] GET failed: OOM/);

    vi.advanceTimersByTime(60_000);
    await cacheGet('k');
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(vi.mocked(logger.warn).mock.calls[1][0]).toMatch(/\+4 more in the last 60s/);
  });

  // Next loads lib modules once per bundle; a throttle per copy logged each failure once per copy.
  it('shares one throttle across module copies', async () => {
    const first = await load();
    vi.resetModules();
    const second = await import('../lib/valkey-cache');
    get.mockRejectedValue(new Error("OOM command not allowed when used memory > 'maxmemory'."));

    await first.cacheGet('k');
    await second.cacheGet('k');
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('does not let one kind suppress another', async () => {
    const { cacheGet, cacheSet } = await load();
    get.mockRejectedValue(new Error('READONLY You cannot write against a read only replica.'));
    setEx.mockRejectedValue(new Error("OOM command not allowed when used memory > 'maxmemory'."));

    await cacheGet('k');
    await cacheSet('k', { a: 1 }, 60);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('still resolves to a miss for every key when the cache is down', async () => {
    const { cacheGetMany } = await load();
    mGet.mockRejectedValue(new Error('SocketClosedUnexpectedlyError'));

    expect(await cacheGetMany(['a', 'b'])).toEqual([null, null]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe('cacheGetWithTtl', () => {
  // cachedFetch fails closed on `failed`, so a miss must never carry it.
  it('marks a failed command as failed, and a miss as a plain miss', async () => {
    const { cacheGetWithTtl } = await load();
    exec.mockRejectedValueOnce(new Error('LOADING Valkey is loading the dataset in memory'));
    expect(await cacheGetWithTtl('k')).toEqual({ value: null, ttlMs: -2, failed: true });

    exec.mockResolvedValueOnce([null, -2]);
    expect(await cacheGetWithTtl('k')).toEqual({ value: null, ttlMs: -2 });

    exec.mockResolvedValueOnce(['{"n":1}', 5000]);
    expect(await cacheGetWithTtl('k')).toEqual({ value: { n: 1 }, ttlMs: 5000 });
  });

  // Failing closed on it would block the key until its TTL instead of overwriting it.
  it('reads an unparseable value as a miss, not a failure', async () => {
    const { cacheGetWithTtl } = await load();
    exec.mockResolvedValueOnce(['{"n":', 5000]);
    expect(await cacheGetWithTtl('k')).toEqual({ value: null, ttlMs: -2 });
  });
});

describe('failed writes', () => {
  // The caller already has its value; a refused write must not turn into a failed request.
  it('resolve without throwing, for one key and for a batch', async () => {
    const { cacheSet, cacheSetMany } = await load();
    setEx.mockRejectedValue(new Error("OOM command not allowed when used memory > 'maxmemory'."));
    exec.mockRejectedValue(new Error('READONLY You cannot write against a read only replica.'));

    await expect(cacheSet('k', { a: 1 }, 60)).resolves.toBeUndefined();
    await expect(cacheSetMany([{ key: 'k', value: 1 }], 60)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
