// Where the integration database lives; CI and local runs override it with INTEGRATION_DB_*.
export const DB_HOST = process.env.INTEGRATION_DB_HOST ?? '127.0.0.1';
export const DB_PORT = Number(process.env.INTEGRATION_DB_PORT ?? 3306);
export const ROOT_PASSWORD = process.env.INTEGRATION_DB_ROOT_PASSWORD ?? 'test';
export const DATABASE = 'surfstats_it';
export const READONLY_USER = 'surfstats_ro';
export const READONLY_PASSWORD = 'surfstats_ro';
