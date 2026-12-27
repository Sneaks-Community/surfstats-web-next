import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const checkRateLimit = vi.fn();
const isTrustedRequest = vi.fn();
const waitForCacheReady = vi.fn();

vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...a) }));
vi.mock('@/lib/origin-guard', () => ({ isTrustedRequest: () => isTrustedRequest() }));
vi.mock('@/lib/valkey', () => ({ waitForCacheReady: () => waitForCacheReady() }));

function request(path: string, headers: Record<string, string> = {}, method = 'GET') {
  return new NextRequest(`http://localhost:3000${path}`, { method, headers: { host: 'localhost:3000', ...headers } });
}

const denied = { allowed: false, limit: 1, remaining: 0, resetSeconds: 60 };

beforeEach(() => {
  vi.clearAllMocks();
  isTrustedRequest.mockReturnValue(true);
  waitForCacheReady.mockResolvedValue(true);
  checkRateLimit.mockResolvedValue({ allowed: true, limit: 10, remaining: 9, resetSeconds: 60 });
});

// Denials depend on the caller, not the URL, so a shared cache must never serve one to someone else.
describe('proxy short-circuit responses are no-store', () => {
  it.each([
    ['405', () => request('/maps', {}, 'POST'), 405],
    ['API 503', () => (waitForCacheReady.mockResolvedValue(false), request('/api/search')), 503],
    ['page 503', () => (waitForCacheReady.mockResolvedValue(false), request('/maps')), 503],
    ['403', () => (isTrustedRequest.mockReturnValue(false), request('/api/search')), 403],
    ['API 429', () => (checkRateLimit.mockResolvedValue(denied), request('/api/search')), 429],
    ['page 429', () => (checkRateLimit.mockResolvedValue(denied), request('/maps')), 429],
    [
      'prefetch 429',
      () => (checkRateLimit.mockResolvedValue(denied), request('/maps', { 'sec-fetch-dest': 'empty' })),
      429,
    ],
  ])('%s', async (_name, makeRequest, status) => {
    const { proxy } = await import('../proxy');

    const res = await proxy(makeRequest());

    expect(res.status).toBe(status);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  // The routes set their own caching (s-maxage on records); the proxy must not override it.
  it('leaves a passed-through response alone', async () => {
    const { proxy } = await import('../proxy');

    const res = await proxy(request('/api/search'));

    expect(res.headers.get('Cache-Control')).toBeNull();
  });
});
