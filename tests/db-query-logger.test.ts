import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'mysql2/promise';

const logger = { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock('../lib/logger', () => ({ default: logger }));

const { wrapPoolQuery } = await import('../lib/db-query-logger');
const { isTransientError } = await import('../lib/errors');

/** Minimal stand-in for a mysql2 pool with one connection. */
function fakePool(result: unknown = [[]]) {
  const connection = {
    query: vi.fn().mockResolvedValue(result),
    execute: vi.fn().mockResolvedValue(result),
    release: vi.fn(),
    destroy: vi.fn(),
  };
  const getConnection = vi.fn().mockResolvedValue(connection);
  return { pool: { getConnection } as unknown as Pool, connection, getConnection };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('wrapPoolQuery', () => {
  it('logs one debug line per query and passes the result through', async () => {
    const { pool } = fakePool([[{ n: 1 }]]);
    wrapPoolQuery(pool, { prefix: 'DB' });

    expect(await pool.query('SELECT 1')).toEqual([[{ n: 1 }]]);
    expect(logger.debug).toHaveBeenCalledTimes(1);
    expect(logger.debug.mock.calls[0][0]).toContain('SELECT 1');
  });

  // A re-evaluated module would otherwise wrap the previous wrapper and log twice.
  it('wraps a pool only once, however many times it is called', async () => {
    const { pool } = fakePool();
    wrapPoolQuery(pool, { prefix: 'DB' });
    wrapPoolQuery(pool, { prefix: 'DB' });
    wrapPoolQuery(pool, { prefix: 'DB' });

    await pool.query('SELECT 1');

    expect(logger.debug.mock.calls.filter((call) => String(call[0]).includes('SELECT 1'))).toHaveLength(1);
  });

  // An unwrapped `execute` silently loses slow-query logging.
  it('logs `execute` as well as `query`', async () => {
    const { pool } = fakePool();
    wrapPoolQuery(pool, { prefix: 'DB' });

    await pool.execute('SELECT 2');

    expect(logger.debug.mock.calls.some((call) => String(call[0]).includes('SELECT 2'))).toBe(true);
  });

  it('logs and rethrows a query error rather than returning an empty result', async () => {
    const { pool, connection } = fakePool();
    connection.query.mockRejectedValue(
      Object.assign(new Error('gone away'), { code: 'PROTOCOL_CONNECTION_LOST' })
    );
    wrapPoolQuery(pool, { prefix: 'DB' });

    await expect(pool.query('SELECT 1')).rejects.toThrow('gone away');
    expect(logger.error.mock.calls[0][0]).toContain('PROTOCOL_CONNECTION_LOST');
  });

  // mysql2 rejects with a plain, code-less Error here, which would log as an anonymous
  // "Database error (UNKNOWN)" and hide pool exhaustion.
  it('names a full connection queue as a pool failure, not a query error', async () => {
    const { pool, getConnection } = fakePool();
    getConnection.mockRejectedValue(new Error('Queue limit reached.'));
    wrapPoolQuery(pool, { prefix: 'DB' });

    await expect(pool.query('SELECT 1')).rejects.toThrow('Queue limit reached.');
    expect(logger.error.mock.calls[0][0]).toContain('Connection queue full');
    expect(logger.error.mock.calls[0][0]).not.toContain('UNKNOWN');
  });

  it('warns on a query slower than the threshold', async () => {
    const { pool, connection } = fakePool();
    connection.query.mockImplementation(
      () => new Promise(resolve => setTimeout(() => resolve([[]]), 15))
    );
    wrapPoolQuery(pool, { prefix: 'DB', slowThresholdMs: 5 });

    await pool.query('SELECT SLEEP(1)');

    expect(logger.warn.mock.calls[0][0]).toContain('Slow query detected');
  });

  // A dropped connection never answers; without a deadline its caller hangs.
  it('rejects a query still pending 2s past the statement timeout', async () => {
    vi.useFakeTimers();
    const { pool, connection } = fakePool();
    connection.query.mockReturnValue(new Promise(() => undefined));
    wrapPoolQuery(pool, { prefix: 'DB' });

    const pending = expect(pool.query('SELECT 1')).rejects.toThrow('10000ms deadline');
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
    vi.useRealTimers();
  });

  // Turning the server cap off must not leave a hung query holding its caller forever.
  it('keeps a 30s deadline when the statement timeout is off', async () => {
    vi.useFakeTimers();
    process.env.DB_STATEMENT_TIMEOUT_MS = '0';
    const { pool, connection } = fakePool();
    connection.query.mockReturnValue(new Promise(() => undefined));
    wrapPoolQuery(pool, { prefix: 'DB' });

    const pending = expect(pool.query('SELECT 1')).rejects.toThrow('30000ms deadline');
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    delete process.env.DB_STATEMENT_TIMEOUT_MS;
    vi.useRealTimers();
  });

  it('returns the connection to the pool after a result and after a query error', async () => {
    const { pool, connection } = fakePool();
    wrapPoolQuery(pool, { prefix: 'DB' });

    await pool.query('SELECT 1');
    expect(connection.release).toHaveBeenCalledTimes(1);

    connection.query.mockRejectedValue(Object.assign(new Error('timeout'), { errno: 1969 }));
    await expect(pool.query('SELECT 1')).rejects.toThrow('timeout');
    expect(connection.release).toHaveBeenCalledTimes(2);
    expect(connection.destroy).not.toHaveBeenCalled();
  });

  // A silent connection returned to the pool, or left checked out, would fail every later query.
  it('destroys a connection still busy at the deadline, with a transient error', async () => {
    vi.useFakeTimers();
    const { pool, connection } = fakePool();
    connection.query.mockReturnValue(new Promise(() => undefined));
    wrapPoolQuery(pool, { prefix: 'DB' });

    const failed = pool.query('SELECT 1').then(() => null, (e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(isTransientError(await failed)).toBe(true);
    expect(connection.destroy).toHaveBeenCalledTimes(1);
    expect(connection.release).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('returns a connection that arrives after the deadline without sending the query', async () => {
    vi.useFakeTimers();
    const { pool, connection, getConnection } = fakePool();
    getConnection.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve(connection), 12_000)));
    wrapPoolQuery(pool, { prefix: 'DB' });

    const failed = pool.query('SELECT 1').then(() => null, (e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(isTransientError(await failed)).toBe(true);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(connection.query).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('gives waiting for a connection and running the query one shared deadline', async () => {
    vi.useFakeTimers();
    const { pool, connection, getConnection } = fakePool();
    getConnection.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve(connection), 6_000)));
    connection.query.mockReturnValue(new Promise(() => undefined));
    wrapPoolQuery(pool, { prefix: 'DB' });

    const failed = pool.query('SELECT 1').then(() => null, (e: unknown) => e);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(connection.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(connection.destroy).toHaveBeenCalledTimes(1);
    expect(await failed).toBeInstanceOf(Error);
    vi.useRealTimers();
  });
});
