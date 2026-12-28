import mysql from 'mysql2/promise';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAP, OTHER_MAP, seed, steamid } from './fixtures';
import { DATABASE, DB_HOST, DB_PORT, READONLY_USER, ROOT_PASSWORD } from './env';

// Real caching over an in-memory store, so a request can find older cached values beside new rows.
const store = new Map<string, string>();
vi.unmock('../../lib/cached-fetch');
vi.mock('../../lib/valkey', () => ({ default: {}, waitForCacheReady: () => Promise.resolve(true) }));
vi.mock('../../lib/valkey-cache', () => {
  const read = (key: string): unknown => JSON.parse(store.get(key) ?? 'null');
  return {
    cacheGet: (key: string) => Promise.resolve(read(key)),
    cacheGetWithTtl: (key: string) => Promise.resolve({ value: read(key), ttlMs: store.has(key) ? 1e9 : -2 }),
    cacheGetMany: (keys: string[]) => Promise.resolve(keys.map(read)),
    cacheSet: (key: string, value: unknown) => Promise.resolve(void store.set(key, JSON.stringify(value))),
    cacheSetMany: vi.fn(() => Promise.resolve()),
  };
});

// A separate database, because these tests change runs that other specs read.
const CHANGING_DATABASE = `${DATABASE}_changing`;
vi.stubEnv('MYSQL_DATABASE', CHANGING_DATABASE);

const { GET } = await import('../../app/api/maps/[mapname]/records/route');
const { GET: GET_STAGES } = await import('../../app/api/maps/[mapname]/stages/route');
const { getPlayerMapTimesFromCache, getPlayerWrPerformanceFromCache } = await import('../../lib/player-profile-cache');
const { default: pool } = await import('../../lib/db');

const root = await mysql.createConnection({
  host: DB_HOST, port: DB_PORT, user: 'root', password: ROOT_PASSWORD, allowPublicKeyRetrieval: true,
});

beforeEach(async () => {
  store.clear();
  await root.query(`DROP DATABASE IF EXISTS \`${CHANGING_DATABASE}\``);
  await root.query(`CREATE DATABASE \`${CHANGING_DATABASE}\` CHARACTER SET utf8mb4`);
  await root.query(`GRANT SELECT ON \`${CHANGING_DATABASE}\`.* TO '${READONLY_USER}'@'%'`);
  await root.changeUser({ database: CHANGING_DATABASE });
  await seed(root);
});

afterAll(async () => {
  await pool.end();
  await root.end();
});

interface Board {
  records: Array<{ steamid: string; rank: number; runtimepro: number; wr_time: number }>;
  wr_time: number | null;
}
const board = async (query: string, mapname = MAP): Promise<Board> => {
  const res = await GET(new NextRequest(`http://localhost/api/maps/${mapname}/records?${query}`), { params: Promise.resolve({ mapname }) });
  expect(res.status).toBe(200);
  return await res.json() as Board;
};
const setTime = (time: number, id: string, mapname = MAP) =>
  root.query('UPDATE ck_playertimes SET runtimepro = ?, date = NOW() WHERE steamid = ? AND mapname = ?', [time, id, mapname]);

// Pages, orders and searches nobody has asked for yet, so their rows load after the change.
const UNCACHED = ['page=2', 'page=1&sort=time&dir=desc', 'page=1&sort=date&dir=asc', 'q=STEAM_'];

it('serves 20 runs per page whatever page size the caller asks for', async () => {
  expect((await board('page=1&pageSize=100')).records).toHaveLength(20);
});

describe('map leaderboard after the record changes', () => {
  it.each([
    ['is beaten', 59, () => setTime(59, steamid(20))],
    ['is removed', 60.5, () => root.query('DELETE FROM ck_playertimes WHERE steamid = ? AND mapname = ?', [steamid(0), MAP])],
  ])('measures every newly loaded page against the new record when the old one %s', async (_case, record, change) => {
    expect((await board('page=1')).wr_time).toBe(60);
    await change();

    for (const query of UNCACHED) {
      const { records, wr_time } = await board(query);
      expect(records.length, query).toBeGreaterThan(0);
      expect(wr_time, query).toBe(record);
      expect(new Set(records.map((r) => r.wr_time)), query).toEqual(new Set([record]));
      for (const r of records) expect(r.runtimepro - r.wr_time === 0, `${query} rank ${r.rank}`).toBe(r.rank === 1);
    }
  });

  it('gives both holders of a tied record no gap', async () => {
    await board('page=1', OTHER_MAP);
    await setTime(29, steamid(0), OTHER_MAP);
    await setTime(29, steamid(2), OTHER_MAP);

    const { records } = await board('page=1&sort=time&dir=asc', OTHER_MAP);
    expect(records.map((r) => r.runtimepro - r.wr_time)).toEqual([0, 0, 1]);
  });
});

describe('stage search', () => {
  it('measures results against the stage record', async () => {
    const res = await GET_STAGES(new NextRequest(`http://localhost/api/maps/${MAP}/stages?stage=1&q=STEAM_`), { params: Promise.resolve({ mapname: MAP }) });
    const { stages } = await res.json() as { stages: Array<{ rank: number; runtime: number; wr_time: number }> };

    expect(stages.map((s) => [s.rank, s.runtime - s.wr_time])).toEqual([[1, 0], [2, 0.5], [3, 1], [4, 2], [5, 3]]);
  });
});

describe('player profile after the record changes', () => {
  const onMap = <T extends { mapname: string }>(rows: T[]): T | undefined => rows.find((r) => r.mapname === MAP);

  it('shows the new holder no gap, and the player they beat a gap', async () => {
    await board('page=1'); // caches the map list with the old record
    await setTime(59, steamid(20));

    expect(onMap(await getPlayerMapTimesFromCache(steamid(20)))).toMatchObject({ player_rank: 1, runtimepro: 59, wr_time: 59 });
    expect(onMap(await getPlayerMapTimesFromCache(steamid(0)))).toMatchObject({ player_rank: 2, runtimepro: 60, wr_time: 59 });
  });

  it('puts the new holder at 100% of the record, and the player they beat below it', async () => {
    await board('page=1');
    await setTime(59, steamid(20));

    expect(onMap(await getPlayerWrPerformanceFromCache(steamid(20)))?.wrPercentage).toBe(100);
    expect(onMap(await getPlayerWrPerformanceFromCache(steamid(0)))?.wrPercentage).toBeCloseTo((59 / 60) * 100, 5);
  });
});
