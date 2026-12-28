// Deterministic synthetic ckSurf data for the integration, smoke and browser tests. Ties sit on page
// boundaries on purpose. Run directly (`node tests/integration/fixtures.ts`) to seed the database
// named by MYSQL_* (the smoke and browser tests do); vitest's global setup imports `seed`.
import mysql from 'mysql2/promise';
import { pathToFileURL } from 'node:url';

// ckSurf's tables as the app reads them; only the indexes the app's plans rely on.
export const SCHEMA = [
  `CREATE TABLE ck_playerrank (
    steamid varchar(32) NOT NULL DEFAULT '', name varchar(128) DEFAULT NULL, country varchar(48) DEFAULT NULL,
    points int DEFAULT 0, finishedmaps int DEFAULT 0, lastseen date DEFAULT NULL,
    PRIMARY KEY (steamid), KEY points (points))`,
  `CREATE TABLE ck_playertimes (
    steamid varchar(32) NOT NULL DEFAULT '', mapname varchar(32) NOT NULL DEFAULT '', name varchar(128) DEFAULT NULL,
    runtimepro decimal(12,6) NOT NULL, startspeed smallint NOT NULL, date timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (steamid, mapname), KEY map_leaderboard (mapname, runtimepro))`,
  `CREATE TABLE ck_bonus (
    steamid varchar(32) NOT NULL DEFAULT '', name varchar(128) DEFAULT NULL, mapname varchar(32) NOT NULL DEFAULT '',
    runtime decimal(12,6) NOT NULL, zonegroup tinyint unsigned NOT NULL DEFAULT 1, startspeed smallint NOT NULL,
    date timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (steamid, mapname, zonegroup))`,
  `CREATE TABLE ck_stages (
    steamid varchar(32) NOT NULL, map varchar(45) NOT NULL, stage tinyint NOT NULL, runtime decimal(12,6) NOT NULL,
    date timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, startspeed smallint NOT NULL, PRIMARY KEY (steamid, map, stage))`,
  `CREATE TABLE ck_zones (
    mapname varchar(45) NOT NULL, zoneid int NOT NULL DEFAULT -1, zonetype tinyint DEFAULT -1, zonetypeid int DEFAULT -1,
    zonegroup tinyint unsigned NOT NULL DEFAULT 0, zonename varchar(64) DEFAULT NULL, PRIMARY KEY (mapname, zoneid))`,
  `CREATE TABLE ck_maptier (
    mapname varchar(54) NOT NULL, tier tinyint unsigned NOT NULL, mapper varchar(64) DEFAULT 'Unknown',
    mappersteam varchar(32) DEFAULT NULL, PRIMARY KEY (mapname))`,
  `CREATE TABLE ck_latestrecords (
    steamid varchar(32) NOT NULL DEFAULT '', name varchar(128) DEFAULT NULL, runtime decimal(12,6) NOT NULL,
    map varchar(32) NOT NULL DEFAULT '', date timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (steamid, map, date))`,
  `CREATE TABLE ck_stats (
    \`key\` varchar(50) NOT NULL, \`value\` int NOT NULL, PRIMARY KEY (\`key\`))`,
  `CREATE TABLE ck_checkpoints (
    steamid varchar(32) NOT NULL DEFAULT '', mapname varchar(32) NOT NULL DEFAULT '',
    ${Array.from({ length: 75 }, (_, i) => `cp${i + 1} float DEFAULT NULL`).join(', ')},
    zonegroup tinyint unsigned NOT NULL DEFAULT 0, PRIMARY KEY (steamid, mapname, zonegroup))`,
];

export interface Player {
  steamid: string;
  name: string | null;
  country: string;
  points: number;
  finishedmaps: number;
  lastseen: string | null;
}

export const steamid = (i: number): string => `STEAM_1:${i % 2}:${10000 + i}`;

