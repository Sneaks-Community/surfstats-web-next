// Imported by client and server code: keep it free of server-only dependencies.

/** Also handles plain `{ message }` objects (driver errors); falls back to 'Unknown error'. */
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return 'Unknown error';
}

/** Driver error code (e.g. mysql2 `ER_*`, `ECONNREFUSED`) for log context, or 'N/A'. */
export function getErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    if (typeof code === 'number') return String(code);
  }
  return 'N/A';
}

/** Fetch/AbortController abort; safe to ignore. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * Thrown by `cachedFetch` when Valkey is down; `apiError` maps it to 503.
 * Lives here so both can import it without pulling in the cache module graph.
 */
export class CacheUnavailableError extends Error {
  constructor() {
    super('Cache unavailable');
    this.name = 'CacheUnavailableError';
  }
}

/**
 * Thrown by `withExpensiveQueryLimit` when its queue is full; `apiError` maps it to 503.
 * Shedding beats queueing behind a slow scan the caller has likely given up on.
 */
export class DbBusyError extends Error {
  constructor() {
    super('Database busy');
    this.name = 'DbBusyError';
  }
}

/**
 * Thrown by `withPoolConnection` when the database has not answered in time. Recognized by `code`:
 * the shared pool throws it from the bundle that created it, where this class is another copy.
 */
export class DbDeadlineError extends Error {
  readonly code = 'DB_DEADLINE';

  constructor(message: string) {
    super(message);
    this.name = 'DbDeadlineError';
  }
}

// Pool queue full, the client deadline, and the statement timeout (MySQL code; MariaDB's 1969 has
// no mysql2 name).
const TRANSIENT_DB_CODES = new Set(['POOL_ENQUEUELIMIT', 'DB_DEADLINE', 'ER_QUERY_TIMEOUT']);
const MARIADB_STATEMENT_TIMEOUT = 1969;

/**
 * A dependency that is down or saturated, so retrying soon can succeed; anything else is a bug.
 * mysql2 marks every connection-level failure (refused, lost, connect timeout) `fatal`.
 */
export function isTransientError(error: unknown): boolean {
  if (error instanceof CacheUnavailableError || error instanceof DbBusyError) return true;
  if (typeof error !== 'object' || error === null) return false;
  const { fatal, errno } = error as { fatal?: unknown; errno?: unknown };
  return fatal === true || errno === MARIADB_STATEMENT_TIMEOUT || TRANSIENT_DB_CODES.has(getErrorCode(error));
}
