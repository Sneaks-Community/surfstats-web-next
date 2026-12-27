import { createClient } from 'redis';
import logger from './logger';
import { getErrorMessage } from './errors';
import { onShutdown } from './shutdown';
import { getEnv } from './env';
import { withTimeout } from './timeout';

const {
  VALKEY_URL: valkeyUrl,
  VALKEY_USERNAME: valkeyUsername,
  VALKEY_PASSWORD: valkeyPassword,
  VALKEY_TLS: valkeyTls,
  VALKEY_TLS_REJECT_UNAUTHORIZED: valkeyTlsRejectUnauthorized,
  VALKEY_CONNECT_TIMEOUT: valkeyConnectTimeout,
} = getEnv();

// Called by node-redis per reconnect attempt, so it's where the per-attempt log lives. Always
// returns a delay (never false/Error), which keeps it retrying indefinitely.
function reconnectStrategy(retries: number, cause: Error): number {
  const delay = Math.min(2 ** retries * 100, 30_000);
  logger.warn(
    `[Valkey] Reconnect attempt #${retries + 1} failed: ${cause.message}. Next retry in ${delay}ms (backoff, capped at 30000ms).`
  );
  return delay;
}

// Per command, after it is sent: node-redis's own default only covers unsent commands, so a server
// that stops replying on an open connection would hang every caller. Cache reads are ~1ms.
const COMMAND_TIMEOUT_MS = 2_000;

// Built conditionally to satisfy the client's TypeScript socket types.
const socketOptions: {
  tls?: true;
  rejectUnauthorized?: boolean;
  connectTimeout?: number;
  reconnectStrategy: (retries: number, cause: Error) => number;
} = valkeyTls
  ? { tls: true, rejectUnauthorized: valkeyTlsRejectUnauthorized, connectTimeout: valkeyConnectTimeout, reconnectStrategy }
  : { connectTimeout: valkeyConnectTimeout, reconnectStrategy };

function createValkey() {
  // node-redis rejects this mismatch with an error that quotes the whole URL, password included.
  // Checked here, not in validateEnv: startup imports this module before validating.
  if (valkeyTls && new URL(valkeyUrl).protocol !== 'rediss:') {
    throw new Error('[Valkey] VALKEY_TLS=true needs a rediss:// VALKEY_URL');
  }

  const client = createClient({
    url: valkeyUrl,
    username: valkeyUsername,
    password: valkeyPassword,
    socket: socketOptions,
    commandOptions: { timeout: COMMAND_TIMEOUT_MS, rejectInFlight: true },
  });

  client.on('error', (err: Error) => {
    logger.error(`[Valkey] Client error: ${err.message}`);
  });

  client.on('connect', () => {
    logger.info('[Valkey] Connected');
  });

  client.on('reconnecting', () => {
    logger.warn('[Valkey] Reconnecting...');
  });

  // Connects on import; awaitable so the first request doesn't 503 mid-handshake. connect()
  // retries forever (VALKEY_CONNECT_TIMEOUT caps one attempt), so bound the whole wait or
  // callers hang instead of failing closed.
  const initialConnect: Promise<void> = (async () => {
    if (client.isOpen) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        client.connect(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Timed out after ${valkeyConnectTimeout}ms`)),
            valkeyConnectTimeout
          );
        }),
      ]);
    } catch (error) {
      logger.error(`[Valkey] Failed to connect: ${getErrorMessage(error)}`);
    } finally {
      clearTimeout(timer);
    }
  })();

  // quit() drains in-flight commands instead of the connection being reset on exit. Bounded: its
  // QUIT skips `commandOptions`, so a server that stopped replying would hold shutdown forever.
  onShutdown('valkey-client', async () => {
    if (!client.isOpen) return;
    try {
      await withTimeout(client.quit(), COMMAND_TIMEOUT_MS, `QUIT timed out after ${COMMAND_TIMEOUT_MS}ms`);
      logger.info('[Valkey] Connection closed gracefully');
    } catch (error) {
      client.destroy();
      logger.warn(`[Valkey] Connection destroyed without draining: ${getErrorMessage(error)}`);
    }
  });

  return { client, initialConnect };
}

// On globalThis: Next evaluates lib modules in several bundles per process, so a module-scoped
// client would open a connection per copy, and one still mid-handshake fails closed while
// another serves.
const globalForValkey = globalThis as unknown as {
  __surfstatsValkey?: ReturnType<typeof createValkey>;
};

const { client, initialConnect } = (globalForValkey.__surfstatsValkey ??= createValkey());

// Wait on an in-flight handshake: covers a slow first connect and early reconnect backoff, yet
// short, since during a real outage every request pays it before its 503.
const READY_WAIT_MS = 1_000;

// Shared waiter: a precache sweep asks thousands of times, past the emitter's listener max.
let readyWait: Promise<boolean> | undefined;

function waitForReadyEvent(): Promise<boolean> {
  readyWait ??= new Promise<boolean>(resolve => {
    const settle = (ready: boolean): void => {
      clearTimeout(timer);
      client.off('ready', onReady);
      readyWait = undefined;
      resolve(ready);
    };
    const onReady = (): void => { settle(true); };
    const timer = setTimeout(() => {
      logger.warn(
        `[Valkey] Not ready after ${READY_WAIT_MS}ms, failing closed (isOpen=${client.isOpen})`
      );
      settle(false);
    }, READY_WAIT_MS);
    client.once('ready', onReady);
  });
  return readyWait;
}

/**
 * Whether the cache can serve, waiting out an in-flight handshake. `initialConnect` alone can
 * settle (timed out) mid-connect and is one-shot, so it misses steady-state reconnects.
 */

export async function waitForCacheReady(): Promise<boolean> {
  // A call, not a property: TS would narrow the second check to `false` across the await.

  const ready = (): boolean => client.isReady;

  if (ready()) return true;
  await initialConnect;
  return ready() || waitForReadyEvent();
}

export default client;
