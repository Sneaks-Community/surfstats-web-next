import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../lib/logger', () => ({
  default: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

afterEach(() => {
  delete process.env.VALKEY_TLS;
  delete process.env.VALKEY_URL;
});

// The real client: its own mismatch error quotes the whole URL, password included.
it('refuses VALKEY_TLS=true with a redis:// URL without echoing the URL', async () => {
  process.env.VALKEY_TLS = 'true';
  process.env.VALKEY_URL = 'redis://:hunter2@127.0.0.1:6379';

  const error = await import('../lib/valkey').then(() => null, (e: unknown) => e);

  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toContain('rediss://');
  expect(String(error)).not.toContain('hunter2');
});
