import mysql from 'mysql2/promise';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { MAP, SCHEMA } from './fixtures';
import { DATABASE, DB_HOST, DB_PORT, READONLY_USER, ROOT_PASSWORD } from './env';

// Some ckSurf installs keep latin1 tables, where comparing a name with Cyrillic text is an error.
const LATIN1_DATABASE = `${DATABASE}_latin1`;

beforeAll(async () => {
  const root = await mysql.createConnection({
    host: DB_HOST, port: DB_PORT, user: 'root', password: ROOT_PASSWORD, allowPublicKeyRetrieval: true,
  });
  await root.query(`DROP DATABASE IF EXISTS \`${LATIN1_DATABASE}\``);
  await root.query(`CREATE DATABASE \`${LATIN1_DATABASE}\` CHARACTER SET latin1`);
  await root.query(`GRANT SELECT ON \`${LATIN1_DATABASE}\`.* TO '${READONLY_USER}'@'%'`);
  await root.changeUser({ database: LATIN1_DATABASE });
  for (const ddl of SCHEMA) await root.query(`${ddl} DEFAULT CHARSET=latin1`);
  await root.query("INSERT INTO ck_playerrank (steamid, name, points) VALUES ('STEAM_1:0:1', 'blü', 10)");
  await root.end();
  process.env.MYSQL_DATABASE = LATIN1_DATABASE; // read when lib/db is first imported, below
});

afterAll(async () => (await import('../../lib/db')).default.end());

it('finds what latin1 can store, and treats what it cannot as no match', async () => {
  const { getPlayersFromCache, searchPlayersFromCache } = await import('../../lib/player-cache');
  const records = await import('../../lib/map-records-cache');

  expect((await searchPlayersFromCache('blü' as never)).map((p) => p.name)).toEqual(['blü']);
  expect((await getPlayersFromCache(1, 'blü' as never)).total).toBe(1);

  expect(await searchPlayersFromCache('им c' as never)).toEqual([]);
  expect(await getPlayersFromCache(1, 'им c' as never)).toEqual({ players: [], total: 0, totalPages: 0 });
  expect((await records.searchLeaderboardRecordsFromCache(MAP, 'им c')).records).toEqual([]);
  expect((await records.searchBonusRecordsFromCache(MAP, 1, 'им c')).records).toEqual([]);
  expect((await records.searchStageRecordsFromCache(MAP, 1, 'им c')).stages).toEqual([]);
});
