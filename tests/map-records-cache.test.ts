import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('../lib/valkey-cache', () => ({
  cacheGetWithTtl: () => Promise.resolve({ value: null, ttlMs: -2 }),
  cacheSet: vi.fn(),
  cacheGet: vi.fn(),
}));
vi.mock('../lib/valkey', () => ({ default: {}, waitForCacheReady: () => Promise.resolve(true) }));
vi.mock('../lib/db', () => ({ default: { query: (...args: unknown[]) => query(...args) } }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { getStageRecordsFromCache } = await import('../lib/map-records-cache');

const run = (steamid: string, runtime: number) => ({ steamid, name: steamid, stage: 1, runtime, date: '', startspeed: 0 });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getStageRecordsFromCache', () => {
  // The query returns runs in earliest-run-wins order, so tied times still get distinct ranks,
  // matching the map leaderboard and the player profile.
  it('ranks runs by position, with the first run as the stage WR', async () => {
    query.mockResolvedValue([[run('a', 10), run('b', 10), run('c', 11)]]);

    const { stages, pagination } = await getStageRecordsFromCache('surf_test', 1, 1, 20);

    expect(stages.map((s) => [s.steamid, s.rank, s.wr_time])).toEqual([
      ['a', 1, 10],
      ['b', 2, 10],
      ['c', 3, 10],
    ]);
    expect(pagination.total).toBe(3);
  });

  it('reports no WR and no pages for a stage nobody has run', async () => {
    query.mockResolvedValue([[]]);

    const { stages, pagination } = await getStageRecordsFromCache('surf_test', 1, 1, 20);

    expect(stages).toEqual([]);
    expect(pagination).toMatchObject({ total: 0, totalPages: 0 });
  });
});
