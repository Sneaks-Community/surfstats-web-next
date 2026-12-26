import net from 'node:net';
import type { RowDataPacket } from 'mysql2';
import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DB_HOST, DB_PORT, ROOT_PASSWORD } from './env';
import { MAP } from './fixtures';

/** A TCP relay in front of the database, so a test can cut every connection and restore it. */
function createRelay() {
  const sockets = new Set<net.Socket>();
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

  return { listen, cut };
}

const relay = createRelay();
const port = await relay.listen();
vi.stubEnv('MYSQL_HOST', '127.0.0.1');
vi.stubEnv('MYSQL_PORT', String(port));

const { getLeaderboardRecordsFromCache } = await import('../../lib/map-records-cache');
const { getPlayersFromCache } = await import('../../lib/player-cache');
const { isTransientError } = await import('../../lib/errors');
const { getEnv } = await import('../../lib/env');
const { default: pool } = await import('../../lib/db');

afterAll(async () => {
  await pool.end();
  await relay.cut();
});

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
});