// 70 ranked players (3.5 pages of 20) and 5 with 0 points. Ties: 6 players straddle the page 1/2
// boundary (positions 18-23), 4 sit mid-page, and the last 10 (the whole last page) share 100.
export const PLAYERS: Player[] = Array.from({ length: 75 }, (_, i) => {
  let points = 5000 - i * 50;
  if (i >= 17 && i <= 22) points = 4100;
  if (i >= 38 && i <= 41) points = 3000;
  if (i >= 60 && i < 70) points = 100;
  if (i >= 70) points = 0;
  return {
    steamid: steamid(i),
    name: i === 33 ? null : i === 45 ? 'им Cinder 小明' : i % 7 === 0 ? `surfer${String(i).padStart(2, '0')}` : `player${String(i).padStart(2, '0')}`,
    country: i % 11 === 0 ? 'The United States' : ['United States', 'Canada', 'Germany'][i % 3],
    points,
    finishedmaps: 200 - Math.floor(i / 2), // pairs share a count
    lastseen: i % 9 === 4 ? null : `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
  };
});

export const MAP = 'surf_fixture';
export const OTHER_MAP = 'surf_other';

export interface Run {
  steamid: string;
  name: string | null;
  time: number;
  startspeed: number;
  date: string;
}

const at = (minutes: number): string => {
  const d = new Date(Date.UTC(2025, 5, 1, 12, 0, 0) + minutes * 60_000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
};

// 35 runs on MAP. Players 5-7 share 62.5 s with dates in reverse index order (the earliest run wins);
// players 9-11 share both time and date across 10th place, so steamid decides (10, then 9, then 11).
// Every fourth run has no speed (-1).
export const MAP_RUNS: Run[] = Array.from({ length: 35 }, (_, i) => {
  let time = 60 + i * 0.5;
  let date = at(i * 10);
  if (i >= 5 && i <= 7) { time = 62.5; date = at(1000 - i * 10); }
  if (i >= 9 && i <= 11) { time = 65; date = at(500); }
  return { steamid: steamid(i), name: PLAYERS[i].name, time, startspeed: i % 4 === 3 ? -1 : 300 + i, date };
});

// A tied record: player 1 ran 30 s before player 0 did, so player 1 holds it.
export const OTHER_MAP_RUNS: Run[] = [
  { steamid: steamid(0), name: PLAYERS[0].name, time: 30, startspeed: 250, date: at(5) },
  { steamid: steamid(1), name: PLAYERS[1].name, time: 30, startspeed: 250, date: at(1) },
  { steamid: steamid(2), name: PLAYERS[2].name, time: 32, startspeed: 250, date: at(2) },
];

// Bonus 1 has 8 runs, bonus 2 has 6 with a tied time (the earlier date wins) and one missing name.
export const BONUS_RUNS: Array<Run & { zonegroup: number }> = [
  ...Array.from({ length: 8 }, (_, i) => ({
    steamid: steamid(i), name: PLAYERS[i].name, time: 20 + i, startspeed: 280, date: at(i), zonegroup: 1,
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    steamid: steamid(i + 10), name: i === 1 ? null : PLAYERS[i + 10].name, time: i === 2 || i === 3 ? 15 : 12 + i,
    startspeed: 280, date: at(i === 2 ? 50 : i), zonegroup: 2,
  })),
];

// Stage 1 includes a player missing from ck_playerrank (the LEFT JOIN keeps the run, name null).
export const STAGE_RUNS: Array<Omit<Run, 'name'> & { stage: number }> = [
  ...[0, 1, 2, 3].map((i) => ({ steamid: steamid(i), time: 10 + i, startspeed: 260, date: at(i), stage: 1 })),
  { steamid: 'STEAM_1:0:99999', time: 10.5, startspeed: 260, date: at(9), stage: 1 },
  ...[4, 5, 6].map((i) => ({ steamid: steamid(i), time: 8 + i, startspeed: 260, date: at(i), stage: 2 })),
];

export const MAPS = [
  { mapname: MAP, tier: 3, mapper: 'Fixture Mapper' },
  { mapname: OTHER_MAP, tier: 1, mapper: 'Other Mapper' },
  { mapname: 'surf_unplayed', tier: 2, mapper: 'Nobody' }, // no completions: left out of the maps list
];

// MAP: start/end, two stages, bonuses 1 and 2. OTHER_MAP: start/end.
export const ZONES = [
  [MAP, 0, 1, 0, 0], [MAP, 1, 2, 0, 0], [MAP, 2, 3, 0, 0], [MAP, 3, 3, 1, 0],
  [MAP, 4, 1, 0, 1], [MAP, 5, 2, 0, 1], [MAP, 6, 1, 0, 2], [MAP, 7, 2, 0, 2],
  [OTHER_MAP, 0, 1, 0, 0], [OTHER_MAP, 1, 2, 0, 0],
];

/** Creates the tables in the connection's current database and loads the fixtures. */
export async function seed(conn: mysql.Connection): Promise<void> {
  for (const table of ['ck_playerrank', 'ck_playertimes', 'ck_bonus', 'ck_stages', 'ck_zones', 'ck_maptier', 'ck_latestrecords', 'ck_stats', 'ck_checkpoints']) {
    await conn.query(`DROP TABLE IF EXISTS ${table}`);
  }
  for (const ddl of SCHEMA) await conn.query(`${ddl} DEFAULT CHARSET=utf8mb4`);

  const insert = (sql: string, rows: unknown[][]) => conn.query(sql, [rows]);
  await insert('INSERT INTO ck_playerrank (steamid, name, country, points, finishedmaps, lastseen) VALUES ?',
    PLAYERS.map((p) => [p.steamid, p.name, p.country, p.points, p.finishedmaps, p.lastseen]));
  await insert('INSERT INTO ck_playertimes (steamid, mapname, name, runtimepro, startspeed, date) VALUES ?', [
    ...MAP_RUNS.map((r) => [r.steamid, MAP, r.name, r.time, r.startspeed, r.date]),
    ...OTHER_MAP_RUNS.map((r) => [r.steamid, OTHER_MAP, r.name, r.time, r.startspeed, r.date]),
  ]);
  await insert('INSERT INTO ck_bonus (steamid, name, mapname, runtime, zonegroup, startspeed, date) VALUES ?',
    BONUS_RUNS.map((r) => [r.steamid, r.name, MAP, r.time, r.zonegroup, r.startspeed, r.date]));
  await insert('INSERT INTO ck_stages (steamid, map, stage, runtime, date, startspeed) VALUES ?',
    STAGE_RUNS.map((r) => [r.steamid, MAP, r.stage, r.time, r.date, r.startspeed]));
  await insert('INSERT INTO ck_zones (mapname, zoneid, zonetype, zonetypeid, zonegroup) VALUES ?', ZONES);
  await insert('INSERT INTO ck_maptier (mapname, tier, mapper) VALUES ?', MAPS.map((m) => [m.mapname, m.tier, m.mapper]));
  // The dashboard tiles' totals, which the game server keeps in ck_stats.
  await insert('INSERT INTO ck_stats (`key`, `value`) VALUES ?', [
    ['player_count', PLAYERS.length], ['players_month', 12], ['map_completions', MAP_RUNS.length + OTHER_MAP_RUNS.length],
    ['bonus_completions', BONUS_RUNS.length], ['stage_completions', STAGE_RUNS.length],
    ['total_points', PLAYERS.reduce((sum, p) => sum + p.points, 0)],
  ]);
  await insert('INSERT INTO ck_latestrecords (steamid, name, runtime, map, date) VALUES ?',
    MAP_RUNS.slice(0, 5).map((r) => [r.steamid, r.name, r.time, MAP, r.date]));
}

// CLI: seed the database MYSQL_* names, creating it if needed.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = process.env.MYSQL_DATABASE ?? 'surfstats_fixture';
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(process.env.MYSQL_PORT ?? 3306),
    user: process.env.MYSQL_USER ?? 'root',
    password: process.env.MYSQL_PASSWORD ?? '',
    allowPublicKeyRetrieval: true, // throwaway local databases only
  });
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4`);
  await conn.changeUser({ database });
  await seed(conn);
  await conn.end();
  process.stdout.write(`Seeded ${database}\n`);
}
