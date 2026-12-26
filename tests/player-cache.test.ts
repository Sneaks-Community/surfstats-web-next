import { beforeEach, describe, expect, it, vi } from 'vitest';

const cachedFetch = vi.fn();
const cacheSetMany = vi.fn();
const query = vi.fn();

// 10 min interval: warmed pages get 30 min, distinct from the 15 min on-demand TTL.
process.env.PLAYERS_LIST_WARM_PAGES = '2';
process.env.PLAYERS_LIST_WARM_INTERVAL_MS = '600000';

vi.mock('../lib/cached-fetch', () => ({
  cachedFetch: (key: string, ttl: number) => cachedFetch(key, ttl),
}));
vi.mock('../lib/valkey-cache', () => ({
  cacheSetMany: (entries: unknown, ttl: number) => cacheSetMany(entries, ttl),
}));
vi.mock('../lib/db', () => ({ default: { query: (...args: unknown[]) => query(...args) } }));
vi.mock('../lib/registry-cache', () => ({ getPlayerCountFromCache: () => Promise.resolve(25) }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { getPlayersFromCache, warmPlayersListCache } = await import('../lib/player-cache');
const { ITEMS_PER_PAGE } = await import('../lib/utils');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('players-list TTLs', () => {
  it('gives warmed pages 3x the refresh interval and every other page the on-demand TTL', async () => {
    await getPlayersFromCache(2, '' as never);
    await getPlayersFromCache(3, '' as never);
    await getPlayersFromCache(1, 'surf' as never);

    expect(cachedFetch.mock.calls).toEqual([
      ['surfstats:players:list:2:', 1800],
      ['surfstats:players:list:3:', 900],
      ['surfstats:players:list:1:surf', 900],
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
