import { describe, expect, it, vi } from 'vitest';

const createPool = vi.fn(() => ({ on: vi.fn() }));
const onShutdown = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('mysql2/promise', () => ({ default: { createPool } }));
vi.mock('../lib/shutdown', () => ({ onShutdown }));
vi.mock('../lib/db-query-logger', () => ({ wrapPoolQuery: vi.fn() }));
vi.mock('../lib/timeout', () => ({ applyStatementTimeout: vi.fn() }));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// validateEnv() runs at import time and needs the required settings.
Object.assign(process.env, { MYSQL_HOST: 'db.invalid', MYSQL_USER: 'u', MYSQL_PASSWORD: 'p', MYSQL_DATABASE: 'cksurf', NEXT_PUBLIC_SITE_URL: 'https://stats.invalid' });

// Next evaluates lib/db.ts once per bundle (API routes, pages, startup); a pool per copy would
// multiply DB_CONNECTION_LIMIT and close several pools on shutdown.
describe('main database pool', () => {
  it('is created once per process however many times the module loads', async () => {
    const first = (await import('../lib/db')).default;
    vi.resetModules();
    const second = (await import('../lib/db')).default;

    expect(second).toBe(first);
    expect(createPool).toHaveBeenCalledTimes(1);
    expect(onShutdown.mock.calls.filter(([name]) => name === 'db-pool')).toHaveLength(1);
  });
});
