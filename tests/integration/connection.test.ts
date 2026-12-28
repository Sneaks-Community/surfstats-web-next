import net from 'node:net';
import type { RowDataPacket } from 'mysql2';
import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DB_HOST, DB_PORT, ROOT_PASSWORD } from './env';
import { MAP } from './fixtures';

/** A TCP relay in front of the database, so a test can cut or silence every open connection. */
function createRelay() {
  const sockets = new Set<net.Socket>();
  const pairs: Array<{ client: net.Socket; upstream: net.Socket }> = [];
  let sent = '';
  let server: net.Server | null = null;
  let port = 0;

  const listen = () => new Promise<number>((resolve) => {
    const created = net.createServer((client) => {
      const upstream = net.connect(DB_PORT, DB_HOST);
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => socket.destroy());
      }
      pairs.push({ client, upstream });
      client.on('data', (chunk) => { sent += chunk.toString('latin1'); });
      client.pipe(upstream).pipe(client);
    });
    server = created;
    created.listen(port, '127.0.0.1', () => {
      port = (created.address() as net.AddressInfo).port;
      resolve(port);
    });
  });

  const cut = () => new Promise<void>((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
    server = null;
    for (const socket of sockets) socket.destroy();
  });

  /** Holds back the database's replies on the connections open now; later ones work. */
  const silence = () => {
    for (const { client, upstream } of pairs) upstream.unpipe(client);
  };

  return { listen, cut, silence, hasSent: (text: string) => sent.includes(text) };
}

const relay = createRelay();
const port = await relay.listen();
vi.stubEnv('MYSQL_HOST', '127.0.0.1');
vi.stubEnv('MYSQL_PORT', String(port));
// One connection, so a stuck one leaves none; the client deadline is 2 s past the statement timeout.
vi.stubEnv('DB_CONNECTION_LIMIT', '1');
vi.stubEnv('DB_STATEMENT_TIMEOUT_MS', '1000');

const { getLeaderboardRecordsFromCache } = await import('../../lib/map-records-cache');
const { getPlayersFromCache } = await import('../../lib/player-cache');
const { isTransientError } = await import('../../lib/errors');
const { getEnv } = await import('../../lib/env');
const { default: pool } = await import('../../lib/db');

afterAll(async () => {
  await relay.cut();
  await pool.end();
});

const connectionId = async () => {
  const [[{ id }]] = await pool.query<Array<{ id: number } & RowDataPacket>>('SELECT CONNECTION_ID() AS id');
  return id;
};

describe('database outage and recovery', () => {
  beforeAll(async () => {
    expect((await getLeaderboardRecordsFromCache(MAP, 1, 10)).records).toHaveLength(10);
  });

  // An empty page here would be cached and shown as "no records" for the whole TTL.
  it('fails with a transient error, not empty data, while the database is unreachable', async () => {
    await relay.cut();

    const leaderboard = await getLeaderboardRecordsFromCache(MAP, 1, 10).then(() => null, (e: unknown) => e);
    const players = await getPlayersFromCache(1, '' as never).then(() => null, (e: unknown) => e);

    expect(leaderboard).toBeInstanceOf(Error);
    expect(isTransientError(leaderboard)).toBe(true);
    expect(isTransientError(players)).toBe(true);
  });

  // A restart also empties MySQL 8's caching_sha2 login cache, so each new login needs the RSA key.
  it('serves again on the same pool once the database is back', async () => {
    const root = await mysql.createConnection({
      host: DB_HOST, port: DB_PORT, user: 'root', password: ROOT_PASSWORD, allowPublicKeyRetrieval: true,
    });
    await root.query('FLUSH PRIVILEGES');
    await root.end();

    await relay.listen();
    expect((await getLeaderboardRecordsFromCache(MAP, 1, 10)).records).toHaveLength(10);
    expect((await getPlayersFromCache(1, '' as never)).players.length).toBeGreaterThan(0);
  });
});

describe('statement timeout', () => {
  // MariaDB and MySQL name and scale it differently; each new connection must get the vendor's.
  it('applies the server-side timeout to every connection', async () => {
    const [[{ version }]] = await pool.query<Array<{ version: string } & RowDataPacket>>('SELECT VERSION() AS version');
    const ms = getEnv().DB_STATEMENT_TIMEOUT_MS;
    const [[row]] = await pool.query<Array<{ value: unknown } & RowDataPacket>>(
      version.includes('MariaDB') ? 'SELECT @@SESSION.max_statement_time AS value' : 'SELECT @@SESSION.max_execution_time AS value'
    );

    expect(Number(row.value)).toBe(version.includes('MariaDB') ? ms / 1000 : ms);
  });

  it('ends an over-long statement and keeps its connection', async () => {
    const before = await connectionId();
    const crossJoin = ['a', 'b', 'c', 'd', 'e', 'f'].map((alias) => `ck_playerrank ${alias}`).join(', ');
    const error = await pool.query(`SELECT COUNT(*) FROM ${crossJoin} WHERE a.points + f.points > RAND()`)
      .then(() => null, (e: unknown) => e);

    expect(isTransientError(error)).toBe(true);
    expect(await connectionId()).toBe(before);
  });
});

// A firewall that drops an idle connection, or a stalled server, answers nothing and closes nothing.
describe('silent connection', () => {
  it('fails at the deadline, never sends the query still waiting, and serves on a new connection', async () => {
    const before = await connectionId();
    relay.silence();
    const fail = (sql: string) => pool.query(sql).then(() => null, (e: unknown) => e);
    const errors = await Promise.all([fail("SELECT 'in flight'"), fail("SELECT 'still waiting'")]);

    expect(errors.map(isTransientError)).toEqual([true, true]);
    expect(await connectionId()).not.toBe(before);
    expect(relay.hasSent('in flight')).toBe(true);
    expect(relay.hasSent('still waiting')).toBe(false);
  });

  it('hands the replacement to a waiting query that has time left', async () => {
    await connectionId();
    relay.silence();
    const stuck = pool.query('SELECT 1').then(() => null, (e: unknown) => e);
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const [[row]] = await pool.query<Array<{ ok: number } & RowDataPacket>>('SELECT 1 AS ok');
    expect(row.ok).toBe(1);
    expect(isTransientError(await stuck)).toBe(true);
  });
});
