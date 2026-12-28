import { beforeEach, describe, expect, it, vi } from 'vitest';

const cacheSet = vi.fn();
const cacheSetMany = vi.fn();
const query = vi.fn();

vi.mock('../lib/valkey-cache', () => ({
  cacheGetWithTtl: () => Promise.resolve({ value: null, ttlMs: -2 }),
  cacheSet: (key: string, value: unknown, ttl: number) => cacheSet(key, value, ttl),
  cacheSetMany: (entries: unknown, ttl: number) => cacheSetMany(entries, ttl),
  cacheGet: vi.fn(),
}));
vi.mock('../lib/valkey', () => ({
  default: {},
  waitForCacheReady: () => Promise.resolve(true),
}));
vi.mock('../lib/db', () => ({ default: { query: (...args: unknown[]) => query(...args) } }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { getAllMapMetadataFromCache, getMapMetadataFromCache, findMapNameIgnoringCase, searchMaps, closestMaps } = await import(
  '../lib/map-cache'
);
const { validateSearchQuery } = await import('../lib/validators');

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue([[{ mapname: 'surf_test', tier: 3, completions: 1 }]]);
});

describe('getMapMetadataFromCache', () => {
  // Unsuffixed, a map called `metadata` would read back the full-blob key.
  it('namespaces the single-map key under the map', async () => {
    await getMapMetadataFromCache('surf_test');

    expect(cacheSet.mock.calls.map((call) => String(call[0]))).toContain(
      'surfstats:map:surf_test:metadata'
    );
  });

  it('rejects an invalid map name without reading the cache or the DB', async () => {
    expect(await getMapMetadataFromCache('../etc/passwd')).toBeNull();
    expect(cacheSet).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
});

describe('getAllMapMetadataFromCache', () => {
  // Otherwise a map page could lag the maps list by a whole per-map TTL.
  it("writes every map's own key from the same rows as the blob, with the blob's TTL", async () => {
    query.mockResolvedValue([[{ mapname: 'surf_a', tier: 1 }, { mapname: 'surf_b', tier: 5 }]]);

    await getAllMapMetadataFromCache({ force: true });

    const [entries, ttl] = cacheSetMany.mock.calls[0] as [Array<{ key: string; value: { tier: number } }>, number];
    expect(entries.map(({ key, value }) => [key, value.tier])).toEqual([
      ['surfstats:map:surf_a:metadata', 1],
      ['surfstats:map:surf_b:metadata', 5],
    ]);
    expect(cacheSet).toHaveBeenCalledWith('surfstats:map:metadata', expect.anything(), ttl);
  });

  // ck_maptier.mapper is nullable, and the /maps mapper filter calls toLowerCase() on it.
  it('turns a NULL mapper into an empty string', async () => {
    query.mockResolvedValue([[{ mapname: 'surf_a', tier: 1, mapper: null }, { mapname: 'surf_b', tier: 2, mapper: 'Ace' }]]);

    const all = await getAllMapMetadataFromCache({ force: true });

    expect(all.get('surf_a')?.mapper).toBe('');
    expect(all.get('surf_b')?.mapper).toBe('Ace');
  });
});

describe('findMapNameIgnoringCase', () => {
  it('returns the stored spelling, including mixed case, for a case-only mismatch', async () => {
    query.mockResolvedValue([[{ mapname: 'surf_beginner' }, { mapname: 'surf_kitsune2_GO' }]]);

    expect(await findMapNameIgnoringCase('SURF_BEGINNER')).toBe('surf_beginner');
    expect(await findMapNameIgnoringCase('surf_KITSUNE2_go')).toBe('surf_kitsune2_GO');
  });

  it('returns null for a name no map matches', async () => {
    expect(await findMapNameIgnoringCase('surf_nope')).toBeNull();
  });
});

describe('map name lookups', () => {
  const names = (maps: Array<{ mapname: string }>) => maps.map((m) => m.mapname);

  beforeEach(() => {
    query.mockResolvedValue([[
      { mapname: 'surf_banana', tier: 4, completions: 10 },
      { mapname: 'surf_beginner', tier: 1, completions: 900 },
      { mapname: 'surf_beginner2', tier: 2, completions: 950 },
      { mapname: 'surf_not_beginner', tier: 2, completions: 999 },
    ]]);
  });

  it('ranks an exact name, then prefixes, then the rest, most completed first', async () => {
    expect(names(await searchMaps(validateSearchQuery('surf_beginner'), 5))).toEqual(['surf_beginner', 'surf_beginner2']);
    expect(names(await searchMaps(validateSearchQuery('beginner'), 5))).toEqual(['surf_beginner', 'surf_beginner2', 'surf_not_beginner']);
    expect(names(await searchMaps(validateSearchQuery('surf_b'), 2))).toEqual(['surf_beginner2', 'surf_beginner']);
  });

  it('suggests near names for a typo, nearest first, and nothing for an unrelated name', async () => {
    expect(names(await closestMaps('surf_beginer', 5))).toEqual(['surf_beginner', 'surf_beginner2']);
    expect(await closestMaps('surf_zzzzzz', 5)).toEqual([]);
  });
});
