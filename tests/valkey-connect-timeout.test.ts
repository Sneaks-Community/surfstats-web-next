import { beforeEach, describe, expect, it, vi } from 'vitest';

// Unreachable server: node-redis retries forever, so connect() never settles.
const connect = vi.fn(() => new Promise<never>(() => undefined));
const listeners = new Map<string, () => void>();
const client = {
  isOpen: false,
  isReady: false,
  on: vi.fn(),
  once: vi.fn((event: string, fn: () => void) => listeners.set(event, fn)),
  off: vi.fn((event: string) => listeners.delete(event)),
  connect,
  quit: vi.fn(() => new Promise<never>(() => undefined)), // a server that never replies
  destroy: vi.fn(),
};

let clientOptions: unknown;
vi.mock('redis', () => ({
  createClient: (options: unknown) => {
    clientOptions = options;
    return client;
  },
}));
vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
const shutdownHandlers = new Map<string, () => Promise<void>>();
vi.mock('../lib/shutdown', () => ({
  onShutdown: (name: string, fn: () => Promise<void>) => shutdownHandlers.set(name, fn),
}));

process.env.VALKEY_CONNECT_TIMEOUT = '50';
const { waitForCacheReady } = await import('../lib/valkey');

// connect() fires on import, and clearMocks wipes the history before test one.
const connectedOnImport = connect.mock.calls.length > 0;

// The second test flips isReady on the shared client; reset so order can't decide.
beforeEach(() => {
  client.isReady = false;
  client.isOpen = false;
});

describe('waitForCacheReady', () => {
  it('gives up on an unreachable server so callers can fail closed', async () => {
    const start = Date.now();

    await expect(waitForCacheReady()).resolves.toBe(false);

    expect(Date.now() - start).toBeLessThan(3000);
    expect(connectedOnImport).toBe(true);
  });

  // The initial-connect race is wall-clock and one-shot, so on its own it reports "down" for a
  // handshake still in flight, turning one slow boot into a flood of hard failures.
  it('waits out a handshake still in flight instead of failing closed', async () => {
    const pending = waitForCacheReady();

    // The socket becomes ready after the initial attempt already gave up.
    await new Promise(resolve => setTimeout(resolve, 100));
    client.isReady = true;
    listeners.get('ready')?.();

    await expect(pending).resolves.toBe(true);
  });
});

describe('client options', () => {
  // Without rejectInFlight the timeout skips sent commands, and a silent server hangs every request.
  it('bounds every command, including ones already sent', () => {
    expect(clientOptions).toMatchObject({ commandOptions: { timeout: 2000, rejectInFlight: true } });
  });
});

describe('shutdown', () => {
  it('destroys the connection when QUIT gets no reply, instead of holding shutdown', async () => {
    vi.useFakeTimers();
    client.isOpen = true;
    const closing = shutdownHandlers.get('valkey-client')?.();

    await vi.advanceTimersByTimeAsync(2000);
    await closing;
    vi.useRealTimers();

    expect(client.quit).toHaveBeenCalled();
    expect(client.destroy).toHaveBeenCalled();
  });
});
