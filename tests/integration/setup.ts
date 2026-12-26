// The real database, without Valkey: cachedFetch runs its loader directly, so these tests see
// exactly what a cache miss would store.
import { vi } from 'vitest';
import type * as CachedFetch from '../../lib/cached-fetch';

vi.mock('../../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('../../lib/cached-fetch', async (importOriginal) => {
  const actual = await importOriginal<typeof CachedFetch>();
  return {
    ...actual,
    cachedFetch: async <T,>(_key: string, _ttl: number, load: () => Promise<T>) =>
      actual.normalizeToCachedShape(await load()),
  };
});
vi.mock('../../lib/valkey-cache', () => ({
  cacheGet: vi.fn(() => Promise.resolve(null)),
  cacheGetWithTtl: vi.fn(() => Promise.resolve({ value: null, ttlMs: -2 })),
  cacheGetMany: vi.fn((keys: string[]) => Promise.resolve(keys.map(() => null))),
  cacheSet: vi.fn(() => Promise.resolve()),
  cacheSetMany: vi.fn(() => Promise.resolve()),
}));
