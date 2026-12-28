import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SCHEMA, steamid } from './fixtures';
import { DATABASE, DB_HOST, DB_PORT, READONLY_USER, ROOT_PASSWORD } from './env';

// A separate database, because the maps list spec expects an exact set of maps in the shared one.
const MONTHLY_DATABASE = `${DATABASE}_monthly`;
const MAP = 'surf_monthly';
const NO_BONUS_MAP = 'surf_no_bonus';

// Out of date order, with both sides of a month and a year boundary, a leap day and unplayed months.
const RUNS = [
  [MAP, '2025-01-15 12:00:00'],
  [MAP, '2024-02-01 00:00:00'],
  [MAP, '2024-01-31 23:59:59'],
  [MAP, '2023-12-31 23:59:59'],
  [MAP, '2024-02-29 12:00:00'],
  [MAP, '2024-01-01 00:00:00'],
  [NO_BONUS_MAP, '2024-02-10 12:00:00'],
];
const BONUS_RUNS = [
  [4, '2024-02-10 12:00:00'],
  [1, '2024-02-29 12:00:00'],
  [1, '2024-01-31 23:59:59'],
  [4, '2023-12-31 23:59:59'],
  [1, '2024-02-01 00:00:00'],
];

const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
// Each set of times (seconds) goes on a map of its own; 10, 100 and 200 runs land exactly on a cutoff.
const TIME_CASES: Array<{ name: string; times: number[]; p1: number; p10: number; median: number; avg: number }> = [
  { name: '1 run', times: [1], p1: 1, p10: 1, median: 1, avg: 1 },
  { name: '2 runs', times: upTo(2), p1: 1, p10: 1, median: 1.5, avg: 1.5 },
  { name: '3 runs', times: upTo(3), p1: 1, p10: 1, median: 2, avg: 2 },
  { name: '10 runs', times: upTo(10), p1: 1, p10: 1, median: 5.5, avg: 5.5 },
  { name: '11 runs', times: upTo(11), p1: 1, p10: 2, median: 6, avg: 6 },
  { name: '100 runs', times: upTo(100), p1: 1, p10: 10, median: 50.5, avg: 50.5 },
  { name: '101 runs', times: upTo(101), p1: 2, p10: 11, median: 51, avg: 51 },
  { name: '200 runs', times: upTo(200), p1: 2, p10: 20, median: 100.5, avg: 100.5 },
  { name: 'tied runs, each counted', times: [5, 5, 5, 8], p1: 5, p10: 5, median: 5, avg: 5.75 },
  { name: 'ties on both sides of the middle', times: [5, 5, 8, 8], p1: 5, p10: 5, median: 6.5, avg: 6.5 },
  { name: 'fractions of a second', times: [60.125, 60.25], p1: 60.125, p10: 60.125, median: 60.1875, avg: 60.1875 },
];
const timeCaseMap = (index: number): string => `surf_times_${index}`;

// Read when lib/db is imported. One connection, so a test's SET SESSION covers every query.
vi.stubEnv('MYSQL_DATABASE', MONTHLY_DATABASE);
vi.stubEnv('DB_CONNECTION_LIMIT', '1');

const { getBonusCompletionsOverTimeFromCache, getCompletionsOverTimeFromCache, getPercentileTimesFromCache } =
  await import('../../lib/map-stats-cache');
const { default: pool } = await import('../../lib/db');

beforeAll(async () => {
  const root = await mysql.createConnection({
    host: DB_HOST, port: DB_PORT, user: 'root', password: ROOT_PASSWORD, allowPublicKeyRetrieval: true,
  });
  await root.query(`DROP DATABASE IF EXISTS \`${MONTHLY_DATABASE}\``);
  await root.query(`CREATE DATABASE \`${MONTHLY_DATABASE}\` CHARACTER SET utf8mb4`);
  await root.query(`GRANT SELECT ON \`${MONTHLY_DATABASE}\`.* TO '${READONLY_USER}'@'%'`);
  await root.changeUser({ database: MONTHLY_DATABASE });
  for (const ddl of SCHEMA) await root.query(ddl);
  await root.query('INSERT INTO ck_playertimes (steamid, mapname, runtimepro, startspeed, date) VALUES ?',
    [RUNS.map(([map, date], i) => [steamid(i), map, 60 + i, 300, date])]);
  await root.query('INSERT INTO ck_bonus (steamid, mapname, runtime, zonegroup, startspeed, date) VALUES ?',
    [BONUS_RUNS.map(([zonegroup, date], i) => [steamid(i), MAP, 20 + i, zonegroup, 280, date])]);
  // Slowest first, so insertion order can't pass for time order.
  await root.query('INSERT INTO ck_playertimes (steamid, mapname, runtimepro, startspeed) VALUES ?',
    [TIME_CASES.flatMap(({ times }, index) => times.toReversed().map((time, i) => [steamid(i), timeCaseMap(index), time, 300]))]);
  await root.end();
});

afterAll(() => pool.end());

// MySQL enables ONLY_FULL_GROUP_BY by default and MariaDB doesn't, so MariaDB alone accepts more.
describe.each([
  ['the server default sql_mode', 'SET SESSION sql_mode = @@GLOBAL.sql_mode'],
  ['ONLY_FULL_GROUP_BY', "SET SESSION sql_mode = CONCAT(@@GLOBAL.sql_mode, ',ONLY_FULL_GROUP_BY')"],
])('monthly completions under %s', (_mode, setMode) => {
  beforeAll(() => pool.query(setMode));

  it('counts map runs per month, oldest first', async () => {
    expect(await getCompletionsOverTimeFromCache(MAP)).toEqual([
      { date: '2023-12-01', count: 1 },
      { date: '2024-01-01', count: 2 },
      { date: '2024-02-01', count: 2 },
      { date: '2025-01-01', count: 1 },
    ]);
  });

  it('counts each bonus separately per month, oldest first', async () => {
    expect(await getBonusCompletionsOverTimeFromCache(MAP)).toEqual({
      1: [{ date: '2024-01-01', count: 1 }, { date: '2024-02-01', count: 2 }],
      4: [{ date: '2023-12-01', count: 1 }, { date: '2024-02-01', count: 1 }],
    });
  });

  it('returns no months for a map without runs or bonuses', async () => {
    expect(await getCompletionsOverTimeFromCache('surf_unplayed')).toEqual([]);
    expect(await getBonusCompletionsOverTimeFromCache(NO_BONUS_MAP)).toEqual({});
  });
});

describe('completion time percentiles', () => {
  it.each(TIME_CASES.map((timeCase, index) => ({ ...timeCase, map: timeCaseMap(index) })))(
    'uses nearest-rank cutoffs and the middle of the times: $name',
    async ({ map, times, p1, p10, median, avg }) => {
      expect(await getPercentileTimesFromCache(map)).toEqual({
        wrTime: times[0], p1Time: p1, p10Time: p10, medianTime: median, avgTime: avg,
      });
    }
  );

  it('has no times for a map without runs', async () => {
    expect(await getPercentileTimesFromCache('surf_unplayed')).toEqual({
      wrTime: null, p1Time: null, p10Time: null, medianTime: null, avgTime: null,
    });
  });
});
