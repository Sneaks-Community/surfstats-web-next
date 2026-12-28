import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getBonusRecordsFromCache = vi.fn();
const searchBonusRecordsFromCache = vi.fn();
const getBonusGroupsByMapFromCache = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('../lib/map-records-cache', () => ({
  getBonusRecordsFromCache: (...args: unknown[]) => getBonusRecordsFromCache(...args),
  searchBonusRecordsFromCache: (...args: unknown[]) => searchBonusRecordsFromCache(...args),
  getRecordCountsFromCache: () => Promise.resolve({ counts: { bonusesTotal: 250 } }),
}));
vi.mock('../lib/registry-cache', () => ({
  getBonusGroupsByMapFromCache: (...args: unknown[]) => getBonusGroupsByMapFromCache(...args),
}));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { GET } = await import('../app/api/maps/[mapname]/bonuses/route');

const call = (qs: string) => GET(
  new NextRequest(`http://localhost/api/maps/surf_test/bonuses?${qs}`),
  { params: Promise.resolve({ mapname: 'surf_test' }) }
);

beforeEach(() => {
  vi.clearAllMocks();
  getBonusRecordsFromCache.mockResolvedValue({ bonuses: [], pagination: {} });
  getBonusGroupsByMapFromCache.mockResolvedValue([1]);
});

describe('bonus records route', () => {
  // 250 records / 20 per page = 13 pages, so an absurd page must not mint a
  // key (and an OFFSET) beyond the real end of the leaderboard.
  it('clamps page to the real page count', async () => {
    await call('bonus=1&page=10000');

    expect(getBonusRecordsFromCache).toHaveBeenCalledWith('surf_test', 1, 13, 20, { sort: 'rank', dir: 'asc' });
  });

  it('leaves a real page alone', async () => {
    await call('bonus=1&page=3');

    expect(getBonusRecordsFromCache).toHaveBeenCalledWith('surf_test', 1, 3, 20, { sort: 'rank', dir: 'asc' });
  });

  it('serves 20 rows whatever page size the caller asks for', async () => {
    await call('bonus=1&page=1&pageSize=100');
    await call('bonus=1&page=1');

    expect(getBonusRecordsFromCache.mock.calls.map((args) => args[3])).toEqual([20, 20]);
  });

  it('passes a validated sort through', async () => {
    await call('bonus=1&page=2&sort=speed&dir=desc');

    expect(getBonusRecordsFromCache).toHaveBeenCalledWith('surf_test', 1, 2, 20, { sort: 'speed', dir: 'desc' });
  });

  // Refused before any lookup, so a bad value never reaches a query or a cache key.
  it('rejects an unknown sort with a 400', async () => {
    const res = await call('bonus=1&sort=startspeed');

    expect(res.status).toBe(400);
    expect(getBonusGroupsByMapFromCache).not.toHaveBeenCalled();
  });

  // The client counts the raw `ab'` as three characters; it must not get a 400.
  it('answers a query that sanitizes too short with no results', async () => {
    const res = await call(`bonus=1&q=${encodeURIComponent("ab'")}`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ records: [], total: 0 });
    expect(searchBonusRecordsFromCache).not.toHaveBeenCalled();
  });

  // The existence lookup is the route's first DB read, so an outage there must still answer JSON.
  it('answers a database outage in the bonus lookup with an uncached JSON 503', async () => {
    getBonusGroupsByMapFromCache.mockRejectedValueOnce(Object.assign(new Error('connect ECONNREFUSED'), { fatal: true }));

    const res = await call('bonus=1');

    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'Service temporarily unavailable' });
  });
});
