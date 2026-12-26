import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { DATABASE, DB_HOST, DB_PORT, READONLY_PASSWORD, READONLY_USER } from './tests/integration/env';

// Live-database tests, kept out of `npm test`: they need a MariaDB or MySQL server (see README).
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/integration/global-setup.ts'],
    setupFiles: ['tests/integration/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      MYSQL_HOST: DB_HOST,
      MYSQL_PORT: String(DB_PORT),
      MYSQL_USER: READONLY_USER,
      MYSQL_PASSWORD: READONLY_PASSWORD,
      MYSQL_DATABASE: DATABASE,
      // MySQL 8.4's default auth: the outage test empties its login cache.
      MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true',
      NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
    },
    alias: {
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
      '@/': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
});
