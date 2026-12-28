import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const checkRateLimit = vi.fn();

vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...a) }));
vi.mock('@/lib/origin-guard', () => ({ isTrustedRequest: () => true }));
vi.mock('@/lib/valkey', () => ({ waitForCacheReady: () => Promise.resolve(true) }));

const { proxy } = await import('../proxy');
const get = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`));

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue({ allowed: true, limit: 10, remaining: 9, resetSeconds: 60 });
});

describe('proxy and percent escapes in the path', () => {
  it.each(['/maps/%E0%A4%A', '/players/%', '/players/STEAM_1%3', '/api/maps/%zz/records'])('answers 404 for the malformed %s', async (path) => {
    const res = await get(path);

    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Security-Policy')).toBeTruthy();
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  // Every profile link arrives with its colons encoded or not; both must reach the page untouched.
  it.each([
    '/players/STEAM_1:1:213610681',
    '/players/STEAM_1%3A1%3A213610681',
    '/players/STEAM_1%3a1%3a213610681',
    '/api/players/STEAM_1%3A1%3A213610681/maps',
    '/maps/100%25',
    '/maps/%D0%B8%D0%BC',
    '/search?q=100%',
    '/search?q=%E0%A4%A',
  ])('lets the valid path %s through unchanged', async (path) => {
    const res = await get(path);

    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('x-middleware-request-x-pathname')).toBe(path.split('?')[0]);
  });
});
