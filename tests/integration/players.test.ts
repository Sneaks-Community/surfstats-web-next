import { afterAll, describe, expect, it, vi } from 'vitest';
import { PLAYERS } from './fixtures';
import { cacheSetMany } from '../../lib/valkey-cache';

const { getPlayersFromCache, warmPlayersListCache, searchPlayersFromCache } = await import('../../lib/player-cache');
const { getCountryPlayers, getCountryPlayerCount } = await import('../../lib/country-cache');
const { ITEMS_PER_PAGE } = await import('../../lib/utils');
const { getDashboardStatsFromCache } = await import('../../lib/dashboard-cache');
const { default: pool } = await import('../../lib/db');

afterAll(() => pool.end());

const ranked = PLAYERS.filter((p) => p.points > 0);
const byListOrder = [...ranked].sort((a, b) => b.points - a.points || (a.steamid < b.steamid ? 1 : -1));
const rankOf = (points: number, among = ranked) => 1 + among.filter((p) => p.points > points).length;

async function allPages<T>(fetchPage: (page: number) => Promise<{ players: T[]; totalPages: number }>): Promise<T[]> {
  const first = await fetchPage(1);
  const rest = await Promise.all(Array.from({ length: first.totalPages - 1 }, (_, i) => fetchPage(i + 2)));
  return [first, ...rest].flatMap((page) => page.players);
}

describe('players list', () => {
  it('lists every ranked player once, by points then steamid, with ties sharing a rank', async () => {
    const rows = await allPages((page) => getPlayersFromCache(page, '' as never));

    expect(rows.map((r) => r.steamid)).toEqual(byListOrder.map((p) => p.steamid));
    for (const row of rows) {
      expect(row.rank).toBe(rankOf(row.points));
    }
  });

  // Six players share 4100 points across the page 1/2 boundary.
  it('keeps the tie that straddles a page boundary on one rank, without repeats', async () => {
    const [one, two] = await Promise.all([getPlayersFromCache(1, '' as never), getPlayersFromCache(2, '' as never)]);
    const tied = [...one.players, ...two.players].filter((p) => p.points === 4100);

    expect(tied).toHaveLength(6);
    expect(new Set(tied.map((p) => p.rank))).toEqual(new Set([rankOf(4100)]));
    expect(one.total).toBe(ranked.length);
    expect(one.totalPages).toBe(Math.ceil(ranked.length / ITEMS_PER_PAGE));
  });

  it('returns a short last page and an empty one past the end', async () => {
    const last = Math.ceil(ranked.length / ITEMS_PER_PAGE);
    expect((await getPlayersFromCache(last, '' as never)).players).toHaveLength(ranked.length % ITEMS_PER_PAGE || ITEMS_PER_PAGE);
    expect((await getPlayersFromCache(last + 1, '' as never)).players).toEqual([]);
  });

  // The background warmer ranks in JS; a page must not change when the warmer refreshes it.
  it('warms the same pages a cache miss would build', async () => {
    await warmPlayersListCache(2);
    const { calls } = vi.mocked(cacheSetMany).mock;
    const [warmed] = calls[calls.length - 1];

    for (const [i, entry] of warmed.entries()) {
      // Valkey stores JSON, so compare the shape a cache read returns.
      expect(JSON.parse(JSON.stringify(entry.value))).toEqual(await getPlayersFromCache(i + 1, '' as never));
    }
  });
});

