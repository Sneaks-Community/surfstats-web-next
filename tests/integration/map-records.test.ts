import { afterAll, describe, expect, it } from 'vitest';
import { BONUS_RUNS, MAP, MAP_RUNS, OTHER_MAP_RUNS, STAGE_RUNS, steamid, type Run } from './fixtures';

const records = await import('../../lib/map-records-cache');
const { getAllMapMetadataFromCache } = await import('../../lib/map-cache');
const { getBonusGroupsByMapFromCache, getStagesByMapFromCache } = await import('../../lib/registry-cache');
const { getPlayerOverviewFromCache } = await import('../../lib/player-profile-cache');
const { default: pool } = await import('../../lib/db');

afterAll(() => pool.end());

// The rank rule every leaderboard shares: time, then the earlier run, then steamid.
const rankOrder = <T extends Pick<Run, 'time' | 'date' | 'steamid'>>(runs: T[]): T[] =>
  [...runs].sort((a, b) => a.time - b.time || a.date.localeCompare(b.date) || a.steamid.localeCompare(b.steamid));

describe('map leaderboard', () => {
  const expected = rankOrder(MAP_RUNS);

  it('ranks tied times by the earlier run, then steamid, across pages', async () => {
    const pages = await Promise.all([1, 2, 3, 4].map((page) => records.getLeaderboardRecordsFromCache(MAP, page, 10)));
    const rows = pages.flatMap((p) => p.records);

    expect(rows.map((r) => r.steamid)).toEqual(expected.map((r) => r.steamid));
    expect(rows.map((r) => r.rank)).toEqual(expected.map((_, i) => i + 1));
    expect(pages[0].wr_time).toBe(expected[0].time);
  });

  // Ties keep rank order in both directions, so no sort can repeat or drop a row between pages.
  it.each([
    ['time', 'desc'], ['player', 'asc'], ['player', 'desc'], ['speed', 'desc'], ['speed', 'asc'],
    ['date', 'asc'], ['date', 'desc'], ['rank', 'desc'],
  ] as const)('pages sorted by %s %s with every run once and global ranks', async (sort, dir) => {
    const pages = await Promise.all([1, 2, 3, 4].map((page) =>
      records.getLeaderboardRecordsFromCache(MAP, page, 10, null, { sort, dir })));
    const rows = pages.flatMap((p) => p.records);

    expect(rows).toHaveLength(MAP_RUNS.length);
    expect(new Set(rows.map((r) => r.steamid)).size).toBe(MAP_RUNS.length);
    const rankBySteamid = new Map(expected.map((r, i) => [r.steamid, i + 1]));
    for (const row of rows) expect(row.rank).toBe(rankBySteamid.get(row.steamid));
    if (sort === 'speed') {
      // No speed data (-1) sorts last either way.
      const firstMissing = rows.findIndex((r) => r.startspeed === -1);
      expect(rows.slice(firstMissing).every((r) => r.startspeed === -1)).toBe(true);
    }
  });

  it('counts runs per board and filters by map', async () => {
    const { counts, wr_time } = await records.getRecordCountsAndWRFromCache(MAP);
    expect(counts).toEqual({ leaderboardTotal: MAP_RUNS.length, bonusesTotal: BONUS_RUNS.length, stagesTotal: STAGE_RUNS.length });
    expect(wr_time).toBe(expected[0].time);
    expect((await records.getLeaderboardRecordsFromCache('surf_other', 1, 10)).records).toHaveLength(OTHER_MAP_RUNS.length);
  });

  it('searches every run, keeping global ranks', async () => {
    const { records: found } = await records.searchLeaderboardRecordsFromCache(MAP, 'surfer');
    const matches = expected.map((r, i) => ({ ...r, rank: i + 1 })).filter((r) => r.name?.includes('surfer'));

    expect(found.map((r) => [r.steamid, r.rank])).toEqual(matches.map((r) => [r.steamid, r.rank]));
  });
});

describe('bonus leaderboards', () => {
  it('shows only the chosen bonus, ranked from 1 with its own record time', async () => {
    const bonus2 = rankOrder(BONUS_RUNS.filter((r) => r.zonegroup === 2));
    const { bonuses, pagination } = await records.getBonusRecordsFromCache(MAP, 2, 1, 10);

    expect(bonuses.map((r) => r.steamid)).toEqual(bonus2.map((r) => r.steamid));
    expect(bonuses.map((r) => r.rank)).toEqual(bonus2.map((_, i) => i + 1));
    expect(new Set(bonuses.map((r) => r.wr_time))).toEqual(new Set([bonus2[0].time]));
    expect(pagination.total).toBe(bonus2.length);
  });

  it('lists the bonus groups a map has', async () => {
    expect(await getBonusGroupsByMapFromCache(MAP)).toEqual([1, 2]);
  });

  it('searches within one bonus', async () => {
    const { records: found } = await records.searchBonusRecordsFromCache(MAP, 1, 'surfer');
    expect(found.every((r) => r.zonegroup === 1 && r.name?.includes('surfer'))).toBe(true);
    expect(found.length).toBeGreaterThan(0);
  });
});

describe('stage leaderboards', () => {
  it('ranks a stage and keeps a run whose player has no rank row', async () => {
    const stage1 = rankOrder(STAGE_RUNS.filter((r) => r.stage === 1));
    const { stages } = await records.getStageRecordsFromCache(MAP, 1, 1, 10);

    expect(stages.map((r) => r.steamid)).toEqual(stage1.map((r) => r.steamid));
    expect(stages.find((r) => r.steamid === 'STEAM_1:0:99999')?.name).toBeNull();
    expect(await getStagesByMapFromCache(MAP)).toEqual([1, 2]);
  });
});

describe('maps list metadata', () => {
  it('lists played maps only, with the earliest tied run as record holder', async () => {
    const metadata = await getAllMapMetadataFromCache();
    const fixture = metadata.get(MAP);

    expect([...metadata.keys()].sort()).toEqual(['surf_fixture', 'surf_other']);
    expect(fixture).toMatchObject({ tier: 3, completions: MAP_RUNS.length, bonuses: 2, wr_time: rankOrder(MAP_RUNS)[0].time });
    expect(fixture?.wr_holder_steamid).toBe(rankOrder(MAP_RUNS)[0].steamid);
    expect(fixture?.wr_date).toBe(new Date(rankOrder(MAP_RUNS)[0].date).toISOString());
    expect(metadata.get('surf_other')?.wr_holder_steamid).toBe(rankOrder(OTHER_MAP_RUNS)[0].steamid);
    expect(rankOrder(OTHER_MAP_RUNS)[0].steamid).toBe('STEAM_1:1:10001');
  });
});

describe('player top 10s', () => {
  // Players 9-11 tie on time and date across 10th place on MAP, so only player 10 makes it.
  it('counts the maps where each player ranks 10th or better', async () => {
    const expected = new Map<string, number>();
    for (const runs of [MAP_RUNS, OTHER_MAP_RUNS]) {
      for (const { steamid: id } of rankOrder(runs).slice(0, 10)) expected.set(id, (expected.get(id) ?? 0) + 1);
    }
    expect(expected.has(steamid(10)) && !expected.has(steamid(9))).toBe(true);

    for (const id of new Set(MAP_RUNS.map((r) => r.steamid))) {
      const overview = await getPlayerOverviewFromCache(id, { force: true });
      expect(overview?.top10, id).toBe(expected.get(id) ?? 0);
    }
  });
});
