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

// Read when lib/db is imported. One connection, so a test's SET SESSION covers every query.
vi.stubEnv('MYSQL_DATABASE', MONTHLY_DATABASE);
vi.stubEnv('DB_CONNECTION_LIMIT', '1');

const { getBonusCompletionsOverTimeFromCache, getCompletionsOverTimeFromCache } = await import('../../lib/map-stats-cache');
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
