import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const checkRateLimit = vi.fn();
const isTrustedRequest = vi.fn();
const waitForCacheReady = vi.fn();

vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...a) }));
vi.mock('@/lib/origin-guard', () => ({ isTrustedRequest: () => isTrustedRequest() }));
vi.mock('@/lib/valkey', () => ({ waitForCacheReady: () => waitForCacheReady() }));

function request(method: string, path = '/') {
  return new NextRequest(`http://localhost:3000${path}`, { method, headers: { host: 'localhost:3000' } });
}

beforeEach(() => {
  vi.clearAllMocks();
  isTrustedRequest.mockReturnValue(true);
  waitForCacheReady.mockResolvedValue(true);
  checkRateLimit.mockResolvedValue({ allowed: true, limit: 10, remaining: 9, resetSeconds: 60 });
});

describe('proxy method gate', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('refuses %s with 405 before any gate', async (method) => {
    const { proxy } = await import('../proxy');

    const res = await proxy(request(method, '/api/health'));

    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('GET, HEAD');
    expect(res.headers.get('Content-Security-Policy')).toBeTruthy();
    expect(waitForCacheReady).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it.each(['GET', 'HEAD'])('lets %s through to the gates', async (method) => {
    const { proxy } = await import('../proxy');

    const res = await proxy(request(method, '/maps'));

    expect(res.status).toBe(200);
    expect(checkRateLimit).toHaveBeenCalledOnce();
  });
});
