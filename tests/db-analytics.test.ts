import { afterEach, describe, expect, it, vi } from 'vitest';

/** A connection whose ping we settle by hand, or never. */
function connection() {
  let answer!: () => void;
  const conn = {
    ping: vi.fn(() => new Promise<void>((resolve) => (answer = resolve))),
    release: vi.fn(),
    destroy: vi.fn(),
  };
  return { conn, answer: () => answer() };
}

const getConnection = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('mysql2/promise', () => ({ default: { createPool: () => ({ on: vi.fn(), getConnection }) } }));
vi.mock('../lib/shutdown', () => ({ onShutdown: vi.fn() }));
vi.mock('../lib/db-query-logger', () => ({ wrapPoolQuery: vi.fn() }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

process.env.ANALYTICS_MYSQL_HOST = 'analytics.invalid';
process.env.DB_CONNECT_TIMEOUT_MS = '5000';
process.env.ANALYTICS_HEALTHCHECK_INTERVAL_MS = '60000';
process.env.DB_STATEMENT_TIMEOUT_MS = '0'; // no SET SESSION hook on the fake pool

afterEach(() => {
  vi.useRealTimers();
});

// A ping on a connection that went silent never settles; the probe must still report the outage.
describe('analytics health probe', () => {
  it('reports a hung ping as unavailable within its deadline and discards the connection', async () => {
    vi.useFakeTimers();
    const healthy = connection();
    const hung = connection();
    getConnection.mockResolvedValueOnce(healthy.conn).mockResolvedValueOnce(hung.conn);
    const { startAnalyticsHealthCheck, isAnalyticsAvailable } = await import('../lib/db-analytics');

    startAnalyticsHealthCheck();
    await vi.advanceTimersByTimeAsync(0);
    healthy.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(isAnalyticsAvailable()).toBe(true);
    expect(healthy.conn.release).toHaveBeenCalled();

    // Next tick: the ping never answers.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hung.conn.ping).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(7_000); // DB_CONNECT_TIMEOUT_MS + 2s
    expect(isAnalyticsAvailable()).toBe(false);
    expect(hung.conn.destroy).toHaveBeenCalled();
    expect(hung.conn.release).not.toHaveBeenCalled();
  });
});
