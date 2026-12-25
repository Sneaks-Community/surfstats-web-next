import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/valkey-cache', () => ({
  cacheGetWithTtl: () => Promise.resolve({ value: null, ttlMs: -2 }),
  cacheSet: vi.fn(),
  cacheGet: vi.fn(),
}));
vi.mock('../lib/valkey', () => ({
  default: {},
  waitForCacheReady: () => Promise.resolve(true),
}));
vi.mock('../lib/db', () => ({ default: { query: vi.fn() } }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { sortCountries, getPlayerOrderByClause } = await import('../lib/country-cache');
type CountryRank = Parameters<typeof sortCountries>[0][number];

/** Ranks are by points, so DE and FR share rank 2 the way the loader assigns them. */
const RANKING = [
  { country: 'US', country_code: 'US', total_points: 300, player_count: 10, rank: 1 },
  { country: 'DE', country_code: 'DE', total_points: 200, player_count: 40, rank: 2 },
  { country: 'FR', country_code: 'FR', total_points: 200, player_count: 5, rank: 2 },
  { country: 'AU', country_code: 'AU', total_points: 100, player_count: 20, rank: 4 },
] as unknown as CountryRank[];

const codes = (rows: CountryRank[]) => rows.map((r) => r.country_code);

// Pure sorts of the one cached array, not four cache keys each re-running `GROUP BY country`.
describe('sortCountries', () => {
  it('sorts by points, players, country and rank', () => {
    expect(codes(sortCountries(RANKING, 'points', 'desc'))).toEqual(['US', 'DE', 'FR', 'AU']);
    expect(codes(sortCountries(RANKING, 'players', 'desc'))).toEqual(['DE', 'AU', 'US', 'FR']);
    expect(codes(sortCountries(RANKING, 'country', 'asc'))).toEqual(['AU', 'FR', 'DE', 'US']);
    expect(codes(sortCountries(RANKING, 'rank', 'asc'))).toEqual(['US', 'DE', 'FR', 'AU']);
  });

  it('reverses on the opposite order', () => {
    expect(codes(sortCountries(RANKING, 'players', 'asc'))).toEqual(['FR', 'US', 'AU', 'DE']);
    expect(codes(sortCountries(RANKING, 'country', 'desc'))).toEqual(['US', 'DE', 'FR', 'AU']);
  });

  // The column shows the name CountryBadge renders, so the sort must follow it.
  it('sorts by the rendered country name, not the ISO code', () => {
    const rows = [
      { country: 'SE', country_code: 'SE', total_points: 2, player_count: 1, rank: 1 },
      { country: 'SK', country_code: 'SK', total_points: 1, player_count: 1, rank: 2 },
    ] as unknown as CountryRank[];

    expect(codes(sortCountries(rows, 'country', 'asc'))).toEqual(['SK', 'SE']);
  });

  // Callers joining one in-flight fetch share this array; mutating it would reorder theirs too.
  it('does not mutate the cached array', () => {
    const before = codes(RANKING);
    sortCountries(RANKING, 'players', 'asc');

    expect(codes(RANKING)).toEqual(before);
  });

  // Ranks are assigned by points before caching, so a tie keeps its shared rank under any sort.
  it('keeps the points-derived rank when sorting by something else', () => {
    expect(sortCountries(RANKING, 'players', 'desc').map((r) => r.rank)).toEqual([2, 4, 1, 2]);
  });
});

describe('getPlayerOrderByClause', () => {
  it('puts never-seen players last in both directions', () => {
    expect(getPlayerOrderByClause('lastseen', 'asc')).toBe('lastseen IS NULL, lastseen ASC, steamid DESC');
    expect(getPlayerOrderByClause('lastseen', 'desc')).toBe('lastseen IS NULL, lastseen DESC, steamid DESC');
  });

  // Without a unique last key, tied rows can swap between page queries and repeat or vanish.
  it('ends every sort with steamid', () => {
    for (const sort of ['rank', 'player', 'points', 'maps'] as const) {
      expect(getPlayerOrderByClause(sort, 'asc')).toMatch(/, steamid DESC$/);
    }
  });
});
