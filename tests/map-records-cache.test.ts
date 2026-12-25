import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const cacheSet = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('../lib/valkey-cache', () => ({
  cacheGetWithTtl: () => Promise.resolve({ value: null, ttlMs: -2 }),
  cacheSet: (...args: unknown[]) => cacheSet(...args),
  cacheGet: vi.fn(),
}));
vi.mock('../lib/valkey', () => ({ default: {}, waitForCacheReady: () => Promise.resolve(true) }));
vi.mock('../lib/db', () => ({ default: { query: (...args: unknown[]) => query(...args) } }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { getStageRecordsFromCache, getLeaderboardRecordsFromCache, getBonusRecordsFromCache, recordsOrderBy } =
  await import('../lib/map-records-cache');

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

describe('recordsOrderBy', () => {
  it('reverses the whole leaderboard for rank descending', () => {
    expect(recordsOrderBy('runtimepro', { sort: 'rank', dir: 'desc' })).toBe('`rank` DESC');
  });

  // Runs without speed data (-1) would otherwise fill the first pages of a descending sort.
  it('puts runs with no speed data last in both directions', () => {
    expect(recordsOrderBy('runtime', { sort: 'speed', dir: 'asc' })).toBe('startspeed = -1, startspeed ASC, `rank`');
    expect(recordsOrderBy('runtime', { sort: 'speed', dir: 'desc' })).toBe('startspeed = -1, startspeed DESC, `rank`');
  });

  // The column's first click shows the newest runs, as the browser sort did.
  it('reads date ascending as newest first', () => {
    expect(recordsOrderBy('runtimepro', { sort: 'date', dir: 'asc' })).toBe('date DESC, `rank`');
    expect(recordsOrderBy('runtimepro', { sort: 'date', dir: 'desc' })).toBe('date ASC, `rank`');
  });

  it('orders the WR gap by the time column it is derived from', () => {
    expect(recordsOrderBy('runtime', { sort: 'wrDiff', dir: 'desc' })).toBe('runtime DESC, `rank`');
  });
});

describe('sorted leaderboard pages', () => {
  beforeEach(() => {
    query.mockResolvedValue([[]]);
  });

  // The rank is the run's place on the whole leaderboard, so it must be numbered before the page is sorted.
  it('ranks the whole map before applying the display order', async () => {
    await getLeaderboardRecordsFromCache('surf_test', 2, 20, 50, { sort: 'date', dir: 'asc' });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/ROW_NUMBER\(\) OVER \(ORDER BY runtimepro ASC, date ASC, steamid ASC\)[\s\S]+ORDER BY date DESC, `rank`\s+LIMIT/);
    expect(params).toEqual([50, 'surf_test', 20, 20]);
  });

  it('keeps the rank-ascending key and gives every other order its own', async () => {
    await getLeaderboardRecordsFromCache('surf_test', 1, 20, 50);
    await getLeaderboardRecordsFromCache('surf_test', 1, 20, 50, { sort: 'speed', dir: 'desc' });
    await getBonusRecordsFromCache('surf_test', 2, 1, 20, { sort: 'player', dir: 'asc' });

    expect(cacheSet.mock.calls.map(([key]) => key)).toEqual([
      'surfstats:map:surf_test:leaderboard:1:20',
      'surfstats:map:surf_test:leaderboard:1:20:speed:desc',
      'surfstats:map:surf_test:bonuses:2:1:20:player:asc',
    ]);
  });
});