describe('players list search', () => {
  it('pages the matches with their global ranks, and counts them', async () => {
    const matches = byListOrder.filter((p) => p.name?.includes('surfer'));
    const result = await getPlayersFromCache(1, 'surfer' as never);

    expect(result.total).toBe(matches.length);
    expect(result.players.map((p) => p.steamid)).toEqual(matches.map((p) => p.steamid));
    expect(result.players.map((p) => p.rank)).toEqual(matches.map((p) => rankOf(p.points)));
  });

  it('matches on steamid as well as name, and finds a player with no name', async () => {
    const [nameless] = ranked.filter((p) => p.name === null);
    const result = await getPlayersFromCache(1, nameless.steamid.slice(-5) as never);
    expect(result.players.map((p) => p.steamid)).toEqual([nameless.steamid]);
  });

  it('matches names in any script, ignoring case', async () => {
    const [player] = ranked.filter((p) => p.name === 'им Cinder 小明');
    for (const term of ['им c', 'ИМ C', '小明', 'cinder 小']) {
      expect((await getPlayersFromCache(1, term as never)).players.map((p) => p.steamid)).toEqual([player.steamid]);
      expect((await searchPlayersFromCache(term as never)).map((p) => p.steamid)).toEqual([player.steamid]);
    }
  });

  it('returns no rows and a zero total for no matches', async () => {
    expect(await getPlayersFromCache(1, 'zzqqxx' as never)).toEqual({ players: [], total: 0, totalPages: 0 });
  });

  it('answers a page past the last match with the last matches', async () => {
    expect(await getPlayersFromCache(5, 'surfer' as never)).toEqual(await getPlayersFromCache(1, 'surfer' as never));

    const matches = byListOrder.filter((p) => p.name?.includes('player'));
    const { players, totalPages } = await getPlayersFromCache(99, 'player' as never);
    expect(totalPages).toBeGreaterThan(1);
    expect(players.map((p) => p.steamid)).toEqual(matches.slice((totalPages - 1) * ITEMS_PER_PAGE).map((p) => p.steamid));
  });

  it('feeds the search dropdown the top matches by points', async () => {
    const results = await searchPlayersFromCache('surfer' as never);
    const expected = byListOrder.filter((p) => p.name?.includes('surfer'));
    expect(results.map((r) => r.steamid)).toEqual(expected.slice(0, results.length).map((p) => p.steamid));
  });
});

describe('country players', () => {
  // GeoIP spells it both ways; the US code must match both.
  const us = ranked.filter((p) => p.country === 'United States' || p.country === 'The United States');

  it('matches every spelling of the country and ranks within it', async () => {
    expect(await getCountryPlayerCount('US')).toBe(us.length);
    const rows = await allPages((page) => getCountryPlayers('US', page, ITEMS_PER_PAGE, 'points', 'desc'));

    expect(rows.map((r) => r.steamid).sort()).toEqual(us.map((p) => p.steamid).sort());
    for (const row of rows) {
      expect(row.rank).toBe(rankOf(row.points, us));
    }
  });

  // Ties (points, finishedmaps pairs, equal dates) must break on steamid so pages never overlap.
  it.each([
    ['points', 'desc'], ['points', 'asc'], ['maps', 'desc'], ['maps', 'asc'],
    ['lastseen', 'desc'], ['lastseen', 'asc'], ['player', 'asc'], ['rank', 'asc'],
  ] as const)('pages by %s %s with every player once and stable ties', async (sort, order) => {
    // Dates arrive as strings or null after the cache's JSON round trip, whatever the row type says.
    const rows: Array<{ steamid: string; lastseen: unknown }> = await allPages((page) => getCountryPlayers('US', page, 5, sort, order));

    expect(rows).toHaveLength(us.length);
    expect(new Set(rows.map((r) => r.steamid)).size).toBe(us.length);
    if (sort === 'lastseen') {
      // Never-seen players come last in both directions.
      const firstNull = rows.findIndex((r) => r.lastseen === null);
      expect(firstNull).toBeGreaterThan(0);
      expect(rows.slice(firstNull).every((r) => r.lastseen === null)).toBe(true);
    }
  });
});

describe('dashboard stats', () => {
  it('reads the totals the game server keeps in ck_stats', async () => {
    expect(await getDashboardStatsFromCache()).toMatchObject({ playerCount: PLAYERS.length, playersMonth: 12 });
  });
});
