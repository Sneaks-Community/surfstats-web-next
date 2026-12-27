import { beforeEach, describe, expect, it, vi } from 'vitest';

const cachedFetch = vi.fn();
const cacheSetMany = vi.fn();
const query = vi.fn();
const playerCount = vi.fn(() => Promise.resolve(25));

// 10 min interval: warmed pages get 30 min, distinct from the 5 min on-demand TTL.
process.env.PLAYERS_LIST_WARM_PAGES = '2';
process.env.PLAYERS_LIST_WARM_INTERVAL_MS = '600000';

vi.mock('../lib/cached-fetch', () => ({
  cachedFetch: (key: string, ttl: unknown, load: () => unknown) => cachedFetch(key, ttl, load),
}));
vi.mock('../lib/valkey-cache', () => ({
  cacheSetMany: (entries: unknown, ttl: number) => cacheSetMany(entries, ttl),
}));
vi.mock('../lib/db', () => ({ default: { query: (...args: unknown[]) => query(...args) } }));
vi.mock('../lib/registry-cache', () => ({ getPlayerCountFromCache: () => playerCount() }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { getPlayersFromCache, warmPlayersListCache, getPlayerNameFromCache } = await import('../lib/player-cache');
const { ITEMS_PER_PAGE } = await import('../lib/utils');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('players-list TTLs', () => {
  it('gives warmed pages 3x the refresh interval and every other page the on-demand TTL', async () => {
    await getPlayersFromCache(2, '' as never);
    await getPlayersFromCache(3, '' as never);
    await getPlayersFromCache(1, 'surf' as never);

    expect(cachedFetch.mock.calls.map(([key, ttl]) => [key, ttl])).toEqual([
      ['surfstats:players:list:2:', 1800],
      ['surfstats:players:list:3:', 300],
      ['surfstats:players:list:1:surf', 300],
    ]);
  });

  it('warms the leading pages in one batch with the warmed TTL', async () => {
    const rows = Array.from({ length: ITEMS_PER_PAGE + 5 }, (_, i) => ({ steamid: `s${i}`, points: 100 - i }));
    query.mockResolvedValue([rows]);

    await warmPlayersListCache(2);

    expect(cacheSetMany).toHaveBeenCalledTimes(1);
    const [entries, ttl] = cacheSetMany.mock.calls[0] as [Array<{ key: string; value: { players: unknown[] } }>, number];
    expect(entries.map(({ key, value }) => [key, value.players.length])).toEqual([
      ['surfstats:players:list:1:', ITEMS_PER_PAGE],
      ['surfstats:players:list:2:', 5],
    ]);
    expect(ttl).toBe(1800);
  });
});

describe('players-list queries', () => {
  // Runs the loader cachedFetch was given, so the test sees the SQL a cache miss would run.
  async function load(page: number, search: string) {
    cachedFetch.mockImplementationOnce((_key: string, _ttl: number, fn: () => unknown) => fn());
    return getPlayersFromCache(page, search as never);
  }
  const SCAN = 'LIMIT 18446744073709551615';

  it('pages the plain list in one query, with the total from the cached player count', async () => {
    query.mockResolvedValueOnce([[{ steamid: 's1', rank: 1 }]]);

    expect(await load(1, '')).toEqual({ players: [{ steamid: 's1', rank: 1 }], total: 25, totalPages: 2 });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([ITEMS_PER_PAGE, 0]);
  });

  it('skips the page query when the count leaves nothing to show', async () => {
    query.mockResolvedValueOnce([[{ total: 0 }]]);

    expect(await load(1, 'zzqq')).toEqual({ players: [], total: 0, totalPages: 0 });
    expect(query).toHaveBeenCalledTimes(1);
  });

  // Walking the points index for 140 of 191 matches among 359,732 players would read ~263k entries.
  it('scans only the matches when they are too sparse to walk the index for', async () => {
    playerCount.mockResolvedValueOnce(359732);
    query.mockResolvedValueOnce([[{ total: 191 }]]).mockResolvedValueOnce([[]]);

    await load(7, 'surf');
    expect(query.mock.calls[1][0]).toContain(SCAN);
    expect(query.mock.calls[1][1]).toEqual(['%surf%', '%surf%', ITEMS_PER_PAGE, 6 * ITEMS_PER_PAGE]);
  });

  it('walks the index when matches are dense', async () => {
    playerCount.mockResolvedValueOnce(359732);
    query.mockResolvedValueOnce([[{ total: 22858 }]]).mockResolvedValueOnce([[]]);

    await load(1, 'x');
    expect(query.mock.calls[1][0]).not.toContain(SCAN);
  });
});

// A profile opened before the player first joined would otherwise be titled "Player Not Found" for a day.
describe('getPlayerNameFromCache', () => {
  it('keeps a miss for 5 minutes and a found name for 24 hours', async () => {
    await getPlayerNameFromCache('STEAM_1:0:1');

    const ttl = cachedFetch.mock.calls[0][1] as (value: { name: string }) => number;
    expect(ttl({ name: '' })).toBe(300);
    expect(ttl({ name: 'Ace' })).toBe(86_400);
  });
});
