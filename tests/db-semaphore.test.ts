import { describe, expect, it, vi } from 'vitest';

const logger = { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock('../lib/logger', () => ({ default: logger }));

// Read at import time, so they have to be set before the dynamic import below.
process.env.DB_MAX_CONCURRENT_EXPENSIVE = '1';
process.env.DB_MAX_QUEUED_EXPENSIVE = '1';

const { withExpensiveQueryLimit } = await import('../lib/db-semaphore');
const { DbBusyError } = await import('../lib/errors');

/** A query we control the completion of, so slots stay held while we assert. */
function pending() {
  let done!: () => void;
  const gate = new Promise<void>((resolve) => {
    done = resolve;
  });
  return { done, run: () => withExpensiveQueryLimit(() => gate) };
}

describe('withExpensiveQueryLimit', () => {
  it('sheds once the queue is full and recovers when slots free up', async () => {
    const running = pending();
    const queued = pending();

    const first = running.run(); // takes the only slot
    const second = queued.run(); // takes the only queue place
    // Nothing left to wait in: shed rather than grow the backlog.
    await expect(withExpensiveQueryLimit(() => Promise.resolve('third'))).rejects.toBeInstanceOf(
      DbBusyError
    );

    running.done();
    await first;
    queued.done();
    await second;

    // Queue drained, so the next caller is served normally again.
    await expect(withExpensiveQueryLimit(() => Promise.resolve('later'))).resolves.toBe('later');

    // The only per-request record of a shed: DbBusyError travels past onError,
    // so an unreported count is a silently dropped request.
    const warns = logger.warn.mock.calls.map((c) => String(c[0]));
    expect(warns.some((w) => w.includes('shedding requests'))).toBe(true);
    expect(warns.some((w) => /drained after \d+ms, 1 request\(s\) shed/.test(w))).toBe(true);
  });

  // Next loads this module once per bundle; each copy must draw on the same process-wide cap.
  it('shares one cap across module copies', async () => {
    vi.resetModules();
    const copy = await import('../lib/db-semaphore');
    const running = pending();
    const first = running.run(); // the only slot, taken through the first copy

    let ranInSecondCopy = false;
    const second = copy.withExpensiveQueryLimit(() => {
      ranInSecondCopy = true;
      return Promise.resolve();
    });
    await Promise.resolve();
    expect(ranInSecondCopy).toBe(false);

    running.done();
    await Promise.all([first, second]);
    expect(ranInSecondCopy).toBe(true);
  });

  it('releases the slot when the query throws', async () => {
    await expect(
      withExpensiveQueryLimit(() => Promise.reject(new Error('query failed')))
    ).rejects.toThrow('query failed');
    await expect(withExpensiveQueryLimit(() => Promise.resolve('ok'))).resolves.toBe('ok');
  });
});
