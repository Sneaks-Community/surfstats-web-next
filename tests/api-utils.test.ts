import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const logger = { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock('../lib/logger', () => ({ default: logger }));

const { parsePageParams, apiError } = await import('../lib/api-utils');
const { DbBusyError, CacheUnavailableError } = await import('../lib/errors');

const params = (qs: string) => new URLSearchParams(qs);

// The 503 test asserts logger.error was never called, so counts must not carry over.
beforeEach(() => {
  vi.clearAllMocks();
});

describe('parsePageParams', () => {
  it('snaps pageSize to the two sizes the UI requests', () => {
    expect(parsePageParams(params('pageSize=1')).pageSize).toBe(20);
    expect(parsePageParams(params('pageSize=7')).pageSize).toBe(20);
    expect(parsePageParams(params('pageSize=21')).pageSize).toBe(100);
    expect(parsePageParams(params('pageSize=999')).pageSize).toBe(100);
    expect(parsePageParams(params('')).pageSize).toBe(100);
  });

  it('clamps page to MAX_PAGE', () => {
    expect(parsePageParams(params('page=99999999')).page).toBe(10000);
    expect(parsePageParams(params('page=0')).page).toBe(1);
  });
});

// Shedding and a cache outage are both "come back shortly", not a failed
// request: the status is what tells a client (and a crawler) to retry.
describe('apiError', () => {
  const dbError = (props: object) => Object.assign(new Error('db'), props);

  it('maps backpressure and dependency outages to an uncached 503, without logging per request', () => {
    for (const error of [
      new DbBusyError(),
      new CacheUnavailableError(),
      dbError({ code: 'ECONNREFUSED', fatal: true }),
      dbError({ code: 'PROTOCOL_CONNECTION_LOST', fatal: true }),
      dbError({ code: 'POOL_ENQUEUELIMIT' }),
      dbError({ code: 'ER_QUERY_TIMEOUT', errno: 3024 }),
      dbError({ errno: 1969 }), // MariaDB max_statement_time
    ]) {
      const res = apiError('test', error, 'boom');
      expect(res.status).toBe(503);
      expect(res.headers.get('Retry-After')).toBe('5');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    // A flood would otherwise write one line per rejection; the semaphore, the
    // cache and the loaders each report the failure themselves.
    expect(logger.error).not.toHaveBeenCalled();
  });

  // A query bug must stay a 500 rather than hide behind "try again".
  it('leaves other failures on their given status, uncached, and logs them', () => {
    expect(apiError('test', dbError({ code: 'ER_BAD_FIELD_ERROR', fatal: false }), 'boom').status).toBe(500);
    const res = apiError('test', new Error('nope'), 'boom', 400);
    expect(res.status).toBe(400);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(logger.error).toHaveBeenCalledTimes(2);
  });
});
